import type { resolvePostgresConnection } from './postgres-ssl';

type Environment = Readonly<Record<string, string | undefined>>;
type PostgresSettings = ReturnType<typeof resolvePostgresConnection>;
type RedisSettings = { host: string; port: number; username: string; password: string };
type Row = Record<string, unknown>;

interface DatabaseProbe {
  connect(): Promise<void>;
  verifiedTls(): boolean;
  query(sql: string): Promise<{ rows: Row[] }>;
  end(): Promise<void>;
}

interface RedisProbe {
  connect(): Promise<void>;
  verifiedTls(): boolean;
  ping(): Promise<string>;
  disconnect(): void;
}

export interface ProbeDependencies {
  resolvePostgres: typeof resolvePostgresConnection;
  database(settings: PostgresSettings): DatabaseProbe;
  redis(settings: RedisSettings): RedisProbe;
}

const STAGING_PROJECT = 'dvpgvchvackudnjyosag';
const STAGING_SERVICE = 'srv-dc3ccde8bjmc73f9jieg';
const API_ROLE = 'nexus_staging_api_login';
const DEADLINE_MS = 5_000;
const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

function validHost(value: string | undefined): value is string {
  return typeof value === 'string' && value.length <= 253 && HOST_PATTERN.test(value);
}

function approvedDatabase(env: Environment): string | null {
  const raw = env.DATABASE_URL;
  const host = env.NEXUS_ATTEST_DB_HOST;
  if (!raw || !validHost(host)) return null;
  try {
    const url = new URL(raw);
    const direct = host === `db.${STAGING_PROJECT}.supabase.co`;
    const pooler = host.endsWith('.pooler.supabase.com');
    if (!direct && !pooler) return null;
    const login = direct ? API_ROLE : `${API_ROLE}.${STAGING_PROJECT}`;
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== host ||
        (url.port || '5432') !== '5432' || url.pathname !== '/postgres' ||
        decodeURIComponent(url.username) !== login || !decodeURIComponent(url.password) || url.hash) return null;
    // Reject options capable of overriding TLS, identity or startup settings.
    const options = [...url.searchParams.entries()];
    if (options.length > 1 || options.some(([key, value]) =>
      key !== 'sslmode' || !['require', 'verify-ca', 'verify-full'].includes(value))) return null;
    return raw;
  } catch {
    return null;
  }
}

function approvedRedis(env: Environment): RedisSettings | null {
  const raw = env.REDIS_URL;
  const host = env.NEXUS_ATTEST_REDIS_HOST;
  const productionHost = env.NEXUS_ATTEST_PRODUCTION_REDIS_HOST;
  if (!raw || !validHost(host) || !validHost(productionHost) ||
      host === productionHost || !host.endsWith('.upstash.io')) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'rediss:' || url.hostname !== host || (url.port || '6379') !== '6379' ||
        !['', '/', '/0'].includes(url.pathname) || url.search || url.hash ||
        decodeURIComponent(url.username) !== 'default' || !decodeURIComponent(url.password)) return null;
    return { host, port: 6379, username: 'default', password: decodeURIComponent(url.password) };
  } catch {
    return null;
  }
}

/** Offline view of the existing runtime target guards. No driver is constructed. */
export function reviewStagingRuntimeConfiguration(env: Environment) {
  const redis = approvedRedis(env);
  return {
    serviceApproved: env.RENDER_SERVICE_ID === STAGING_SERVICE && env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
    databaseTargetApproved: approvedDatabase(env) !== null,
    redisTargetApproved: redis !== null,
    redisHostsDistinct: redis !== null,
  };
}

const BEGIN = 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';
const METADATA = `SELECT
  current_database() = 'postgres' AS database_matches,
  session_user = 'nexus_staging_api_login' AS login_matches,
  current_user = 'nexus_staging_api_login' AS effective_matches,
  current_setting('transaction_read_only') = 'on' AS read_only,
  COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false) AS server_tls,
  COALESCE((SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication)
    FROM pg_roles WHERE rolname = current_user), false) AS restricted_role,
  pg_has_role(current_user, 'nexus_staging_runtime', 'USAGE') AS runtime_inherited,
  NOT pg_has_role(current_user, 'nexus_staging_migrator', 'MEMBER') AS migrator_denied,
  NOT has_schema_privilege(current_user, 'public', 'CREATE') AS ddl_denied,
  NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND pg_has_role(current_user, c.relowner, 'MEMBER')) AS ownership_denied,
  to_regclass('public.schema_migrations') IS NOT NULL AS tracker_exists,
  NOT COALESCE(has_table_privilege(current_user, to_regclass('public.schema_migrations'),
    'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'), true)
  AND NOT COALESCE(has_any_column_privilege(current_user, to_regclass('public.schema_migrations'),
    'SELECT,INSERT,UPDATE,REFERENCES'), true) AS tracker_denied`;

