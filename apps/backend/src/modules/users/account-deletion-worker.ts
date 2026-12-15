import { Injectable, NotFoundException, OnModuleDestroy, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { resolvePostgresConnection } from '../../config/postgres-ssl';
import { requiresStagingWorkerIsolation } from '../../config/staging-runtime-attestation-workers';

type CredentialSnapshot = { password_hash: string | null; auth_version: number };
const ROLE = 'nexus_staging_deletion_worker';

type WorkerConfiguration = Readonly<{
  raw: string;
  runtime: string;
  required: boolean;
  strict: boolean;
  nodeEnv: string | undefined;
  ca: string | undefined;
  tlsOverride: string | undefined;
}>;

function currentWorkerConfiguration(): WorkerConfiguration {
  return {
    raw: process.env.ACCOUNT_DELETION_DATABASE_URL?.trim() ?? '',
    runtime: process.env.DATABASE_URL ?? '',
    required: process.env.ACCOUNT_DELETION_REQUIRE_WORKER === 'true',
    strict: requiresStagingWorkerIsolation(process.env),
    nodeEnv: process.env.NODE_ENV,
    ca: process.env.DATABASE_SSL_CA_PEM,
    tlsOverride: process.env.NODE_TLS_REJECT_UNAUTHORIZED,
  };
}

function sameConfiguration(a: WorkerConfiguration, b: WorkerConfiguration): boolean {
  return a.raw === b.raw && a.runtime === b.runtime && a.required === b.required &&
    a.strict === b.strict && a.nodeEnv === b.nodeEnv && a.ca === b.ca &&
    a.tlsOverride === b.tlsOverride;
}

/** One DB transaction; external cleanup belongs after the commit. */
export async function deleteAccountTransaction(db: DataSource, userId: string, snapshot: CredentialSnapshot,
  verifyConfiguration?: () => void): Promise<void> {
  const runner = db.createQueryRunner();
  try {
    await runner.connect();
    verifyConfiguration?.();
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

/** Only an explicitly configured distinct, same-target connection is accepted. */
export function validateDeletionTarget(runtimeRaw: string, workerRaw: string, expectedRole = ROLE): string {
  try {
    const runtime = new URL(runtimeRaw);
    const worker = new URL(workerRaw);
    const user = decodeURIComponent(worker.username);
    const runtimeUser = decodeURIComponent(runtime.username);
    const pooler = worker.hostname.endsWith('.pooler.supabase.com');
    const suffix = pooler ? '.' + runtimeUser.split('.').at(-1) : '';
    if (!['postgres:', 'postgresql:'].includes(worker.protocol) ||
        worker.protocol !== runtime.protocol || worker.hostname !== runtime.hostname ||
        (worker.port || '5432') !== (runtime.port || '5432') || worker.pathname !== runtime.pathname ||
        worker.hash || runtime.hash || !worker.password ||
        decodeURIComponent(worker.password) === decodeURIComponent(runtime.password) ||
        user !== expectedRole + suffix || user === runtimeUser ||
        (pooler && !/^[a-z0-9]{20}$/.test(suffix.slice(1))) ||
        ([...worker.searchParams.keys()].some(key => key !== 'sslmode') ||
          worker.searchParams.getAll('sslmode').length > 1)) throw unavailable();
    return expectedRole;
  } catch { throw unavailable(); }
}

/**
 * Dedicated connection pool, not a separate process or a durable media-cleanup
 * queue. Legacy mode remains until an operator explicitly requires the worker.
 * A configured worker never silently falls back to the general runtime.
 */
@Injectable()
export class AccountDeletionWorker implements OnModuleDestroy {
  private connection?: Promise<DataSource>;
  private boundConfiguration?: WorkerConfiguration;
  private workerSelected = false;
  private stopping = false;

  constructor(@InjectDataSource() private readonly runtime: DataSource) {}

  async delete(userId: string, snapshot: CredentialSnapshot): Promise<void> {
    if (this.stopping) throw unavailable();
    const configuration = currentWorkerConfiguration();
    if (!configuration.raw) {
      if (this.workerSelected || configuration.required || configuration.strict) throw unavailable();
      return deleteAccountTransaction(this.runtime, userId, snapshot, () => {
        if (this.stopping || this.workerSelected ||
            !sameConfiguration(configuration, currentWorkerConfiguration())) throw unavailable();
      });
    }
    // Selection is sticky even if the first URL is invalid. Only a validated
    // target may bind the pool; a corrected first configuration can then recover.
    this.workerSelected = true;
    const expected = validateDeletionTarget(configuration.runtime, configuration.raw);
    this.boundConfiguration ??= configuration;
    this.assertBoundConfiguration(configuration);
    this.connection ??= this.connect(configuration.raw, expected).catch(() => {
      this.connection = undefined;
      throw unavailable();
    });
    const worker = await this.connection;
    this.assertBoundConfiguration(configuration);
    // The INF transaction remains until the separately held capability migration
    // is approved. Per-session identity/ACL attestation is a separate gate.
    await deleteAccountTransaction(worker, userId, snapshot, () => this.assertBoundConfiguration(configuration));
  }

  private assertBoundConfiguration(configuration: WorkerConfiguration): void {
    if (this.stopping || !this.boundConfiguration ||
        !sameConfiguration(this.boundConfiguration, configuration) ||
        !sameConfiguration(configuration, currentWorkerConfiguration())) throw unavailable();
  }

  private async connect(raw: string, expected: string): Promise<DataSource> {
    const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(raw, process.env),
      entities: [], synchronize: false, extra: { max: 2, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      const [row] = await db.query<Array<{ login: string; effective: string; restricted: boolean; no_memberships: boolean }>>(
        'SELECT session_user::text AS login, current_user::text AS effective, NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication) AS restricted, NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid) AS no_memberships FROM pg_roles WHERE rolname=current_user');
      if (row?.login !== expected || row.effective !== expected || !row.restricted || !row.no_memberships) throw unavailable();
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
