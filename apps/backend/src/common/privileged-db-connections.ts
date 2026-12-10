import { Global, Injectable, Module, OnApplicationShutdown, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource, type QueryRunner } from 'typeorm';
import { resolvePostgresConnection } from '../config/postgres-ssl';

type Kind = 'analytics' | 'moderation' | 'storyCleanup';
type Target = { role: string; database: string };
const configs = {
  analytics: { env: 'ANALYTICS_PRIVACY_DATABASE_URL', role: 'nexus_staging_analytics_privacy', fixture: 'nexus_qa_analytics_privacy' },
  moderation: { env: 'MODERATION_DATABASE_URL', role: 'nexus_staging_moderation', fixture: 'nexus_qa_moderation' },
  storyCleanup: { env: 'STORY_STORAGE_CLEANUP_DATABASE_URL', role: 'nexus_staging_story_cleanup_worker', fixture: 'nexus_qa_story_cleanup_worker' },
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
type Identity = {
  login: string; effective: string; database_name: string; restricted: boolean;
  no_memberships: boolean; no_create: boolean; server_tls: boolean;
};
type QueryAccess = Pick<DataSource, 'query'>;

/** Callers cannot acquire a raw pool or supply a different query runner. */
export type PrivilegedConnection = QueryAccess & {
  transaction<T>(operation: (manager: QueryAccess) => Promise<T>): Promise<T>;
};

export type StoryStorageJob = Readonly<{
  job_id: string; author_id: string; media_url: string; object_key: string; lease_token: string;
}>;

/** Fixed capabilities only; callers cannot issue arbitrary SQL on this worker. */
export interface StoryStorageCleanupConnection {
  attest(): Promise<void>;
  reap(): Promise<void>;
  claim(): Promise<StoryStorageJob | null>;
  finish(jobId: string, leaseToken: string, succeeded: boolean): Promise<boolean>;
}

type Configuration = {
  kind: Kind;
  fingerprint: string;
  target: Target;
  settings: ReturnType<typeof resolvePostgresConnection>;
};

const identitySql =
  "SELECT session_user::text AS login,current_user::text AS effective,current_database() AS database_name," +
  "rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR rolinherit) AS restricted," +
  "NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid OR roleid=pg_roles.oid) AS no_memberships," +
  "NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('public','extensions') " +
  "AND has_schema_privilege(current_user,n.oid,'CREATE')) AS no_create," +
  "COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()),false) AS server_tls FROM pg_roles WHERE rolname=current_user";

// The new story worker must have exactly the three reviewed public capabilities,
// no direct relation/sequence ACLs, no elevated owner membership, and verified TLS.
const storyCapabilitySql = `
  WITH expected(oid) AS (VALUES
    (to_regprocedure('public.claim_story_storage_cleanup()')),
    (to_regprocedure('public.finish_story_storage_cleanup(uuid,uuid,boolean)')),
    (to_regprocedure('public.reap_story_storage_cleanup()')))
  SELECT
    (SELECT count(*) FROM expected e JOIN pg_proc p ON p.oid=e.oid
      JOIN pg_roles o ON o.oid=p.proowner
      WHERE p.prosecdef AND o.rolname='nexus_story_cleanup_owner'
        AND NOT (o.rolcanlogin OR o.rolsuper OR o.rolcreaterole OR o.rolcreatedb OR o.rolbypassrls OR o.rolreplication OR o.rolinherit)
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=o.oid OR m.roleid=o.oid)
        AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('public','extensions')
          AND has_schema_privilege(o.oid,n.oid,'CREATE'))
        AND NOT pg_has_role(current_user,p.proowner,'MEMBER')
        AND has_function_privilege(current_user,p.oid,'EXECUTE')
        AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS setting(value)
          WHERE replace(setting.value,' ','')='search_path=pg_catalog,pg_temp')
        AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))=3
    AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.prokind IN ('f','p')
        AND has_function_privilege(current_user,p.oid,'EXECUTE')
        AND NOT EXISTS (SELECT 1 FROM expected e WHERE e.oid=p.oid))
    AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('public','auth','storage','vault')
        AND (pg_has_role(current_user,c.relowner,'MEMBER')
          OR CASE WHEN c.relkind='S' THEN has_sequence_privilege(current_user,c.oid,'USAGE,SELECT,UPDATE')
          WHEN c.relkind IN ('r','p','v','m','f') THEN
            has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
            OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
          ELSE false END))
    AND NOT has_database_privilege(current_user,current_database(),'CREATE,TEMP')
    AS ok`;

/** Lazy, independent pools. Missing/misconfigured credentials never fall back to runtime. */
@Injectable()
export class PrivilegedDbConnections implements OnApplicationShutdown {
  private readonly entries = new Map<Kind, Entry>();
  private closing = false;

  constructor(@InjectDataSource() private readonly runtime: DataSource) {}

  analytics(): Promise<PrivilegedConnection> { return this.access('analytics'); }
  moderation(): Promise<PrivilegedConnection> { return this.access('moderation'); }

  async storyStorageCleanup(): Promise<StoryStorageCleanupConnection> {
    const kind = 'storyCleanup' as const;
    const config = this.configuration(kind);
    await this.pool(kind, config);
    this.assertBound(kind, config.fingerprint);
    const run = <T>(operation: (runner: QueryRunner) => Promise<T>) =>
      this.run(kind, config.fingerprint, operation);
    return {
      attest: () => run(async () => undefined),
      reap: () => run(async runner => { await runner.query('SELECT public.reap_story_storage_cleanup()'); }),
      claim: () => run(async runner => {
        const rows = await runner.query('SELECT * FROM public.claim_story_storage_cleanup()') as StoryStorageJob[];
        if (!Array.isArray(rows) || rows.length > 1) throw unavailable();
        return rows[0] ?? null;
      }),
      finish: (jobId, leaseToken, succeeded) => run(async runner => {
        const rows = await runner.query('SELECT public.finish_story_storage_cleanup($1,$2,$3) AS changed',
          [jobId, leaseToken, succeeded]) as Array<{ changed: boolean }>;
        return rows.length === 1 && rows[0]?.changed === true;
      }),
    };
  }

  private configuration(kind: Kind): Configuration {
    try {
      if (this.closing || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw unavailable();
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
        ...Object.entries(configs).filter(([peer]) => peer !== kind).map(([, peer]) => process.env[peer.env])]
        .filter((value): value is string => Boolean(value));
      const target = validatePrivilegedTarget(options.url, raw, fixture ? config.fixture : config.role, peers);
      const settings = resolvePostgresConnection(raw, kind === 'storyCleanup' ? { ...process.env, NODE_ENV: 'production' } : process.env);
      const fingerprint = createHash('sha256').update(options.url).update('\0').update(raw)
        .update('\0').update(process.env.NODE_ENV ?? '').update('\0').update(process.env.DATABASE_SSL_CA_PEM ?? '')
        .update('\0').update(String(fixture)).digest('hex');
      return { kind, fingerprint, target, settings };
    } catch { throw unavailable(); }
  }

  private assertBound(kind: Kind, fingerprint: string): void {
    if (this.configuration(kind).fingerprint !== fingerprint) throw unavailable();
  }

  private async pool(kind: Kind, config: Configuration): Promise<DataSource> {
    const existing = this.entries.get(kind);
    // Configuration changes require a restart. Never reuse a pool for changed credentials.
    if (existing) {
      if (existing.fingerprint !== config.fingerprint) throw unavailable();
      return existing.pool;
    }
    const pool = this.connect(config).catch(() => {
      this.entries.delete(kind);
      throw unavailable();
    });
    this.entries.set(kind, { fingerprint: config.fingerprint, pool });
    return pool;
  }

  private async access(kind: Kind): Promise<PrivilegedConnection> {
    const config = this.configuration(kind);
    await this.pool(kind, config);
    this.assertBound(kind, config.fingerprint);
    // Bind even retained handles to the configuration observed at acquisition.
    return {
      query: <T = unknown>(sql: string, parameters?: unknown[]) =>
        this.run(kind, config.fingerprint, runner => runner.query(sql, parameters) as Promise<T>),
      transaction: <T>(operation: (manager: QueryAccess) => Promise<T>) =>
        this.run(kind, config.fingerprint, runner => runner.manager.transaction(manager =>
          operation({ query: <R = unknown>(sql: string, parameters?: unknown[]) =>
            manager.query<R>(sql, parameters) }))),
    };
  }

  private async run<T>(kind: Kind, fingerprint: string, operation: (runner: QueryRunner) => Promise<T>): Promise<T> {
    const config = this.configuration(kind);
    if (config.fingerprint !== fingerprint) throw unavailable();
    const db = await this.pool(kind, config);
    const runner = db.createQueryRunner();
    try {
      try {
        this.assertBound(kind, fingerprint);
        await runner.connect();
        await this.verify(runner, config);
        this.assertBound(kind, fingerprint);
      } catch { throw unavailable(); }
      // Preserve SQLSTATE and domain failures from the operation itself; do not retry writes.
      return await operation(runner);
    } finally { await runner.release(); }
  }

  private async verify(runner: QueryRunner, config: Configuration): Promise<void> {
    const [row] = await runner.query(identitySql) as Identity[];
    if (row?.login !== config.target.role || row.effective !== config.target.role ||
        row.database_name !== config.target.database || row.restricted !== true ||
        row.no_memberships !== true || row.no_create !== true || this.closing ||
        (config.settings.ssl?.rejectUnauthorized === true && row.server_tls !== true)) throw unavailable();
    if (config.kind === 'storyCleanup') {
      const rows = await runner.query(storyCapabilitySql) as Array<{ ok: boolean }>;
      if (rows.length !== 1 || rows[0]?.ok !== true) throw unavailable();
    }
  }

  private async connect(config: Configuration): Promise<DataSource> {
    const db = new DataSource({ type: 'postgres', ...config.settings,
      entities: [], synchronize: false, extra: { max: 2, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      const runner = db.createQueryRunner();
      try {
        await runner.connect();
        await this.verify(runner, config);
      } finally { await runner.release(); }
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
