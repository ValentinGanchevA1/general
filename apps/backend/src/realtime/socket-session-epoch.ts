import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { parseAccessTokenEpoch } from '../modules/auth/access-token-epoch';

/** Serializable, server-owned metadata; never store the raw JWT in adapter data. */
export interface SocketSessionEpoch {
  subject: string;
  version: number;
  expiresAt: number;
}

/** Only call after successful signature and expiration verification. */
export function parseSocketSessionEpoch(payload: unknown): SocketSessionEpoch {
  const epoch = parseAccessTokenEpoch(payload);
  const claims = payload as Record<string, unknown>;
  const expiresAt = claims.exp;
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) {
    throw new UnauthorizedException();
  }
  return { ...epoch, expiresAt };
}

/** Bind server-owned credentials to the admitted socket identity and namespace policy. */
export function boundSocketSessionEpoch(
  data: unknown,
  allowSubject: (subject: string) => boolean,
): SocketSessionEpoch | undefined {
  if (typeof data !== 'object' || data === null) return;
  const { userId, sessionEpoch } = data as { userId?: unknown; sessionEpoch?: Partial<SocketSessionEpoch> };
  if (typeof userId !== 'string' || sessionEpoch?.subject !== userId || !allowSubject(userId)) return;
  try {
    if (sessionEpoch.version === undefined) return;
    return parseSocketSessionEpoch({
      sub: userId, auth_version: sessionEpoch.version, exp: sessionEpoch.expiresAt,
    });
  } catch {
    return;
  }
}

const MAX_BATCH_SIZE = 256;

type IndexedSession = { index: number; session: SocketSessionEpoch };

function collectValidSessions(candidates: readonly unknown[]): IndexedSession[] {
  const valid: IndexedSession[] = [];
  for (const [index, candidate] of candidates.entries()) {
    if (typeof candidate !== 'object' || candidate === null) continue;
    const value = candidate as Record<string, unknown>;
    // Unlike legacy signed JWTs, missing server-owned metadata is invalid.
    if (value.version === undefined) continue;
    try {
      const session = parseSocketSessionEpoch({
        sub: value.subject,
        auth_version: value.version,
        exp: value.expiresAt,
      });
      valid.push({ index, session });
    } catch {
      // Invalid or expired metadata never authorizes delivery.
    }
  }
  return valid;
}


/**
 * Return allowed candidate indexes, not user IDs: two sockets for one user may
 * have different epochs. No positive cache and no authorization on DB failure.
 * This is a credential check, not a substitute for event-specific access rules.
 */
export async function currentSocketSessionIndexes(
  db: Pick<DataSource, 'query'>,
  candidates: readonly unknown[],
): Promise<Set<number>> {
  const allowed = new Set<number>();
  const valid = collectValidSessions(candidates);
  try {
    for (let offset = 0; offset < valid.length; offset += MAX_BATCH_SIZE) {
      const batch = valid.slice(offset, offset + MAX_BATCH_SIZE);
      const ids = [...new Set(batch.map(({ session }) => session.subject.toLowerCase()))];
      const rows = await db.query<Array<{ id: string; auth_version: number }>>(
        'SELECT id, auth_version FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
        [ids],
      );
      const versions = new Map(rows.map(row => [row.id.toLowerCase(), row.auth_version]));
      for (const { index, session } of batch) {
        if (versions.get(session.subject.toLowerCase()) === session.version) allowed.add(index);
      }
    }
  } catch {
    throw new ServiceUnavailableException({
      code: 'auth.session_check_unavailable',
      message: 'Session verification is temporarily unavailable.',
    });
  }
  // An earlier batch may have expired while later SQL was in flight.
  const now = Math.floor(Date.now() / 1000);
  for (const { index, session } of valid) {
    if (session.expiresAt <= now) allowed.delete(index);
  }
  return allowed;
}
