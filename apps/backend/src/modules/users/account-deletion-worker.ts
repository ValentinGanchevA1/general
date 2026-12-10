import { Injectable, InternalServerErrorException, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type QueryRunner } from 'typeorm';
import { withVerifiedWorkerSession } from './worker-pool-session';
import { resolvePostgresConnection } from '../../config/postgres-ssl';
import { assertStagingWorkerConfiguration, requiresStagingWorkerIsolation, workerMetadataSql } from '../../config/staging-runtime-attestation-workers';

type CredentialSnapshot = { password_hash: string | null; auth_version: number };
type WorkerConfiguration = Readonly<{ raw: string; strict: boolean }>;
type DeletionResult = { outcome: string };
const ROLE = 'nexus_staging_deletion_worker';

/** One DB transaction; external cleanup belongs after the commit. */
export async function deleteAccountTransaction(db: DataSource, userId: string, snapshot: CredentialSnapshot): Promise<void> {
  const runner = db.createQueryRunner();
  try {
    await runner.connect();
    await runner.startTransaction();
    const [current] = await runner.manager.query<CredentialSnapshot[]>(
      'SELECT password_hash, auth_version FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [userId]);
    if (!current) throw new NotFoundException({ code: 'account.not_found', message: 'Account not found' });
    if (current.auth_version !== snapshot.auth_version || current.password_hash !== snapshot.password_hash) {
      throw new UnauthorizedException({ code: 'account.credentials_changed', message: 'Account credentials changed. Please authenticate again before deleting your account.' });
    }
    // Serialize ownership transfer with the existing group membership operations.
    await runner.query("SELECT c.id FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.kind='group' AND m.user_id=$1 AND m.left_at IS NULL ORDER BY c.id FOR UPDATE OF c", [userId]);
    await runner.query(`WITH successors AS (
      SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.user_id
      FROM conversation_members departing
      JOIN conversations c ON c.id=departing.conversation_id AND c.kind='group'
      JOIN conversation_members m ON m.conversation_id=c.id
      WHERE departing.user_id=$1 AND departing.role='owner' AND departing.left_at IS NULL
        AND m.user_id<>$1 AND m.left_at IS NULL
      ORDER BY m.conversation_id, CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.joined_at, m.user_id
    ) UPDATE conversation_members m SET role='owner' FROM successors s
      WHERE m.conversation_id=s.conversation_id AND m.user_id=s.user_id AND m.left_at IS NULL AND m.role<>'owner'`, [userId]);
    // Lock the conversation keys before unlinking the NO ACTION wave FK.
    // New references cannot be inserted between unlink and delete.
    await runner.query("SELECT id FROM conversations WHERE kind='dm' AND $1=ANY(participant_ids) ORDER BY id FOR UPDATE", [userId]);
    await runner.query("UPDATE waves SET conversation_id=NULL WHERE conversation_id IN (SELECT id FROM conversations WHERE kind='dm' AND $1=ANY(participant_ids))", [userId]);
    // Preserve other users' verification decisions while removing the reviewer FK.
    await runner.query('UPDATE user_id_verifications SET reviewed_by=NULL WHERE reviewed_by=$1', [userId]);
    await runner.query("DELETE FROM conversations WHERE kind='dm' AND $1 = ANY(participant_ids)", [userId]);
    await runner.query('INSERT INTO public.account_cleanup_outbox(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
    await runner.query('DELETE FROM users WHERE id = $1', [userId]);
    await runner.commitTransaction();
  } catch (error) {
    if (runner.isTransactionActive !== false) await runner.rollbackTransaction();
    throw error;
  } finally {
    await runner.release();
  }
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: 'account.deletion_unavailable', message: 'Account deletion is temporarily unavailable.' });
}

function hasMatchingDatabaseEndpoint(runtime: URL, worker: URL): boolean {
  return ['postgres:', 'postgresql:'].includes(worker.protocol) &&
    worker.protocol === runtime.protocol &&
    worker.hostname === runtime.hostname &&
    (worker.port || '5432') === (runtime.port || '5432') &&
    worker.pathname === runtime.pathname &&
    !worker.hash && !runtime.hash;
}

