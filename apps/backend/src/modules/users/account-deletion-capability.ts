import { InternalServerErrorException, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { DataSource, QueryRunner } from 'typeorm';
import { deletionCapabilityMetadataSql } from '../../config/deletion-capability-metadata';
import { withVerifiedWorkerSession } from './worker-pool-session';

type CredentialSnapshot = Readonly<{ password_hash: string | null; auth_version: number }>;

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: 'account.deletion_unavailable', message: 'Account deletion is temporarily unavailable.' });
}

/** Candidate contract. Connection target, TLS and sticky configuration must be checked by the caller. */
export async function assertDeletionCapabilityMetadata(runner: QueryRunner): Promise<void> {
  try {
    const rows: unknown = await runner.query(deletionCapabilityMetadataSql());
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.ok !== true) throw unavailable();
  } catch { throw unavailable(); }
}

/** MIG-A05 candidate. Exactly one statement after verification, on the same
 * pool checkout. Ambiguous failures are redacted; never retry or fall back.
 * Wired in the draft dedicated worker; no managed deployment until all gates reconcile.
 */
export async function executeDeletionCapability(
  db: DataSource, userId: string, snapshot: CredentialSnapshot,
  verifyBoundSession: (runner: QueryRunner) => Promise<void>,
): Promise<void> {
  let attempted = false;
  const result = await withVerifiedWorkerSession(db, async runner => {
    await verifyBoundSession(runner);
    await assertDeletionCapabilityMetadata(runner);
    await verifyBoundSession(runner);
  }, async runner => {
    attempted = true;
    try {
      const rows: unknown = await runner.query(
        'SELECT public.delete_account_atomic($1::uuid,$2::text,$3::integer) AS outcome',
        [userId, snapshot.password_hash, snapshot.auth_version],
      );
      if (!Array.isArray(rows) || rows.length !== 1) return 'unknown';
      return rows[0]?.outcome as unknown;
    } catch { return 'unknown'; }
  }).catch(() => {
    if (attempted) return 'unknown';
    throw unavailable();
  });
  if (result === 'deleted') return;
  if (result === 'not_found') throw new NotFoundException({ code: 'account.not_found', message: 'Account not found' });
  if (result === 'credentials_changed') throw new UnauthorizedException({ code: 'account.credentials_changed', message: 'Account credentials changed. Please authenticate again before deleting your account.' });
  throw new InternalServerErrorException({ code: 'account.deletion_uncertain', message: 'Account deletion could not be confirmed.' });
}
