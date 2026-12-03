import { HttpException, Injectable, NotFoundException, OnModuleDestroy, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { resolvePostgresConnection } from '../../config/postgres-ssl';
import { assertRestrictedRole } from '../../config/restricted-postgres-role';
import { validateRestrictedTarget } from '../../config/restricted-postgres-target';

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
    await runner.query('DELETE FROM users WHERE id = $1', [userId]);
    if (durable) {
      await runner.query('INSERT INTO account_cleanup.jobs(user_id) VALUES ($1)', [userId]);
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
  private connection?: { url: string; database: Promise<DataSource> };

  constructor(@InjectDataSource() private readonly runtime: DataSource) {}

  async delete(userId: string, snapshot: CredentialSnapshot): Promise<boolean> {
    const raw = process.env.ACCOUNT_DELETION_DATABASE_URL?.trim();
    if (!raw) {
      if (process.env.ACCOUNT_DELETION_REQUIRE_WORKER === 'true') throw unavailable();
      await deleteAccountTransaction(this.runtime, userId, snapshot);
      return false;
    }
    const expected = validateDeletionTarget(process.env.DATABASE_URL ?? '', raw);
    if (this.connection && this.connection.url !== raw) throw unavailable();
    this.connection ??= {
      url: raw,
      database: this.connect(raw, expected).catch(() => {
        this.connection = undefined;
        throw unavailable();
      }),
    };
    const worker = await this.connection.database;
    try {
      await deleteAccountTransaction(worker, userId, snapshot, true);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw unavailable();
    }
    return true;
  }

  private async connect(raw: string, expected: string): Promise<DataSource> {
    const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(raw, process.env),
      entities: [], synchronize: false, extra: { max: 2, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      await assertRestrictedRole(db, expected);
      return db;
    } catch (error) {
      if (db.isInitialized) await db.destroy();
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    const db = await this.connection?.database.catch(() => undefined);
    if (db?.isInitialized) await db.destroy();
  }
}
