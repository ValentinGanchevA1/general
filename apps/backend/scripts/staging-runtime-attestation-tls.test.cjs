'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { Client } = require('pg');
const { attestStagingWorkers } = require('../src/config/staging-runtime-attestation-workers.ts');
const { createDatabaseProbe, createRedisProbe } = require('./staging-runtime-attestation-drivers.cjs');
const { resolvePostgresConnection } = require('../src/config/postgres-ssl.ts');
const { attestStagingRuntime } = require('../src/config/staging-runtime-attestation.ts');

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.NEXUS_DISPOSABLE_TLS_REHEARSAL, '1');
const mode = process.env.NEXUS_TLS_TEST_MODE;
assert.ok(['trusted', 'untrusted', 'mismatch'].includes(mode));
const ca = readFileSync(process.env.NEXUS_TLS_TEST_CA, 'utf8');
function port(name) {
  const value = Number(process.env[name]);
  assert.ok(Number.isInteger(value) && value >= 1024 && value <= 65535);
  return value;
}
const pgPort = port('NEXUS_TLS_PG_PORT');
const redisPort = port('NEXUS_TLS_REDIS_PORT');

const env = {
  RENDER_SERVICE_ID: 'srv-dc3ccde8bjmc73f9jieg',
  DATABASE_URL: 'postgresql://nexus_staging_api_login:fixture_only@db.dvpgvchvackudnjyosag.supabase.co/postgres',
  REDIS_URL: 'rediss://default:fixture_only@fixture-only.upstash.io:6379/0',
  NEXUS_ATTEST_DB_HOST: 'db.dvpgvchvackudnjyosag.supabase.co',
  NEXUS_ATTEST_REDIS_HOST: 'fixture-only.upstash.io',
  NEXUS_ATTEST_PRODUCTION_REDIS_HOST: 'unused.invalid',
};

