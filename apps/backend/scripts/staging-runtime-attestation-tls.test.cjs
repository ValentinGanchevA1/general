'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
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
  assert.doesNotMatch(JSON.stringify(report), /fixture_db_password|fixture_redis_password|fixture_only|localhost|supabase\.co|upstash\.io|BEGIN CERTIFICATE/i);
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
