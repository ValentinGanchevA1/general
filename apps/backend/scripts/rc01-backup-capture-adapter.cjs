'use strict';

// Source candidate only. No CLI, implicit environment credentials or restore.
// Tests inject an in-memory session/dump provider; real dependencies are not
// constructed or called by tests. Managed use requires separate authorization.
const { spawn, execFileSync } = require('node:child_process');
const { mkdtemp, writeFile, rm, lstat, realpath } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, isAbsolute, resolve } = require('node:path');
const { Readable } = require('node:stream');
const { compareNames, validateManifest, reviewSnapshot, sealReviewedArchiveStream } = require('./rc01-backup-harness.cjs');
const catalog = require('./inf-09b-managed-baseline.json');

const PROJECT = 'dvpgvchvackudnjyosag';
const HOST = 'db.' + PROJECT + '.supabase.co';
const ROLE = 'nexus_staging_migrator';
const PG_DUMP = '/usr/bin/pg_dump';
const BEGIN = 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY';
const FRAME_MAGIC = Buffer.from('NEXUS-RC01-PGDUMP-BUNDLE-V1\n', 'ascii');
const DUMP_MAGIC = Buffer.from('PGDMP', 'ascii');
const TABLES = catalog.relations.filter((r) => r.kind === 'r').map((r) => r.relation).sort(compareNames);
const SNAPSHOT_RE = /^[a-fA-F0-9]+-[a-fA-F0-9]+-\d+$/;
const SAFE_NAME = /^[a-z][a-z0-9_]*$/;
const MAX_CHUNK = 1024 * 1024;
const DUMP_TIMEOUT = 180000;
const BAD_SECRET = /[\r\n\0]/;

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function validateTarget(target) {
  check(target?.projectRef === PROJECT && target.host === HOST && target.port === 5432 &&
    target.database === 'postgres' && target.user === ROLE, 'Rejected staging target');
  check(typeof target.password === 'string' && target.password.length > 0 &&
    !BAD_SECRET.test(target.password) && typeof target.caPem === 'string' &&
    target.caPem.includes('-----BEGIN CERTIFICATE-----') &&
    target.caPem.includes('-----END CERTIFICATE-----'), 'Invalid private connection inputs');
  return Object.freeze({ projectRef: PROJECT, host: HOST, port: 5432, database: 'postgres',
    user: ROLE, password: target.password, caPem: target.caPem });
}

