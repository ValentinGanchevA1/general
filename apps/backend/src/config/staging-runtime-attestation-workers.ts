import type { ProbeDependencies } from './staging-runtime-attestation';
import { capabilityOwnerRelationAclSql } from './capability-owner-acl';
import { infWorkerEvidence, inspectInfWorker } from './inf-worker-probe';

type Environment = Readonly<Record<string, string | undefined>>;
type Role = 'nexus_staging_api_login' | 'nexus_staging_deletion_worker' | 'nexus_staging_cleanup_worker';
type WorkerRole = Exclude<Role, 'nexus_staging_api_login'>;
type Target = { raw: string; password: string; protocol: string };
const PROJECT = 'dvpgvchvackudnjyosag';
const SERVICE = 'srv-dc3ccde8bjmc73f9jieg';
const DELETION = 'nexus_staging_deletion_worker';
const CLEANUP = 'nexus_staging_cleanup_worker';
const API = 'nexus_staging_api_login';
const BEGIN = 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';

function target(raw: string | undefined, host: string, role: Role): Target | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const direct = host === `db.${PROJECT}.supabase.co`;
    const pooler = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.pooler\.supabase\.com$/.test(host);
    const login = direct ? role : `${role}.${PROJECT}`;
    const password = decodeURIComponent(url.password);
    if ((!direct && !pooler) || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== host || (url.port || '5432') !== '5432' || url.pathname !== '/postgres' ||
      decodeURIComponent(url.username) !== login || !password || url.hash) return null;
    const options = [...url.searchParams.entries()];
    if (options.length > 1 || options.some(([key, value]) =>
      key !== 'sslmode' || !['require', 'verify-ca', 'verify-full'].includes(value))) return null;
    return { raw, password, protocol: url.protocol };
  } catch { return null; }
}

/** Recognize the managed staging service or its pinned database, even if a flag is missing. */
export function requiresStagingWorkerIsolation(env: Environment): boolean {
  if (env.RENDER_SERVICE_ID === SERVICE) return true;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    return url.hostname === `db.${PROJECT}.supabase.co` ||
      decodeURIComponent(url.username).endsWith(`.${PROJECT}`) ||
      decodeURIComponent(url.username) === API;
  } catch { return false; }
}

/** Runtime uses the same pinned target parser as the manual probe; no network access. */
export function assertStagingWorkerConfiguration(env: Environment): void {
  if (!requiresStagingWorkerIsolation(env)) return;
  let host: string;
  try { host = new URL(env.DATABASE_URL ?? '').hostname; }
  catch { throw new Error('Restricted staging worker configuration unavailable'); }
  const api = target(env.DATABASE_URL, host, API);
  const deletion = target(env.ACCOUNT_DELETION_DATABASE_URL, host, DELETION);
  const cleanup = target(env.ACCOUNT_CLEANUP_DATABASE_URL, host, CLEANUP);
  if (env.RENDER_SERVICE_ID !== SERVICE || env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      env.ACCOUNT_DELETION_REQUIRE_WORKER !== 'true' || env.ACCOUNT_CLEANUP_ENABLED !== 'true' ||
      !api || !deletion || !cleanup || api.protocol !== deletion.protocol || api.protocol !== cleanup.protocol ||
      new Set([api.password, deletion.password, cleanup.password]).size !== 3) {
    throw new Error('Restricted staging worker configuration unavailable');
  }
}

function workerEvidence() {
  return { clientTlsVerified: false, metadataVerified: false, rollbackCompleted: false, connectionClosed: false };
}

const routines = {
  [DELETION]: ['delete_account_atomic(uuid,text,integer)'],
  [CLEANUP]: ['claim_account_cleanup()', 'finish_account_cleanup(uuid,uuid,boolean)', 'reap_account_cleanup()'],
} as const;