// Track both ends of a loopback TCP tunnel; no host is accepted from a URL.
// Undefined target deliberately stalls the TLS handshake.
async function tunnel(target) {
  const sockets = new Set();
  let accepted = 0;
  function track(socket) {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.once('close', () => sockets.delete(socket));
  }
  const server = net.createServer(socket => {
    accepted += 1;
    track(socket);
    if (target === undefined) {
      // Consume handshake bytes without responding. A paused readable socket
      // can hide the peer's FIN until the unread data is drained.
      socket.resume();
      return;
    }
    const upstream = net.createConnection({ host: '127.0.0.1', port: target });
    track(upstream);
    socket.on('close', () => upstream.destroy());
    upstream.on('close', () => socket.destroy());
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    assertUnused() { assert.equal(accepted, 0, 'unexpected TCP connection'); },
    async assertClosed() {
      assert.ok(accepted > 0, 'expected a real TCP connection');
      const until = Date.now() + 3000;
      while (sockets.size && Date.now() < until) await delay(20);
      assert.equal(sockets.size, 0, 'driver left a live TCP connection');
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

function database(p) {
  const settings = resolvePostgresConnection(
    'postgresql://nexus_staging_api_login:tls_fixture_db_password@localhost:' + p + '/postgres?sslmode=verify-full',
    { NODE_ENV: 'production', DATABASE_SSL_CA_PEM: ca },
  );
  return createDatabaseProbe(settings);
}
function redis(p) {
  return createRedisProbe({ host: 'localhost', port: p, username: 'default', password: 'tls_fixture_redis_password' });
}

async function pair(t, pgTarget, redisTarget) {
  const pg = await tunnel(pgTarget);
  t.after(() => pg.close());
  const cache = await tunnel(redisTarget);
  t.after(() => cache.close());
  return { pg, cache };
}

function sanitized(report) {
  assert.doesNotMatch(JSON.stringify(report), /tls_fixture_\w+_password|fixture_only|localhost|supabase\.co|upstash\.io|BEGIN CERTIFICATE/i);
}

// The injected factories redirect only within this test. Production CLI and its
// allowlist are unmodified; no environment variable can redirect that CLI.
async function attest(pg, cache) {
  return attestStagingRuntime(env, {
    resolvePostgres: resolvePostgresConnection,
    database: () => database(pg.port),
    redis: () => redis(cache.port),
  });
}

if (mode === 'trusted') {
  test('real PostgreSQL and ioredis: TLS, catalog ACL, rollback, PING and TCP cleanup', async t => {
    const { pg, cache } = await pair(t, pgPort, redisPort);
    const report = await attest(pg, cache);
    assert.equal(report.disposition, 'PROBE_CHECKS_PASS_REVIEW_REQUIRED', JSON.stringify(report));
    assert.equal(report.database.serverTls, true);
    assert.equal(report.database.rollbackCompleted, true);
    assert.equal(report.redis.pingPassed, true);
    sanitized(report);
    await pg.assertClosed();
    await cache.assertClosed();
  });

  test('real PostgreSQL TLS negotiation timeout fails closed and closes TCP', async t => {
    const { pg, cache } = await pair(t, undefined, redisPort);
    const started = Date.now();
    const report = await attest(pg, cache);
    assert.equal(report.disposition, 'BLOCKED_PENDING_ATTESTATION');
    assert.equal(report.database.clientTlsVerified, false);
    assert.equal(report.redis.pingPassed, false);
    assert.ok(Date.now() - started < 15000, 'probe exceeded timeout budget');
    sanitized(report);
    await pg.assertClosed();
  });

  test('real ioredis TLS negotiation timeout fails closed and closes TCP', async t => {
    const { pg, cache } = await pair(t, pgPort, undefined);
    const started = Date.now();
    const report = await attest(pg, cache);
    assert.equal(report.database.rollbackCompleted, true, JSON.stringify(report));
    assert.equal(report.disposition, 'BLOCKED_PENDING_ATTESTATION');
    assert.equal(report.redis.tlsVerified, false);
    assert.equal(report.redis.pingPassed, false);
    assert.ok(Date.now() - started < 15000, 'probe exceeded timeout budget');
    sanitized(report);
    await pg.assertClosed();
    await cache.assertClosed();
  });
} else {
  test('real PostgreSQL rejects ' + mode + ' certificate, sanitizes report and closes TCP', async t => {
    const { pg, cache } = await pair(t, pgPort, redisPort);
    const report = await attest(pg, cache);
    assert.equal(report.disposition, 'BLOCKED_PENDING_ATTESTATION');
    assert.equal(report.database.clientTlsVerified, false);
    assert.equal(report.database.readOnly, false);
    assert.equal(report.redis.pingPassed, false);
    sanitized(report);
    await pg.assertClosed();
  });

  test('real ioredis rejects ' + mode + ' certificate and closes TCP', async t => {
    const cache = await tunnel(redisPort);
    t.after(() => cache.close());
    const client = redis(cache.port);
    try {
      // ioredis can reject connect() with a generic close error while emitting
      // the TLS error separately. The independent certificate checks and
      // trusted control distinguish this failure from an unavailable service.
      await assert.rejects(client.connect());
      assert.equal(client.verifiedTls(), false);
    } finally {
      client.disconnect();
    }
    await cache.assertClosed();
  });

  test('real PostgreSQL reports certificate-specific rejection', async t => {
    const pg = await tunnel(pgPort);
    t.after(() => pg.close());
    const client = database(pg.port);
    try {
      await assert.rejects(client.connect(), error =>
        mode === 'mismatch'
          ? error.code === 'ERR_TLS_CERT_ALTNAME_INVALID'
          : ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY'].includes(error.code));
      assert.equal(client.verifiedTls(), false);
    } finally {
      await client.end();
    }
    await pg.assertClosed();
  });
}


// Worker probe integration: only the injected test factory redirects to loopback.
// The guarded CLI still rejects CI, and its allowlist is not changed.
const deletionRole = 'nexus_staging_deletion_worker';
const cleanupRole = 'nexus_staging_cleanup_worker';
const workerEnv = {
  ...env,
  DATABASE_URL: env.DATABASE_URL.replace('fixture_only', 'tls_fixture_db_password'),
  ACCOUNT_DELETION_REQUIRE_WORKER: 'true',
  ACCOUNT_CLEANUP_ENABLED: 'true',
  ACCOUNT_DELETION_DATABASE_URL: 'postgresql://nexus_staging_deletion_worker:tls_fixture_deletion_password@db.dvpgvchvackudnjyosag.supabase.co/postgres',
  ACCOUNT_CLEANUP_DATABASE_URL: 'postgresql://nexus_staging_cleanup_worker:tls_fixture_cleanup_password@db.dvpgvchvackudnjyosag.supabase.co/postgres',
};

function localWorkerSettings(role, password, p) {
  return resolvePostgresConnection(
    'postgresql://' + role + ':' + password + '@localhost:' + p + '/postgres?sslmode=verify-full',
    { NODE_ENV: 'production', DATABASE_SSL_CA_PEM: ca },
  );
}

async function workerPair(t, firstTarget = pgPort, secondTarget = pgPort, wrongIdentity = false) {
  const deletion = await tunnel(firstTarget);
  t.after(() => deletion.close());
  const cleanup = await tunnel(secondTarget);
  t.after(() => cleanup.close());
  const queries = { deletion: [], cleanup: [] };
  const report = await attestStagingWorkers(workerEnv, {
    resolvePostgres: resolvePostgresConnection,
    database(settings) {
      const url = new URL(settings.url);
      assert.equal(url.hostname, env.NEXUS_ATTEST_DB_HOST);
      assert.equal(settings.ssl.rejectUnauthorized, true);
      const role = decodeURIComponent(url.username);
      assert.ok([deletionRole, cleanupRole].includes(role));
      const first = role === deletionRole;
      const sessionRole = first && wrongIdentity ? 'nexus_staging_api_login' : role;
      const password = first && wrongIdentity ? 'tls_fixture_db_password' : decodeURIComponent(url.password);
      const client = createDatabaseProbe(localWorkerSettings(sessionRole, password, first ? deletion.port : cleanup.port));
      const calls = first ? queries.deletion : queries.cleanup;
      return { ...client, query(sql) { calls.push(sql); return client.query(sql); } };
    },
  });
  sanitized(report);
  return { report, deletion, cleanup, queries };
}

function assertReadOnlyQueries(calls) {
  assert.equal(calls.length, 3);
  assert.equal(calls[0], 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.match(calls[1], /^SELECT current_database\(\)/);
  assert.match(calls[1], /pg_stat_ssl/);
  assert.equal(calls[2], 'ROLLBACK');
}

// Fixed synthetic admin identity, verified TLS, loopback only, and fixture
// sentinel before any mutation. The shell created this disposable container.
// No provider configuration is read, and mutations are reverted in finally.
async function withFixtureMutation(change, undo, action) {
  const settings = localWorkerSettings('tls_fixture_admin', 'tls_fixture_admin_password', pgPort);
  const admin = new Client({
    connectionString: settings.url, ssl: settings.ssl,
    connectionTimeoutMillis: 5000, query_timeout: 5000, statement_timeout: 5000,
  });
  let changed = false;
  try {
    await admin.connect();
    const marker = await admin.query("SELECT marker FROM public.worker_probe_fixture WHERE session_user='tls_fixture_admin' AND current_database()='postgres'");
    assert.deepEqual(marker.rows, [{ marker: 'nexus-disposable-worker-probe-v1' }]);
    await admin.query(change);
    changed = true;
    await action();
  } finally {
    try { if (changed) await admin.query(undo); }
    finally { await admin.end(); }
  }
}

async function assertWorkerSuccess(t) {
  const f = await workerPair(t);
  assert.equal(f.report.disposition, 'PROBE_CHECKS_PASS_REVIEW_REQUIRED', JSON.stringify(f.report));
  for (const result of [f.report.deletion, f.report.cleanup]) {
    assert.deepEqual(result, { clientTlsVerified: true, metadataVerified: true, rollbackCompleted: true, connectionClosed: true });
  }
  assertReadOnlyQueries(f.queries.deletion);
  assertReadOnlyQueries(f.queries.cleanup);
  await f.deletion.assertClosed();
  await f.cleanup.assertClosed();
}

async function assertAclDenied(t, worker) {
  const f = await workerPair(t);
  assert.equal(f.report.disposition, 'BLOCKED_PENDING_ATTESTATION', JSON.stringify(f.report));
  const result = f.report[worker];
  assert.deepEqual(result, { clientTlsVerified: true, metadataVerified: false, rollbackCompleted: true, connectionClosed: true });
  assertReadOnlyQueries(f.queries.deletion);
  await f.deletion.assertClosed();
  if (worker === 'deletion') {
    assert.equal(f.queries.cleanup.length, 0);
    f.cleanup.assertUnused();
  } else {
    assert.equal(f.report.deletion.metadataVerified, true);
    assertReadOnlyQueries(f.queries.cleanup);
    await f.cleanup.assertClosed();
  }
}

if (mode === 'trusted') {
  test('worker probe: real restricted roles, catalog ACL, verified TLS, rollback and TCP closure', assertWorkerSuccess);
  const mutations = [
    ['table SELECT', 'GRANT SELECT ON public.worker_probe_fixture TO nexus_staging_deletion_worker', 'REVOKE SELECT ON public.worker_probe_fixture FROM nexus_staging_deletion_worker', 'deletion'],
    ['column SELECT', 'GRANT SELECT(marker) ON public.worker_probe_fixture TO nexus_staging_deletion_worker', 'REVOKE SELECT(marker) ON public.worker_probe_fixture FROM nexus_staging_deletion_worker', 'deletion'],
    ['sequence USAGE', 'GRANT USAGE ON SEQUENCE public.worker_probe_sequence TO nexus_staging_deletion_worker', 'REVOKE USAGE ON SEQUENCE public.worker_probe_sequence FROM nexus_staging_deletion_worker', 'deletion'],
    ['schema CREATE', 'GRANT CREATE ON SCHEMA public TO nexus_staging_deletion_worker', 'REVOKE CREATE ON SCHEMA public FROM nexus_staging_deletion_worker', 'deletion'],
    ['outgoing role membership', 'GRANT tls_fixture_membership TO nexus_staging_deletion_worker', 'REVOKE tls_fixture_membership FROM nexus_staging_deletion_worker', 'deletion'],
    ['incoming role membership', 'GRANT nexus_staging_deletion_worker TO tls_fixture_membership', 'REVOKE nexus_staging_deletion_worker FROM tls_fixture_membership', 'deletion'],
    ['BYPASSRLS', 'ALTER ROLE nexus_staging_deletion_worker BYPASSRLS', 'ALTER ROLE nexus_staging_deletion_worker NOBYPASSRLS', 'deletion'],
    ['unrelated PUBLIC routine grant', 'GRANT EXECUTE ON FUNCTION public.worker_probe_unrelated() TO PUBLIC', 'REVOKE EXECUTE ON FUNCTION public.worker_probe_unrelated() FROM PUBLIC', 'deletion'],
    ['missing deletion EXECUTE', 'REVOKE EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM nexus_staging_deletion_worker', 'GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker', 'deletion'],
    ['missing routine', 'ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) RENAME TO worker_probe_missing', 'ALTER FUNCTION public.worker_probe_missing(uuid,text,integer) RENAME TO delete_account_atomic', 'deletion'],
    ['unsafe deletion search_path', 'ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) SET search_path=public,pg_temp', 'ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) SET search_path=pg_catalog,public,extensions,pg_temp', 'deletion'],
    ['unsafe cleanup search_path', 'ALTER FUNCTION public.reap_account_cleanup() SET search_path=public,pg_temp', 'ALTER FUNCTION public.reap_account_cleanup() SET search_path=pg_catalog,pg_temp', 'cleanup'],
    ['deletion owner LOGIN', 'ALTER ROLE nexus_account_deletion_owner LOGIN', 'ALTER ROLE nexus_account_deletion_owner NOLOGIN', 'deletion'],
    ['unexpected deletion owner', 'ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) OWNER TO tls_fixture_admin', 'ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) OWNER TO nexus_account_deletion_owner', 'deletion'],
    ['deletion owner schema CREATE', 'GRANT CREATE ON SCHEMA public TO nexus_account_deletion_owner', 'REVOKE CREATE ON SCHEMA public FROM nexus_account_deletion_owner', 'deletion'],
    ['non-definer routine', 'ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) SECURITY INVOKER', 'ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) SECURITY DEFINER', 'deletion'],
    ['cleanup cross-capability EXECUTE', 'GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_cleanup_worker', 'REVOKE EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM nexus_staging_cleanup_worker', 'cleanup'],
    ['missing cleanup EXECUTE', 'REVOKE EXECUTE ON FUNCTION public.reap_account_cleanup() FROM nexus_staging_cleanup_worker', 'GRANT EXECUTE ON FUNCTION public.reap_account_cleanup() TO nexus_staging_cleanup_worker', 'cleanup'],
  ];
  for (const [label, change, undo, worker] of mutations) {
    test('worker probe blocks real ACL drift: ' + label, async t => {
      await withFixtureMutation(change, undo, () => assertAclDenied(t, worker));
    });
  }
  test('worker probe blocks unexpected authenticated identity', async t => {
    const f = await workerPair(t, pgPort, pgPort, true);
    assert.equal(f.report.disposition, 'BLOCKED_PENDING_ATTESTATION');
    assert.equal(f.report.deletion.clientTlsVerified, true);
    assert.equal(f.report.deletion.metadataVerified, false);
    assert.equal(f.report.deletion.rollbackCompleted, true);
    assertReadOnlyQueries(f.queries.deletion);
    await f.deletion.assertClosed();
    f.cleanup.assertUnused();
  });
  test('worker probe blocks a stalled cleanup TLS handshake after verified deletion', async t => {
    // A dedicated stalled tunnel is supplied as the cleanup upstream.
    const stalled = await tunnel(undefined);
    t.after(() => stalled.close());
    const f = await workerPair(t, pgPort, stalled.port);
    assert.equal(f.report.disposition, 'BLOCKED_PENDING_ATTESTATION');
    assert.equal(f.report.deletion.metadataVerified, true);
    assert.equal(f.report.cleanup.clientTlsVerified, false);
    assert.equal(f.queries.cleanup.length, 0);
    await f.deletion.assertClosed();
    await f.cleanup.assertClosed();
    await stalled.assertClosed();
  });
  test('worker probe: positive control after all reverted ACL mutations', assertWorkerSuccess);
} else {
  test('worker probe rejects real ' + mode + ' PostgreSQL certificate before catalog access', async t => {
    const f = await workerPair(t);
    assert.equal(f.report.disposition, 'BLOCKED_PENDING_ATTESTATION');
    assert.equal(f.report.deletion.clientTlsVerified, false);
    assert.equal(f.report.deletion.metadataVerified, false);
    assert.equal(f.queries.deletion.length, 0);
    await f.deletion.assertClosed();
    f.cleanup.assertUnused();
  });
}