function evidence() {
  return {
    database: {
      targetApproved: false, clientTlsVerified: false, serverTls: false, readOnly: false,
      databaseMatches: false, loginMatches: false, effectiveMatches: false,
      restrictedRole: false, runtimeInherited: false, migratorDenied: false,
      ddlDenied: false, ownershipDenied: false, trackerExists: false, trackerDenied: false,
      rollbackCompleted: false, connectionClosed: false,
    },
    redis: { targetApproved: false, configuredHostsDistinct: false, tlsVerified: false,
      pingPassed: false, connectionClosed: false },
    disposition: 'BLOCKED_PENDING_ATTESTATION' as
      'BLOCKED_PENDING_ATTESTATION' | 'PROBE_CHECKS_PASS_REVIEW_REQUIRED',
  };
}

type Evidence = ReturnType<typeof evidence>;

async function deadline<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Probe deadline exceeded')), DEADLINE_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function recordMetadata(result: Evidence['database'], row: Row | undefined): void {
  result.databaseMatches = row?.database_matches === true;
  result.loginMatches = row?.login_matches === true;
  result.effectiveMatches = row?.effective_matches === true;
  result.readOnly = row?.read_only === true;
  result.serverTls = row?.server_tls === true;
  result.restrictedRole = row?.restricted_role === true;
  result.runtimeInherited = row?.runtime_inherited === true;
  result.migratorDenied = row?.migrator_denied === true;
  result.ddlDenied = row?.ddl_denied === true;
  result.ownershipDenied = row?.ownership_denied === true;
  result.trackerExists = row?.tracker_exists === true;
  result.trackerDenied = row?.tracker_denied === true;
}

async function probeDatabase(client: DatabaseProbe, result: Evidence['database']): Promise<void> {
  let began = false;
  try {
    await deadline(() => client.connect());
    result.clientTlsVerified = client.verifiedTls();
    if (!result.clientTlsVerified) return;
    await deadline(() => client.query(BEGIN));
    began = true;
    const { rows } = await deadline(() => client.query(METADATA));
    recordMetadata(result, rows.length === 1 ? rows[0] : undefined);
  } catch {
    // Never log driver errors, which may contain URLs or credentials.
  } finally {
    if (began) {
      try {
        await deadline(() => client.query('ROLLBACK'));
        result.rollbackCompleted = true;
      } catch {
        // Closing the session also ends its read-only transaction.
      }
    }
    try {
      await deadline(() => client.end());
      result.connectionClosed = true;
    } catch {
      // The CLI has a hard process deadline as a final cleanup guard.
    }
  }
}

async function probeRedis(client: RedisProbe, result: Evidence['redis']): Promise<void> {
  try {
    await deadline(() => client.connect());
    result.tlsVerified = client.verifiedTls();
    if (result.tlsVerified) result.pingPassed = await deadline(() => client.ping()) === 'PONG';
  } catch {
    // No raw error output.
  } finally {
    try {
      client.disconnect();
      result.connectionClosed = true;
    } catch {
      // Keep failure evidence false.
    }
  }
}

/** Manual review-only probe. No provider writes, migrations or Nest startup. */
export async function attestStagingRuntime(env: Environment, dependencies: ProbeDependencies): Promise<Evidence> {
  const report = evidence();
  if (env.RENDER_SERVICE_ID !== STAGING_SERVICE || env.NODE_TLS_REJECT_UNAUTHORIZED === '0') return report;
  const db = approvedDatabase(env);
  const redis = approvedRedis(env);
  report.database.targetApproved = db !== null;
  report.redis.targetApproved = redis !== null;
  report.redis.configuredHostsDistinct = redis !== null;
  // Validate both target references before either network connection.
  if (!db || !redis) return report;
  try {
    const settings = dependencies.resolvePostgres(db, { ...env, NODE_ENV: 'production' });
    if (settings.ssl?.rejectUnauthorized !== true) return report;
    await probeDatabase(dependencies.database(settings), report.database);
    if (!Object.values(report.database).every(Boolean)) return report;
    await probeRedis(dependencies.redis(redis), report.redis);
    if (Object.values(report.redis).every(Boolean)) report.disposition = 'PROBE_CHECKS_PASS_REVIEW_REQUIRED';
  } catch {
    // Factory and resolver errors remain redacted.
  }
  return report;
}