// Only fixed role and routine names from this module are interpolated, never environment values.
// Catalog checks are intentionally conservative; unrelated executable public routines block review.
export function workerMetadataSql(role: WorkerRole, readOnly = true): string {
  const expected = routines[role].map(name => `to_regprocedure('public.${name}')`).join(', ');
  const path = role === DELETION ? 'pg_catalog,public,extensions,pg_temp' : 'pg_catalog,pg_temp';
  const kind = role === DELETION ? 'deletion' : 'cleanup';
  const owner = role === DELETION ? 'nexus_account_deletion_owner' : 'nexus_account_cleanup_owner';
  const ownerPredicate = `AND o.rolname='${owner}'
    AND NOT (o.rolcanlogin OR o.rolinherit OR o.rolsuper OR o.rolcreatedb OR o.rolcreaterole OR o.rolbypassrls OR o.rolreplication)
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=o.oid OR m.roleid=o.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('public','extensions')
      AND has_schema_privilege(o.oid,n.oid,'CREATE'))`;
  return `SELECT current_database()='postgres'
    AND session_user='${role}' AND current_user='${role}'
    ${readOnly ? "AND current_setting('transaction_read_only')='on'" : ''}
    AND COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()),false)
    AND COALESCE((SELECT rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid)
      FROM pg_roles r WHERE rolname=current_user),false)
    AND NOT EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname IN ('public','extensions')
      AND has_schema_privilege(current_user,n.oid,'CREATE'))
    AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND (pg_has_role(current_user,c.relowner,'MEMBER')
        OR CASE WHEN c.relkind='S' THEN has_sequence_privilege(current_user,c.oid,'USAGE,SELECT,UPDATE')
        WHEN c.relkind IN ('r','p','v','m','f') THEN
          has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
        ELSE false END))
    AND (SELECT count(*) FROM pg_proc p JOIN pg_roles o ON o.oid=p.proowner WHERE p.oid IN (${expected})
      AND p.prosecdef AND has_function_privilege(current_user,p.oid,'EXECUTE')
      AND NOT pg_has_role(current_user,p.proowner,'MEMBER')
      AND EXISTS (SELECT 1 FROM unnest(p.proconfig) AS setting(value)
        WHERE replace(setting.value,' ','')='search_path=${path}')
      ${ownerPredicate}
      ${capabilityOwnerRelationAclSql(kind)})=${routines[role].length}
    AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.prokind IN ('f','p') AND has_function_privilege(current_user,p.oid,'EXECUTE')
      AND p.oid NOT IN (${expected}))
    AS ok`;
}

async function deadline<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Worker probe deadline exceeded')), 5000);
    })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

async function inspect(client: ReturnType<ProbeDependencies['database']>, role: WorkerRole,
  result: ReturnType<typeof workerEvidence>): Promise<void> {
  let began = false;
  try {
    await deadline(() => client.connect());
    result.clientTlsVerified = client.verifiedTls();
    if (!result.clientTlsVerified) return;
    await deadline(() => client.query(BEGIN));
    began = true;
    const { rows } = await deadline(() => client.query(workerMetadataSql(role)));
    result.metadataVerified = rows.length === 1 && rows[0]?.ok === true;
  } catch {
    // Errors can contain credentials. Never include them in evidence.
  } finally {
    if (began) {
      try { await deadline(() => client.query('ROLLBACK')); result.rollbackCompleted = true; }
      catch { /* remain blocked */ }
    }
    try { await deadline(() => client.end()); result.connectionClosed = true; }
    catch { /* remain blocked */ }
  }
}

type WorkerTargets = Readonly<{ deletion: Target; cleanup: Target }>;
type WorkerProbeDependencies = Pick<ProbeDependencies, 'resolvePostgres' | 'database'>;

function evaluateWorkerConfiguration(env: Environment) {
  const host = env.NEXUS_ATTEST_DB_HOST ?? '';
  const api = target(env.DATABASE_URL, host, API);
  const deletion = target(env.ACCOUNT_DELETION_DATABASE_URL, host, DELETION);
  const cleanup = target(env.ACCOUNT_CLEANUP_DATABASE_URL, host, CLEANUP);
  const configuration = {
    serviceApproved: env.RENDER_SERVICE_ID === SERVICE && env.NODE_TLS_REJECT_UNAUTHORIZED !== '0',
    requiredWorker: env.ACCOUNT_DELETION_REQUIRE_WORKER === 'true',
    cleanupEnabled: env.ACCOUNT_CLEANUP_ENABLED === 'true',
    apiTargetApproved: api !== null,
    deletionTargetApproved: deletion !== null && api?.protocol === deletion.protocol,
    cleanupTargetApproved: cleanup !== null && api?.protocol === cleanup.protocol,
    credentialsDistinct: Boolean(api && deletion && cleanup &&
      new Set([api.password, deletion.password, cleanup.password]).size === 3),
  };
  const approved: WorkerTargets | null =
    api && deletion && cleanup && Object.values(configuration).every(Boolean)
      ? { deletion, cleanup } : null;
  return { configuration, approved };
}