function hasDistinctWorkerIdentity(runtime: URL, worker: URL, expectedRole: string): boolean {
  const user = decodeURIComponent(worker.username);
  const runtimeUser = decodeURIComponent(runtime.username);
  const pooler = worker.hostname.endsWith('.pooler.supabase.com');
  const suffix = pooler ? '.' + runtimeUser.split('.').at(-1) : '';
  return Boolean(worker.password) &&
    decodeURIComponent(worker.password) !== decodeURIComponent(runtime.password) &&
    user === expectedRole + suffix &&
    user !== runtimeUser &&
    (!pooler || /^[a-z0-9]{20}$/.test(suffix.slice(1)));
}

function hasAllowedWorkerOptions(worker: URL): boolean {
  return [...worker.searchParams.keys()].every(key => key === 'sslmode') &&
    worker.searchParams.getAll('sslmode').length <= 1;
}

/** Only an explicitly configured distinct, same-target connection is accepted. */
export function validateDeletionTarget(runtimeRaw: string, workerRaw: string, expectedRole = ROLE): string {
  try {
    const runtime = new URL(runtimeRaw);
    const worker = new URL(workerRaw);
    if (!hasMatchingDatabaseEndpoint(runtime, worker) ||
        !hasDistinctWorkerIdentity(runtime, worker, expectedRole) ||
        !hasAllowedWorkerOptions(worker)) throw unavailable();
    return expectedRole;
  } catch { throw unavailable(); }
}

/**
 * Dedicated function-only connection pool, not a separate process.
 * Legacy mode remains until an operator explicitly requires the worker.
 * A configured worker never silently falls back to the general runtime.
 */
@Injectable()
export class AccountDeletionWorker implements OnModuleInit, OnModuleDestroy {
  private connection?: Promise<DataSource>;
  private boundConfiguration?: WorkerConfiguration;
  private stopping = false;

  constructor(@InjectDataSource() private readonly runtime: DataSource) {}

  /** A configured/required worker must be ready before Nest finishes initialization. */
  async onModuleInit(): Promise<void> {
    try {
      assertStagingWorkerConfiguration(process.env);
      if (this.stopping) throw unavailable();
      const raw = process.env.ACCOUNT_DELETION_DATABASE_URL?.trim();
      const strict = requiresStagingWorkerIsolation(process.env);
      if (!raw) {
        if (strict || process.env.ACCOUNT_DELETION_REQUIRE_WORKER === 'true' || this.boundConfiguration) throw unavailable();
        return;
      }
      const expected = validateDeletionTarget(process.env.DATABASE_URL ?? '', raw);
      const db = await this.getOrCreateConnection({ raw, strict }, expected);
      await withVerifiedWorkerSession(db, async runner => {
        this.assertBoundConfiguration(raw, strict);
        await this.verify(runner, expected, strict);
        this.assertBoundConfiguration(raw, strict);
      }, async () => undefined);
    } catch { throw unavailable(); }
  }

  async delete(userId: string, snapshot: CredentialSnapshot): Promise<void> {
    if (this.stopping) throw unavailable();
    try { assertStagingWorkerConfiguration(process.env); } catch { throw unavailable(); }
    const raw = process.env.ACCOUNT_DELETION_DATABASE_URL?.trim();
    if (!raw) {
      if (this.boundConfiguration || process.env.ACCOUNT_DELETION_REQUIRE_WORKER === 'true') throw unavailable();
      return deleteAccountTransaction(this.runtime, userId, snapshot);
    }
    const expected = validateDeletionTarget(process.env.DATABASE_URL ?? '', raw);
    const strict = requiresStagingWorkerIsolation(process.env);
    const configuration = { raw, strict };
    const connection = this.getOrCreateConnection(configuration, expected);
    const result = await this.executeDeletion(connection, configuration, expected, userId, snapshot);
    this.assertDeletionOutcome(result);
  }

  private getOrCreateConnection(configuration: WorkerConfiguration, expected: string): Promise<DataSource> {
    const { raw, strict } = configuration;
    if (this.boundConfiguration && (this.boundConfiguration.raw !== raw || this.boundConfiguration.strict !== strict)) {
      throw unavailable();
    }
    if (!this.connection) {
      // Keep the binding even after failed initialization: never fall back to
      // the general runtime after an explicit worker has been selected.
      this.boundConfiguration = configuration;
      this.connection = this.connect(raw, expected, strict).catch(() => {
        this.connection = undefined;
        throw unavailable();
      });
    }
    return this.connection;
  }