async function validateOutput(directory, key) {
  check(Buffer.isBuffer(key) && key.length === 32, 'Invalid encryption key');
  check(typeof directory === 'string' && isAbsolute(directory) && resolve(directory) === directory,
    'Invalid output directory');
  const info = await lstat(directory);
  check(info.isDirectory() && !info.isSymbolicLink() && await realpath(directory) === directory &&
    (info.mode & 0o077) === 0 && (typeof process.getuid !== 'function' || info.uid === process.getuid()),
    'Output directory must be private and owned');
  try {
    await lstat(join(directory, 'application-public.nexus-aesgcm'));
    throw new Error('Output archive already exists');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

const IDENTITY_SQL = `SELECT current_database() AS database, session_user::text AS login_role,
  current_user::text AS effective_role,
  current_setting('server_version_num')::int AS server_version,
  current_setting('transaction_read_only') = 'on' AS read_only,
  current_setting('default_transaction_read_only') = 'on' AS default_read_only,
  current_setting('transaction_isolation') = 'repeatable read' AS repeatable_read,
  current_setting('row_security') = 'off' AS row_security_off,
  (NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
    AND r.rolcanlogin AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)) AS restricted,
  ssl.ssl AS tls, ssl.version AS tls_version
FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_stat_ssl ssl ON ssl.pid=pg_backend_pid()
WHERE r.rolname=current_user`;

const RELATIONS_SQL = `SELECT c.relname AS relation, c.relkind AS kind, c.relowner::regrole::text AS owner,
  COALESCE((SELECT array_agg(a.attname::text ORDER BY a.attname::text)
    FROM pg_catalog.pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
      AND c.relkind <> 'S'), ARRAY[]::text[]) AS columns
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p','v','S','m','f')
AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid='pg_class'::regclass
  AND d.objid=c.oid AND d.deptype='e')
ORDER BY c.relname`;

const LEDGER_SQL = 'SELECT filename FROM public.schema_migrations ORDER BY filename';
check(TABLES.length === 60 && TABLES.every((name) => SAFE_NAME.test(name)), 'Invalid catalog fixture');
const COUNTS_SQL = TABLES.map((name) =>
  `SELECT '${name}' AS relation, count(*)::text AS count FROM public."${name}"`).join(' UNION ALL ');
const MANAGED_COUNTS_SQL = `SELECT (SELECT count(*)::text FROM auth.users) AS auth_users,
  (SELECT count(*)::text FROM storage.buckets) AS storage_buckets,
  (SELECT count(*)::text FROM storage.objects) AS storage_objects`;
const EXPORT_SQL = 'SELECT pg_catalog.pg_export_snapshot() AS snapshot';

function parseCount(value) {
  check(typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value) &&
    Number.isSafeInteger(Number(value)), 'Invalid count metadata');
  return Number(value);
}

function validateCatalog(rows) {
  check(Array.isArray(rows) && rows.length === catalog.relations.length, 'Catalog scope mismatch');
  const actual = new Map(rows.map((r) => [r.relation, r]));
  check(actual.size === rows.length, 'Duplicate catalog object');
  for (const expected of catalog.relations) {
    const row = actual.get(expected.relation);
    check(row?.kind === expected.kind && row.owner === ROLE && Array.isArray(row.columns) &&
      row.columns.every((column) => typeof column === 'string') &&
      JSON.stringify([...row.columns].sort(compareNames)) === JSON.stringify([...expected.columns].sort(compareNames)),
    'Catalog object identity mismatch');
  }
  return rows.map((r) => r.relation);
}

async function inspect(client, manifest) {
  const identity = (await client.query(IDENTITY_SQL)).rows;
  check(identity.length === 1, 'Database identity unavailable');
  const i = identity[0];
  check(i.database === 'postgres' && i.login_role === ROLE && i.effective_role === ROLE &&
    i.restricted === true && Number.isInteger(i.server_version) &&
    Math.floor(i.server_version / 10000) === 17 && i.read_only === true && i.default_read_only === true &&
    i.repeatable_read === true && i.row_security_off === true &&
    i.tls === true && ['TLSv1.2', 'TLSv1.3'].includes(i.tls_version), 'Read-only TLS identity mismatch');
  const relations = validateCatalog((await client.query(RELATIONS_SQL)).rows);
  const ledger = (await client.query(LEDGER_SQL)).rows.map((r) => r.filename);
  const counts = (await client.query(COUNTS_SQL)).rows;
  check(counts.length === TABLES.length && new Set(counts.map((r) => r.relation)).size === TABLES.length &&
    counts.every((r) => TABLES.includes(r.relation)), 'Application inventory mismatch');
  const managed = (await client.query(MANAGED_COUNTS_SQL)).rows;
  check(managed.length === 1, 'Managed inventory unavailable');
  // Empty-only check comes before snapshot export or starting pg_dump.
  const plan = reviewSnapshot(manifest, {
    projectRef: PROJECT, database: i.database, loginRole: i.login_role, effectiveRole: i.effective_role,
    restrictedRole: i.restricted, postgresMajor: 17, readOnly: true,
    // Real dependency pins host and verifies certificate; mocks only exercise control flow.
    tlsCertificateVerified: true, sameSnapshot: true, ledger, relations,
    applicationTableCounts: Object.fromEntries(counts.map((r) => [r.relation, parseCount(r.count)])),
    authUsers: parseCount(managed[0].auth_users), storageBuckets: parseCount(managed[0].storage_buckets),
    storageObjects: parseCount(managed[0].storage_objects),
  });
  const exported = (await client.query(EXPORT_SQL)).rows;
  check(exported.length === 1 && typeof exported[0].snapshot === 'string' &&
    SNAPSHOT_RE.test(exported[0].snapshot), 'Snapshot export metadata invalid');
  return { plan, snapshot: exported[0].snapshot };
}

// Two positive scopes: no app rows, extension data or other sequences are
// selected. No wildcard data inclusion and no plaintext temporary dump.
function buildDumpArgs(snapshot, section) {
  check(typeof snapshot === 'string' && SNAPSHOT_RE.test(snapshot), 'Invalid snapshot identifier');
  check(section === 'schema' || section === 'ledger', 'Invalid dump section');
  const common = ['--no-password', '--format=custom', '--strict-names', '--no-large-objects',
    '--lock-wait-timeout=5s', '--snapshot=' + snapshot];
  return section === 'schema' ? [...common, '--schema-only', '--schema=public'] :
    [...common, '--data-only', '--table=public.schema_migrations'];
}

function encodeChunk(chunk) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(chunk.length);
  return [length, chunk];
}

