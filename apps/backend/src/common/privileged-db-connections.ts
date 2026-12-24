import { Global, Injectable, Module, OnApplicationShutdown, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { resolvePostgresConnection } from '../config/postgres-ssl';

type Kind = 'analytics' | 'moderation';
type Target = { role: string; database: string };
const configs = {
  analytics: { env: 'ANALYTICS_PRIVACY_DATABASE_URL', role: 'nexus_staging_analytics_privacy', fixture: 'nexus_qa_analytics_privacy' },
  moderation: { env: 'MODERATION_DATABASE_URL', role: 'nexus_staging_moderation', fixture: 'nexus_qa_moderation' },
} as const;

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: 'privileged.database_unavailable', message: 'This operation is temporarily unavailable.' });
}

/** Pure check: no connection, no secret-bearing error. */
export function validatePrivilegedTarget(runtimeRaw: string, workerRaw: string, expectedRole: string, peers: readonly string[] = []): Target {
  try {
    const runtime = new URL(runtimeRaw);
    const worker = new URL(workerRaw);
    const runtimeUser = decodeURIComponent(runtime.username);
    const workerUser = decodeURIComponent(worker.username);
    const password = decodeURIComponent(worker.password);
    const pooler = worker.hostname.endsWith('.pooler.supabase.com');
    const suffix = pooler ? '.' + runtimeUser.split('.').at(-1) : '';
    const database = decodeURIComponent(worker.pathname.slice(1));
    if (!['postgres:', 'postgresql:'].includes(worker.protocol) || worker.protocol !== runtime.protocol ||
        !worker.hostname || worker.hostname !== runtime.hostname ||
        (worker.port || '5432') !== (runtime.port || '5432') || worker.pathname !== runtime.pathname ||
        !database || database.includes('/') || runtime.hash || worker.hash ||
        !runtimeUser || !runtime.password || !password || password === decodeURIComponent(runtime.password) ||
        workerUser !== expectedRole + suffix || workerUser === runtimeUser ||
        (pooler && !/^[a-z0-9]{20}$/.test(suffix.slice(1))) ||
        [...worker.searchParams.keys()].some(key => key !== 'sslmode') ||
        worker.searchParams.getAll('sslmode').length > 1) throw unavailable();
    for (const raw of peers) {
      if (!raw.trim()) continue;
      const peer = new URL(raw);
      if (decodeURIComponent(peer.username) === workerUser || decodeURIComponent(peer.password) === password) throw unavailable();
    }
    return { role: expectedRole, database };
  } catch { throw unavailable(); }
}

type Entry = { fingerprint: string; pool: Promise<DataSource> };
type Identity = { login: string; effective: string; database_name: string; restricted: boolean; no_memberships: boolean; no_create: boolean };

/** Lazy, independent pools. Missing/misconfigured credentials never fall back to runtime. */
@Injectable()
export class PrivilegedDbConnections implements OnApplicationShutdown {
  private readonly entries = new Map<Kind, Entry>();
  private closing = false;

  constructor(@InjectDataSource() private readonly runtime: DataSource) {}

  analytics(): Promise<DataSource> { return this.get('analytics'); }
  moderation(): Promise<DataSource> { return this.get('moderation'); }

  private async get(kind: Kind): Promise<DataSource> {
    if (this.closing) throw unavailable();
    const config = configs[kind];
    const raw = process.env[config.env]?.trim();
    // Use the effective default DataSource URL, not a second independently mutable env target.
    const options = this.runtime.options;
    if (!raw || options.type !== 'postgres' || !options.url || !this.runtime.isInitialized) throw unavailable();
    const fixture = process.env.NODE_ENV === 'test' && process.env.GITHUB_ACTIONS === 'true' &&
      process.env.NEXUS_GATE_23D_DISPOSABLE === '1';
    if (fixture) {
      const url = new URL(options.url);
      if (url.hostname !== '127.0.0.1' || url.port !== '5432' || url.pathname !== '/nexa_qa_bootstrap') throw unavailable();
    }
    const peers = [process.env.ACCOUNT_DELETION_DATABASE_URL, process.env.ACCOUNT_CLEANUP_DATABASE_URL,
      process.env[kind === 'analytics' ? configs.moderation.env : configs.analytics.env]]
      .filter((value): value is string => Boolean(value));
    const target = validatePrivilegedTarget(options.url, raw, fixture ? config.fixture : config.role, peers);
    const fingerprint = createHash('sha256').update(options.url).update('\0').update(raw)
      .update('\0').update(process.env.NODE_ENV ?? '').update('\0').update(process.env.DATABASE_SSL_CA_PEM ?? '').digest('hex');
    const existing = this.entries.get(kind);
    // Configuration changes require a restart. Never reuse a pool for changed credentials.
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw unavailable();
      return existing.pool;
    }
    const pool = this.connect(raw, target).catch(() => {
      this.entries.delete(kind);
      throw unavailable();
    });
    this.entries.set(kind, { fingerprint, pool });
    return pool;
  }

  private async connect(raw: string, target: Target): Promise<DataSource> {
    const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(raw, process.env),
      entities: [], synchronize: false, extra: { max: 2, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      const [row] = await db.query<Identity[]>(
        "SELECT session_user::text AS login,current_user::text AS effective,current_database() AS database_name," +
        "rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit) AS restricted," +
        "NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid) AS no_memberships," +
        "NOT has_schema_privilege(oid,'public','CREATE') AS no_create FROM pg_roles WHERE rolname=current_user");
      if (row?.login !== target.role || row.effective !== target.role || row.database_name !== target.database ||
          !row.restricted || !row.no_memberships || !row.no_create || this.closing) throw unavailable();
      return db;
    } catch {
      if (db.isInitialized) await db.destroy().catch(() => undefined);
      throw unavailable();
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.closing = true;
    const entries = [...this.entries.values()];
    this.entries.clear();
    await Promise.allSettled(entries.map(async ({ pool }) => {
      const db = await pool;
      if (db.isInitialized) await db.destroy();
    }));
  }
}

@Global()
@Module({ providers: [PrivilegedDbConnections], exports: [PrivilegedDbConnections] })
export class PrivilegedDbModule {}
