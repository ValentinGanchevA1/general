import { Global, Injectable, Module, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { resolvePostgresConnection } from './postgres-ssl';

const SCOPES = {
  moderator: { role: 'nexus_staging_moderator', env: 'MODERATION_DATABASE_URL' },
  reviewer: { role: 'nexus_staging_id_reviewer', env: 'ID_REVIEW_DATABASE_URL' },
  verification: { role: 'nexus_staging_verification_worker', env: 'VERIFICATION_DATABASE_URL' },
} as const;
export type SecurityScope = keyof typeof SCOPES;

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: 'security.database_unavailable', message: 'This operation is temporarily unavailable.' });
}

/** Same endpoint, distinct credentials, exact role and only TLS URI options. */
export function validateSecurityTarget(runtimeRaw: string, scopedRaw: string, scope: SecurityScope): string {
  try {
    const runtime = new URL(runtimeRaw);
    const target = new URL(scopedRaw);
    const expected = SCOPES[scope].role;
    const pooler = runtime.hostname.endsWith('.pooler.supabase.com');
    const runtimeUser = decodeURIComponent(runtime.username);
    const suffix = pooler ? runtimeUser.slice('nexus_staging_runtime'.length) : '';
    if (!['postgres:', 'postgresql:'].includes(target.protocol) ||
      target.protocol !== runtime.protocol || target.hostname !== runtime.hostname ||
      (target.port || '5432') !== (runtime.port || '5432') ||
      target.pathname !== runtime.pathname || !target.password ||
      decodeURIComponent(target.password) === decodeURIComponent(runtime.password) ||
      runtimeUser !== 'nexus_staging_runtime' + suffix ||
      (pooler && !/^\.[a-z0-9]{20}$/.test(suffix)) ||
      decodeURIComponent(target.username) !== expected + suffix ||
      target.hash || runtime.hash ||
      [...target.searchParams.keys()].some(key => key !== 'sslmode')) throw unavailable();
    return expected;
  } catch { throw unavailable(); }
}

/** A partial or malformed configuration must never silently use the runtime. */
function scopedMode(): boolean {
  const flag = process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB;
  if (flag !== undefined && flag !== 'true' && flag !== 'false') throw unavailable();
  return flag === 'true' || Object.values(SCOPES).some(s => process.env[s.env] !== undefined);
}

function validateScopedConfiguration(): void {
  if (!scopedMode()) return;
  const passwords = new Set<string>();
  for (const scope of Object.keys(SCOPES) as SecurityScope[]) {
    const raw = process.env[SCOPES[scope].env]?.trim();
    if (!raw) throw unavailable();
    validateSecurityTarget(process.env.DATABASE_URL ?? '', raw, scope);
    const password = decodeURIComponent(new URL(raw).password);
    if (passwords.has(password)) throw unavailable();
    passwords.add(password);
  }
  const deletion = process.env.ACCOUNT_DELETION_DATABASE_URL?.trim();
  if (deletion) {
    try {
      if (passwords.has(decodeURIComponent(new URL(deletion).password))) throw unavailable();
    } catch { throw unavailable(); }
  }
}

/** Legacy compatibility only when no scoped configuration is present. */
export async function securityDb(provider: SecurityDataSources | undefined, runtime: DataSource, scope: SecurityScope): Promise<DataSource> {
  if (provider) return provider.get(runtime, scope);
  if (scopedMode()) throw unavailable();
  return runtime;
}

@Injectable()
export class SecurityDataSources implements OnModuleDestroy {
  private readonly connections = new Map<SecurityScope, Promise<DataSource>>();

  async get(runtime: DataSource, scope: SecurityScope): Promise<DataSource> {
    validateScopedConfiguration();
    const raw = process.env[SCOPES[scope].env]?.trim();
    if (!raw) {
      if (process.env.NEXUS_REQUIRE_SCOPED_SECURITY_DB === 'true') throw unavailable();
      return runtime;
    }
    const expected = validateSecurityTarget(process.env.DATABASE_URL ?? '', raw, scope);
    // Reject shared scoped/deletion credentials even if the usernames differ.
    for (const key of [...Object.values(SCOPES).map(s => s.env), 'ACCOUNT_DELETION_DATABASE_URL']) {
      if (key === SCOPES[scope].env) continue;
      const other = process.env[key]?.trim();
      if (other) {
        try {
          if (decodeURIComponent(new URL(other).password) === decodeURIComponent(new URL(raw).password)) throw unavailable();
        } catch { throw unavailable(); }
      }
    }
    let pending = this.connections.get(scope);
    if (!pending) {
      pending = this.connect(raw, expected).catch(() => {
        this.connections.delete(scope);
        throw unavailable();
      });
      this.connections.set(scope, pending);
    }
    return pending;
  }

  private async connect(raw: string, expected: string): Promise<DataSource> {
    const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(raw, process.env),
      synchronize: false, entities: [], extra: { max: 2, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      const [row] = await db.query<Array<{ login: string; effective: string; restricted: boolean; no_memberships: boolean }>>(
        'SELECT session_user::text AS login, current_user::text AS effective, NOT (rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication) AS restricted, NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid) AS no_memberships FROM pg_roles WHERE rolname=current_user');
      if (row?.login !== expected || row.effective !== expected || !row.restricted || !row.no_memberships) throw unavailable();
      return db;
    } catch (error) {
      if (db.isInitialized) await db.destroy();
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    const pools = await Promise.allSettled(this.connections.values());
    await Promise.all(pools.map(async pool => {
      if (pool.status === 'fulfilled' && pool.value.isInitialized) await pool.value.destroy();
    }));
    this.connections.clear();
  }
}

@Global()
@Module({ providers: [SecurityDataSources], exports: [SecurityDataSources] })
export class SecurityDataSourcesModule {}