async function* frameSection(source) {
  // Length-prefixed chunks, zero terminator, PGDMP magic checked across splits.
  // Empty/truncated magic is rejected; pg_dump success is checked separately.
  let prefix = Buffer.alloc(0);
  let checked = false;
  for await (const raw of source) {
    check(Buffer.isBuffer(raw) || raw instanceof Uint8Array, 'Invalid dump stream');
    let chunk = Buffer.from(raw);
    if (!checked) {
      const need = DUMP_MAGIC.length - prefix.length;
      prefix = Buffer.concat([prefix, chunk.subarray(0, need)]);
      chunk = chunk.subarray(need);
      if (prefix.length < DUMP_MAGIC.length) continue;
      check(prefix.equals(DUMP_MAGIC), 'Invalid custom archive header');
      checked = true;
      yield* encodeChunk(prefix);
    }
    for (let offset = 0; offset < chunk.length; offset += MAX_CHUNK) {
      yield* encodeChunk(chunk.subarray(offset, offset + MAX_CHUNK));
    }
  }
  check(checked, 'Empty or incomplete custom archive');
  yield Buffer.alloc(4);
}

// Dependencies are explicit: open(target) -> {client, dump(args), close()}.
// No CLI or automatic connection. The real adapter is constructed only by a
// future separately authorized operator; the offline tests use fake sessions.
async function captureCandidate({ manifest, target, directory, key }, dependencies) {
  validateManifest(manifest);
  const config = validateTarget(target);
  await validateOutput(directory, key);
  check(typeof dependencies?.open === 'function', 'Explicit capture dependencies required');
  let session;
  let begun = false;
  let closed = false;
  async function finish() {
    if (!session || closed) return;
    closed = true;
    try {
      if (begun) await session.client.query('ROLLBACK');
    } finally { await session.close(); }
  }
  let result;
  let failure;
  try {
    session = await dependencies.open(config);
    await session.client.query(BEGIN);
    begun = true;
    const { plan, snapshot } = await inspect(session.client, manifest);
    const source = Readable.from((async function* () {
      yield FRAME_MAGIC;
      for (const section of ['schema', 'ledger']) {
        yield* frameSection(session.dump(buildDumpArgs(snapshot, section)));
      }
      // The final EOF is not exposed until both children succeeded and the
      // source transaction and credentials/session have been closed.
      await finish();
    })());
    result = await sealReviewedArchiveStream(plan, source, directory, key);
  } catch {
    // Prevent pg errors, command details, password or endpoint from escaping.
    failure = new Error('Staging capture stopped (details redacted)');
  }
  // Always attempt cleanup; preserve the prior cleanup-failure precedence
  // without throwing from finally. finish() is idempotent and closes once.
  try { await finish(); } catch { throw new Error('Staging capture cleanup failed (details redacted)'); }
  if (failure) throw failure;
  return result;
}

function assertDumpArgs(args) {
  check(Array.isArray(args), 'Invalid dump arguments');
  const snapshot = args.find((arg) => typeof arg === 'string' && arg.startsWith('--snapshot='))?.slice(11);
  check(typeof snapshot === 'string' && SNAPSHOT_RE.test(snapshot), 'Invalid dump snapshot');
  check(['schema', 'ledger'].some((section) =>
    JSON.stringify(args) === JSON.stringify(buildDumpArgs(snapshot, section))), 'Unreviewed dump arguments');
}

