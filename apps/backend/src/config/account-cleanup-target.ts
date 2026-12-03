import { resolvePostgresConnection } from './postgres-ssl';

const APPROVED_HOST = 'db.dvpgvchvackudnjyosag.supabase.co';
export const ACCOUNT_CLEANUP_ROLE = 'nexus_staging_account_cleanup';

/** The standalone worker accepts the inventoried direct staging endpoint. */
export function resolveAccountCleanupTarget(raw: string, env: NodeJS.ProcessEnv) {
  try {
    const url = new URL(raw);
    const password = decodeURIComponent(url.password);
    if (raw !== raw.trim() || /[\s\u0000-\u001f]/.test(raw) ||
        !['postgresql:', 'postgres:'].includes(url.protocol) ||
        url.hostname !== APPROVED_HOST || (url.port || '5432') !== '5432' ||
        url.pathname !== '/postgres' || raw.includes('#') ||
        url.username !== ACCOUNT_CLEANUP_ROLE || !password || /[\s\u0000]/.test(password) ||
        (url.search !== '' && url.search !== '?sslmode=verify-full')) {
      throw new Error();
    }

    return resolvePostgresConnection(raw, env);
  } catch {
    throw new Error('Rejected account cleanup target (details redacted)');
  }
}