/** Offline review of the same target guards; never return target URLs or passwords. */
export function reviewInfWorkerConfiguration(env: Environment) {
  return evaluateWorkerConfiguration(env).configuration;
}

async function probeApprovedWorkers(
  env: Environment, targets: WorkerTargets, dependencies: WorkerProbeDependencies,
  deletion: ReturnType<typeof workerEvidence>, cleanup: ReturnType<typeof workerEvidence>,
): Promise<boolean> {
  const secureEnv = { ...env, NODE_ENV: 'production' };
  const deleteSettings = dependencies.resolvePostgres(targets.deletion.raw, secureEnv);
  const cleanupSettings = dependencies.resolvePostgres(targets.cleanup.raw, secureEnv);
  // Both resolvers must require verified TLS before either client is created.
  if (deleteSettings.ssl?.rejectUnauthorized !== true || cleanupSettings.ssl?.rejectUnauthorized !== true) return false;
  await inspect(dependencies.database(deleteSettings), DELETION, deletion);
  if (!Object.values(deletion).every(Boolean)) return false;
  await inspect(dependencies.database(cleanupSettings), CLEANUP, cleanup);
  return Object.values(cleanup).every(Boolean);
}

/** Manual review-only worker probe; no Nest startup or worker routine execution. */
export async function attestStagingWorkers(env: Environment, dependencies: WorkerProbeDependencies) {
  const { configuration, approved } = evaluateWorkerConfiguration(env);
  const report = {
    configuration,
    deletion: workerEvidence(), cleanup: workerEvidence(),
    disposition: 'BLOCKED_PENDING_ATTESTATION' as 'BLOCKED_PENDING_ATTESTATION' | 'PROBE_CHECKS_PASS_REVIEW_REQUIRED',
  };
  if (!approved) return report;
  try {
    if (await probeApprovedWorkers(env, approved, dependencies, report.deletion, report.cleanup)) {
      report.disposition = 'PROBE_CHECKS_PASS_REVIEW_REQUIRED';
    }
  } catch { /* redacted resolver/factory failure */ }
  return report;
}

/** Explicit candidate-model entry point. Never replace the C2 probe by default.
 * Only caller-injected reviewed drivers can open connections. A PASS requires
 * human review and is not authorization for managed execution or deployment.
 */
export async function attestInfStagingWorkers(env: Environment, dependencies: WorkerProbeDependencies) {
  const { configuration, approved } = evaluateWorkerConfiguration(env);
  const report = {
    contract: 'INF_DIRECT_TRANSACTION_V1' as const,
    configuration,
    deletion: infWorkerEvidence(), cleanup: infWorkerEvidence(),
    disposition: 'BLOCKED_PENDING_ATTESTATION' as 'BLOCKED_PENDING_ATTESTATION' | 'PROBE_CHECKS_PASS_REVIEW_REQUIRED',
  };
  if (!approved) return report;
  try {
    const secureEnv = { ...env, NODE_ENV: 'production' };
    const deletionSettings = dependencies.resolvePostgres(approved.deletion.raw, secureEnv);
    const cleanupSettings = dependencies.resolvePostgres(approved.cleanup.raw, secureEnv);
    if (deletionSettings.ssl?.rejectUnauthorized !== true || cleanupSettings.ssl?.rejectUnauthorized !== true) return report;
    await inspectInfWorker(dependencies.database(deletionSettings), 'deletion', 'managed-staging', report.deletion);
    if (!Object.values(report.deletion).every(Boolean)) return report;
    await inspectInfWorker(dependencies.database(cleanupSettings), 'cleanup', 'managed-staging', report.cleanup);
    if (Object.values(report.cleanup).every(Boolean)) report.disposition = 'PROBE_CHECKS_PASS_REVIEW_REQUIRED';
  } catch { /* keep evidence redacted and blocked */ }
  return report;
}