function escapePgpass(value) {
  check(typeof value === 'string' && !BAD_SECRET.test(value), 'Invalid credential field');
  return value.replace(/[\\:]/g, String.raw`\$&`);
}

function consumeDumpChild(child) {
  let settled = false;
  let errorSeen = false;
  const outcome = new Promise((resolveOutcome) => {
    // Node emits close after spawn failure/error or process exit, once stdio
    // is closed. An error is never accepted as process completion by itself.
    child.on('error', () => { errorSeen = true; });
    child.once('close', (code, signal) => {
      settled = true;
      resolveOutcome(!errorSeen && code === 0 && signal === null);
    });
  });
  return (async function* () {
    try {
      for await (const chunk of child.stdout) yield chunk;
      check(await outcome, 'pg_dump failed or timed out');
    } finally {
      if (!settled) child.kill('SIGKILL');
      await outcome;
    }
  })();
}

function dumpProcess(args, env) {
  const child = spawn(PG_DUMP, args, {
    env, stdio: ['ignore', 'pipe', 'ignore'], shell: false,
    timeout: DUMP_TIMEOUT, killSignal: 'SIGKILL',
  });
  return consumeDumpChild(child);
}

// Real dependency source: not called by tests or by a CLI. No ambient env,
// shell, raw URL, token in argv, password in process environment, or stderr.
function createPgDependencies() {
  return {
    async open(input) {
      const target = validateTarget(input);
      const cleanEnv = { PATH: '/usr/bin:/bin', LANG: 'C' };
      let authDir;
      let client;
      try {
        const version = execFileSync(PG_DUMP, ['--version'], {
          env: cleanEnv, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 5000,
        });
        const match = /^pg_dump \(PostgreSQL\) 17\.(\d+)\b/.exec(version);
        check(match && Number(match[1]) >= 12, 'Reviewed PG17 patch level required');
        authDir = await mkdtemp(join(tmpdir(), 'nexus-rc01-capture-'));
        const passfile = join(authDir, 'pgpass');
        const cafile = join(authDir, 'ca.pem');
        await writeFile(passfile, [HOST, '5432', 'postgres', ROLE, target.password].map(escapePgpass).join(':') + '\n',
          { mode: 0o600, flag: 'wx' });
        await writeFile(cafile, target.caPem, { mode: 0o600, flag: 'wx' });
        const options = '-c default_transaction_read_only=on -c row_security=off -c statement_timeout=30000 -c lock_timeout=5000';
        const { Client } = require('pg');
        client = new Client({ host: HOST, port: 5432, database: 'postgres', user: ROLE,
          password: target.password, ssl: { ca: target.caPem, rejectUnauthorized: true, servername: HOST },
          connectionTimeoutMillis: 8000, query_timeout: 35000, options });
        await client.connect();
        // Direct endpoint and TLS options are fixed; no connection URL or
        // caller-controlled libpq setting is passed to the subprocess.
        const env = { ...cleanEnv, HOME: authDir, PGHOST: HOST, PGPORT: '5432', PGDATABASE: 'postgres',
          PGUSER: ROLE, PGPASSFILE: passfile, PGSSLMODE: 'verify-full', PGSSLROOTCERT: cafile,
          PGCONNECT_TIMEOUT: '8', PGOPTIONS: options };
        return {
          client,
          dump: (args) => { assertDumpArgs(args); return dumpProcess(args, env); },
          async close() {
            try { await client.end(); } finally { await rm(authDir, { recursive: true, force: true }); }
          },
        };
      } catch {
        try { if (client) await client.end(); }
        finally { if (authDir) await rm(authDir, { recursive: true, force: true }); }
        throw new Error('Staging connection preparation failed (details redacted)');
      }
    },
  };
}

if (require.main === module) {
  process.stderr.write('RC01 capture adapter source only; no authorized CLI execution.\n');
  process.exitCode = 2;
}

module.exports = { captureCandidate, buildDumpArgs, createPgDependencies, consumeDumpChild, escapePgpass };
