import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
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
  private active?: Promise<void>;
  constructor(private readonly s3: S3Service, private readonly presence: PresenceService) {}

  async onModuleInit(): Promise<void> {
    if (process.env.ACCOUNT_CLEANUP_ENABLED !== 'true') return;
    assertStagingWorkerConfiguration(process.env);
    const raw = process.env.ACCOUNT_CLEANUP_DATABASE_URL ?? '';
    validateDeletionTarget(process.env.DATABASE_URL ?? '', raw, ROLE);
    const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(raw, process.env),
      entities: [], synchronize: false, extra: { max: 1, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      const [row] = await db.query<Array<{ ok: boolean }>>(`SELECT session_user=$1 AND current_user=$1
        AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid)
        AS ok FROM pg_roles WHERE rolname=current_user`, [ROLE]);
      if (!row?.ok) throw new Error('Invalid cleanup role');
      if (requiresStagingWorkerIsolation(process.env)) {
        const [metadata] = await db.query<Array<{ ok: boolean }>>(workerMetadataSql(ROLE, false));
        if (metadata?.ok !== true) throw new Error('Invalid cleanup capability ACL');
      }
    } catch {
      if (db.isInitialized) await db.destroy();
      throw new Error('Restricted cleanup connection unavailable');
    }
    this.db = db;
    const processor = new AccountCleanupProcessor(db, async userId => {
      await this.s3.deleteUserObjects(userId);
      await this.presence.purgeDeletedUser(userId);
    });
    this.timer = setInterval(() => {
      if (this.active) return;
      this.active = processor.runOnce().then(() => undefined).catch(() => {
        this.logger.warn('Account cleanup iteration failed');
      }).finally(() => { this.active = undefined; });
    }, 5000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.active;
    if (this.db?.isInitialized) await this.db.destroy();
  }
}
