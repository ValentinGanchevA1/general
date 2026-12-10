import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { withVerifiedWorkerSession } from './worker-pool-session';
import { resolvePostgresConnection } from '../../config/postgres-ssl';
import { assertStagingWorkerConfiguration, requiresStagingWorkerIsolation, workerMetadataSql } from '../../config/staging-runtime-attestation-workers';
import { S3Service } from '../../common/s3.service';
import { PresenceService } from '../presence/presence.service';
import { AccountCleanupProcessor } from './account-cleanup-processor';
import { validateDeletionTarget } from './account-deletion-worker';

const ROLE = 'nexus_staging_cleanup_worker';

@Injectable()
export class AccountCleanupRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AccountCleanupRunner.name);
  private db?: DataSource;
  private timer?: ReturnType<typeof setInterval>;
  private active?: Promise<boolean>;
  private processor?: AccountCleanupProcessor;
  private stopping = false;
  constructor(private readonly s3: S3Service, private readonly presence: PresenceService) {}

  async onModuleInit(): Promise<void> {
    // Preserve the Phase II.8 guard before every disabled-worker early return.
    assertStagingWorkerConfiguration(process.env);
    if (this.stopping || this.db || process.env.ACCOUNT_CLEANUP_ENABLED !== 'true') return;
    const raw = process.env.ACCOUNT_CLEANUP_DATABASE_URL ?? '';
    validateDeletionTarget(process.env.DATABASE_URL ?? '', raw, ROLE);
    const strict = requiresStagingWorkerIsolation(process.env);
    const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(raw, process.env),
      entities: [], synchronize: false, extra: { max: 1, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      await withVerifiedWorkerSession(db, runner => this.verify(runner, strict), async () => undefined);
    } catch {
      if (db.isInitialized) await db.destroy();
      throw new Error('Restricted cleanup connection unavailable');
    }
    this.db = db;
    const checked = <T>(operation: (runner: QueryRunner) => Promise<T>) =>
      withVerifiedWorkerSession(db, async runner => {
        this.assertBoundConfiguration(raw, strict);
        await this.verify(runner, strict);
        this.assertBoundConfiguration(raw, strict);
      }, operation);
    this.processor = new AccountCleanupProcessor({
      query: <T>(sql: string, params?: unknown[]) =>
        checked(runner => runner.query(sql, params) as Promise<T>),
    }, async userId => {
      // Do not hold a pool connection across external provider I/O.
      await checked(async () => undefined);
      await this.s3.deleteUserObjects(userId);
      await checked(async () => undefined);
      await this.presence.purgeDeletedUser(userId);
    });
    this.timer = setInterval(() => {
      void this.runOnce().catch(() => this.logger.warn('Account cleanup iteration failed'));
    }, 5000);
    this.timer.unref();
  }

  private assertBoundConfiguration(raw: string, strict: boolean): void {
    if (process.env.ACCOUNT_CLEANUP_ENABLED !== 'true' ||
        process.env.ACCOUNT_CLEANUP_DATABASE_URL !== raw ||
        requiresStagingWorkerIsolation(process.env) !== strict) throw new Error('Restricted cleanup configuration unavailable');
    assertStagingWorkerConfiguration(process.env);
    validateDeletionTarget(process.env.DATABASE_URL ?? '', raw, ROLE);
  }

  private async verify(runner: QueryRunner, strict: boolean): Promise<void> {
    const [row] = await runner.query(`SELECT session_user=$1 AND current_user=$1
      AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid)
      AS ok FROM pg_roles WHERE rolname=current_user`, [ROLE]);
    if (!row?.ok) throw new Error('Invalid cleanup role');
    if (strict) {
      const [metadata] = await runner.query(workerMetadataSql(ROLE, false));
      if (metadata?.ok !== true) throw new Error('Invalid cleanup capability ACL');
    }
  }

  /** Single-flight iteration, also used by the timer. No operation retry here. */
  async runOnce(): Promise<boolean> {
    if (this.stopping || !this.processor) return false;
    this.active ??= this.processor.runOnce().finally(() => { this.active = undefined; });
    return this.active;
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    try { await this.active; }
    catch { /* iteration failure remains retryable through the durable queue */ }
    finally { if (this.db?.isInitialized) await this.db.destroy(); }
  }
}
