import { validateRestrictedTarget } from '../../config/restricted-postgres-target';
import { Injectable, NotFoundException, OnModuleDestroy, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { resolvePostgresConnection } from '../../config/postgres-ssl';

type CredentialSnapshot = { password_hash: string | null; auth_version: number };
const ROLE = 'nexus_staging_deletion_worker';

/** One DB transaction; external cleanup belongs after the commit. */
export async function deleteAccountTransaction(db: DataSource, userId: string, snapshot: CredentialSnapshot, durable = false): Promise<void> {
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
    // Lock the conversation keys before unlinking the NO ACTION wave FK.
    // New references cannot be inserted between unlink and delete.
    await runner.query('SELECT id FROM conversations WHERE $1=ANY(participant_ids) ORDER BY id FOR UPDATE', [userId]);
    await runner.query('UPDATE waves SET conversation_id=NULL WHERE conversation_id IN (SELECT id FROM conversations WHERE $1=ANY(participant_ids))', [userId]);
    // Preserve other users' verification decisions while removing the reviewer FK.
    await runner.query('UPDATE user_id_verifications SET reviewed_by=NULL WHERE reviewed_by=$1', [userId]);
    await runner.query('DELETE FROM conversations WHERE $1 = ANY(participant_ids)', [userId]);
    await runner.query('DELETE FROM users WHERE id = $1', [userId]);
    if (durable) {
      await runner.query('INSERT INTO account_cleanup.jobs(user_id) VALUES () ON CONFLICT (user_id) DO NOTHING', [userId]);
    }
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

export function validateDeletionTarget(runtimeRaw: string, workerRaw: string): string {
  try {
    return validateRestrictedTarget(runtimeRaw, workerRaw, ROLE);
  } catch {
    throw unavailable();
  }
}
/**
 * Dedicated deletion pool. The separate cleanup process consumes its durable jobs.
 * A configured worker never silently falls back to the general runtime.
 */
@Injectable()
export class AccountDeletionWorker implements OnModuleDestroy {
  private connection?: Promise<DataSource>;

  constructor(@InjectDataSource() private readonly runtime: DataSource) {}

  async delete(userId: string, snapshot: CredentialSnapshot): Promise<boolean> {
    const raw = process.env.ACCOUNT_DELETION_DATABASE_URL?.trim();
    if (!raw) {
      if (process.env.ACCOUNT_DELETION_REQUIRE_WORKER === 'true') throw unavailable();
      await deleteAccountTransaction(this.runtime, userId, snapshot);
      return false;
    }
    const expected = validateDeletionTarget(process.env.DATABASE_URL ?? '', raw);
    if (!this.connection) this.connection = this.connect(raw, expected).catch(() => {
      this.connection = undefined;
      throw unavailable();
    });
    const worker = await this.connection;
    await deleteAccountTransaction(worker, userId, snapshot, true);
    return true;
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
    const db = await this.connection?.catch(() => undefined);
    if (db?.isInitialized) await db.destroy();
  }
}