  private async executeDeletion(
    connection: Promise<DataSource>, configuration: WorkerConfiguration, expected: string,
    userId: string, snapshot: CredentialSnapshot,
  ): Promise<DeletionResult | undefined> {
    const { raw, strict } = configuration;
    let operationStarted = false;
    try {
      const worker = await connection;
      const [result] = await withVerifiedWorkerSession(worker, async runner => {
        this.assertBoundConfiguration(raw, strict);
        await this.verify(runner, expected, strict);
        this.assertBoundConfiguration(raw, strict);
      }, runner => {
        operationStarted = true;
        return runner.query('SELECT public.delete_account_atomic($1,$2,$3) AS outcome',
          [userId, snapshot.password_hash, snapshot.auth_version]) as Promise<DeletionResult[]>;
      });
      return result;
    } catch {
      // Preserve the established HTTP failure contract without exposing driver
      // errors or retrying an operation that might already have committed.
      if (operationStarted) throw new InternalServerErrorException();
      throw unavailable();
    }
  }

  private assertDeletionOutcome(result: DeletionResult | undefined): void {
    if (result?.outcome === 'deleted') return;
    if (result?.outcome === 'not_found') throw new NotFoundException({ code: 'account.not_found', message: 'Account not found' });
    if (result?.outcome === 'credentials_changed') {
      throw new UnauthorizedException({ code: 'account.credentials_changed', message: 'Account credentials changed. Please authenticate again before deleting your account.' });
    }
    throw unavailable();
  }

  private assertBoundConfiguration(raw: string, strict: boolean): void {
    if (this.stopping || process.env.ACCOUNT_DELETION_DATABASE_URL?.trim() !== raw ||
        requiresStagingWorkerIsolation(process.env) !== strict) throw unavailable();
    assertStagingWorkerConfiguration(process.env);
    validateDeletionTarget(process.env.DATABASE_URL ?? '', raw);
  }

  private async verify(runner: QueryRunner, expected: string, strict: boolean): Promise<void> {
    if (strict) {
      const [metadata] = await runner.query(workerMetadataSql(ROLE, false));
      if (metadata?.ok !== true) throw unavailable();
      return;
    }
    const [row] = await runner.query(
      'SELECT session_user::text AS login, current_user::text AS effective, NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication) AS restricted, NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid) AS no_memberships FROM pg_roles WHERE rolname=current_user');
    if (row?.login !== expected || row.effective !== expected || !row.restricted || !row.no_memberships) throw unavailable();
    const [capability] = await runner.query(`
      SELECT p.prosecdef AND o.rolname='nexus_account_deletion_owner'
        AND NOT (o.rolcanlogin OR o.rolsuper OR o.rolcreatedb OR o.rolcreaterole OR o.rolbypassrls OR o.rolreplication)
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=o.oid)
        AND has_function_privilege(current_user,p.oid,'EXECUTE')
        AND NOT has_schema_privilege(current_user,'public','CREATE')
        AND NOT EXISTS (
          SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
          WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
            AND (has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
              OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))
        )
        AND NOT has_function_privilege(current_user,'public.claim_account_cleanup()','EXECUTE')
        AND NOT has_function_privilege(current_user,'public.finish_account_cleanup(uuid,uuid,boolean)','EXECUTE')
        AND NOT has_function_privilege(current_user,'public.reap_account_cleanup()','EXECUTE') AS ok
      FROM pg_proc p JOIN pg_roles o ON o.oid=p.proowner
      WHERE p.oid=to_regprocedure('public.delete_account_atomic(uuid,text,integer)')
    `);
    if (!capability?.ok) throw unavailable();
  }

  private async connect(raw: string, expected: string, strict: boolean): Promise<DataSource> {
    const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(raw, process.env),
      entities: [], synchronize: false, extra: { max: 2, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      await withVerifiedWorkerSession(db, runner => this.verify(runner, expected, strict), async () => undefined);
      return db;
    } catch (error) {
      if (db.isInitialized) await db.destroy();
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    const db = await this.connection?.catch(() => undefined);
    if (db?.isInitialized) await db.destroy();
  }
}
