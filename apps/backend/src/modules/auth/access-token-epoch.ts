import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { isUUID } from 'class-validator';
import type { DataSource } from 'typeorm';

export interface AccessTokenEpoch {
  subject: string;
  version: number;
}

/** Call only after cryptographic verification of an access token. */
export function parseAccessTokenEpoch(payload: unknown): AccessTokenEpoch {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new UnauthorizedException();
  }
  const claims = payload as Record<string, unknown>;
  if (typeof claims.sub !== 'string' || !isUUID(claims.sub)) {
    throw new UnauthorizedException();
  }
  // Existing signed tokens without an epoch are valid only at the initial epoch.
  const version = claims.auth_version === undefined ? 0 : claims.auth_version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version > 2_147_483_647) {
    throw new UnauthorizedException();
  }
  return { subject: claims.sub, version };
}

/** No positive cache: a reset or deletion must affect the next authorization. */
export async function assertCurrentAccessTokenEpoch(
  db: Pick<DataSource, 'query'>,
  epoch: AccessTokenEpoch,
): Promise<void> {
  let rows: Array<{ id: string }>;
  try {
    rows = await db.query<Array<{ id: string }>>(
      `SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL AND auth_version = $2 LIMIT 1`,
      [epoch.subject, epoch.version],
    );
  } catch {
    // Do not surface driver details, connection information or SQL errors.
    // 503 distinguishes infrastructure failure from credential revocation.
    throw new ServiceUnavailableException({
      code: 'auth.session_check_unavailable',
      message: 'Session verification is temporarily unavailable.',
    });
  }
  if (!rows[0]) {
    throw new UnauthorizedException({
      code: 'auth.session_changed',
      message: 'Your account session changed. Please sign in again.',
    });
  }
}
