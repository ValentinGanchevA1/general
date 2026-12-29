import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource, type QueryRunner } from 'typeorm';
import { assertWorkerSessionTls, resolveWorkerPostgresConnection } from './worker-session-tls';
import { workerDirectRelationAclSql } from '../../config/capability-owner-acl';
import { workerRoutineAclSql } from '../../config/worker-routine-acl';
import { requiresStagingWorkerIsolation } from '../../config/staging-runtime-attestation-workers';
import { S3Service } from '../../common/s3.service';
import { PresenceService } from '../presence/presence.service';
import { AccountCleanupProcessor } from './account-cleanup-processor';
import { validateDeletionTarget } from './account-deletion-worker';
import { withVerifiedWorkerSession } from './worker-pool-session';

const ROLE = 'nexus_staging_cleanup_worker';

type CleanupConfiguration = Readonly<{
  enabled: boolean;
  raw: string;
  runtime: string;
  strict: boolean;
  nodeEnv: string | undefined;
  ca: string | undefined;
  tlsOverride: string | undefined;
  renderServiceId: string | undefined;
}>;

function currentConfiguration(): CleanupConfiguration {
  return {
    enabled: process.env.ACCOUNT_CLEANUP_ENABLED === 'true',
    raw: process.env.ACCOUNT_CLEANUP_DATABASE_URL ?? '',
    runtime: process.env.DATABASE_URL ?? '',
    strict: requiresStagingWorkerIsolation(process.env),
    nodeEnv: process.env.NODE_ENV,
    ca: process.env.DATABASE_SSL_CA_PEM,
    tlsOverride: process.env.NODE_TLS_REJECT_UNAUTHORIZED,
    renderServiceId: process.env.RENDER_SERVICE_ID,
  };
}

function sameConfiguration(a: CleanupConfiguration, b: CleanupConfiguration): boolean {
  return a.enabled === b.enabled && a.raw === b.raw && a.runtime === b.runtime &&
    a.strict === b.strict && a.nodeEnv === b.nodeEnv && a.ca === b.ca &&
    a.tlsOverride === b.tlsOverride && a.renderServiceId === b.renderServiceId;
}

function unavailable(): Error {
  return new Error('Restricted cleanup configuration unavailable');
}

@Injectable()
export class AccountCleanupRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AccountCleanupRunner.name);
  private db?: DataSource;
  private timer?: ReturnType<typeof setInterval>;
  private active?: Promise<boolean>;
  private initializing?: Promise<void>;
  private processor?: AccountCleanupProcessor;
  private boundConfiguration?: CleanupConfiguration;
  private stopping = false;

  constructor(private readonly s3: S3Service, private readonly presence: PresenceService) {}

  async onModuleInit(): Promise<void> {
    if (this.stopping || this.db) return;
    if (this.initializing) return this.initializing;
    const configuration = currentConfiguration();
    if (!configuration.enabled) return;
    this.boundConfiguration ??= configuration;
    this.assertBoundConfiguration(configuration);
    this.initializing = this.initialize(configuration).finally(() => { this.initializing = undefined; });
    return this.initializing;
  }

  private assertBoundConfiguration(configuration: CleanupConfiguration): void {
    if (this.stopping || !this.boundConfiguration ||
        !sameConfiguration(this.boundConfiguration, configuration) ||
        !sameConfiguration(configuration, currentConfiguration())) throw unavailable();
  }

  private createConnection(configuration: CleanupConfiguration): DataSource {
    return new DataSource({ type: 'postgres',
      ...resolveWorkerPostgresConnection(configuration),
      entities: [], synchronize: false, extra: { max: 1, connectionTimeoutMillis: 5000 } });
  }

  private async verify(runner: QueryRunner, configuration: CleanupConfiguration): Promise<void> {
    this.assertBoundConfiguration(configuration);
    await assertWorkerSessionTls(runner, configuration);
    const rows = await runner.query(`SELECT session_user=$1 AND current_user=$1
      AND rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=o.oid OR roleid=o.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','extensions')
        AND pg_catalog.has_schema_privilege(o.oid,n.oid,'CREATE'))
      ${workerDirectRelationAclSql('cleanup')}
      ${workerRoutineAclSql('cleanup')}
      AS ok FROM pg_catalog.pg_roles o WHERE rolname=current_user`, [ROLE]) as Array<{ ok: boolean }>;
    if (rows.length !== 1 || rows[0]?.ok !== true) throw new Error('Invalid cleanup role');
    this.assertBoundConfiguration(configuration);
  }

  private async initialize(configuration: CleanupConfiguration): Promise<void> {
    validateDeletionTarget(configuration.runtime, configuration.raw, ROLE);
    // Validate even before acquiring a pool; configuration is sticky and fail-closed.
    resolveWorkerPostgresConnection(configuration);
    const db = this.createConnection(configuration);
    try {
      await db.initialize();
      await withVerifiedWorkerSession(db, runner => this.verify(runner, configuration), async () => undefined);
      this.assertBoundConfiguration(configuration);
    } catch {
      if (db.isInitialized) await db.destroy();
      throw new Error('Restricted cleanup connection unavailable');
    }
    this.db = db;
    const checked = <T>(operation: (runner: QueryRunner) => Promise<T>): Promise<T> => {
      this.assertBoundConfiguration(configuration);
      return withVerifiedWorkerSession(db, runner => this.verify(runner, configuration), operation);
    };
    this.processor = new AccountCleanupProcessor({
      query: <T>(sql: string, params?: unknown[]) => checked(runner => runner.query(sql, params) as Promise<T>),
    }, async userId => {
      // Release the database session before external I/O. Revalidate each boundary.
      await checked(async () => undefined);
      this.assertBoundConfiguration(configuration);
      await this.s3.deleteUserObjects(userId);
      await checked(async () => undefined);
      this.assertBoundConfiguration(configuration);
      await this.presence.purgeDeletedUser(userId);
    });
    this.timer = setInterval(() => {
      void this.runOnce().catch(() => this.logger.warn('Account cleanup iteration failed'));
    }, 5000);
    this.timer.unref();
  }

  async runOnce(): Promise<boolean> {
    if (this.stopping || !this.processor) return false;
    this.active ??= this.processor.runOnce().finally(() => { this.active = undefined; });
    return this.active;
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    try {
      await this.initializing;
      await this.active;
    } catch { /* Failed or interrupted work remains retryable through the durable queue. */ }
    finally { if (this.db?.isInitialized) await this.db.destroy(); }
  }
}
