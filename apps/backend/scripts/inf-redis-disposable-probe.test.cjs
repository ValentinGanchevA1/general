'use strict';

const assert = require('node:assert/strict');
const { test, before } = require('node:test');
const net = require('node:net');
const { setTimeout: sleep } = require('node:timers/promises');
const { createDisposableInfRedisProbe } = require('./inf-redis-disposable-probe.cjs');

const env = process.env;
assert.equal(env.CI, 'true');
assert.equal(env.GITHUB_ACTIONS, 'true');
assert.equal(env.NODE_ENV, 'test');
assert.equal(env.NEXUS_DISPOSABLE_REDIS_TLS_REHEARSAL, '1');
const serverPort = Number(env.NEXUS_INF_REDIS_SERVER_PORT);
assert.ok(Number.isInteger(serverPort) && serverPort >= 1024 && serverPort <= 65535);
assert.match(env.NEXUS_INF_REDIS_FIXTURE_PASSWORD ?? '', /^[a-f0-9]{64}$/);
assert.ok(env.NEXUS_INF_REDIS_TRUSTED_CA && env.NEXUS_INF_REDIS_OTHER_CA);

function settings(port, override = {}) {
  return {
    host: '127.0.0.1', port, username: 'default',
    password: env.NEXUS_INF_REDIS_FIXTURE_PASSWORD,
    ca: env.NEXUS_INF_REDIS_TRUSTED_CA, ...override,
  };
}

async function until(predicate, timeout = 2000) {
  const end = Date.now() + timeout;
  do {
    if (predicate()) return;
    await sleep(20);
  } while (Date.now() < end);
  assert.fail('Disposable Redis transport did not reach expected state');
}

// This fixture forwards only to the independently pinned disposable Redis
// loopback port, or deliberately stalls the TLS handshake. It never uses a URL.
async function tunnel(forward = true) {
  const sockets = new Set();
  let accepted = 0;
  let received = 0;
  function track(socket) {
    sockets.add(socket);
    socket.on('error', () => socket.destroy());
    socket.once('close', () => sockets.delete(socket));
  }
  const server = net.createServer(downstream => {
    accepted += 1;
    track(downstream);
    if (!forward) {
      // Consume ClientHello bytes without sending a TLS response. A paused
      // socket with unread data can defer FIN/end/close even after the client
      // has destroyed its transport. Never destroy the peer here: the
      // deadline test must observe closure initiated by the driver.
      downstream.on('data', chunk => { received += chunk.length; });
      return;
    }
    const upstream = net.createConnection({ host: '127.0.0.1', port: serverPort });
    track(upstream);
    downstream.pipe(upstream);
    upstream.pipe(downstream);
    downstream.once('close', () => upstream.destroy());
    upstream.once('close', () => downstream.destroy());
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  return {
    port,
    accepted: () => accepted,
    received: () => received,
    drop: () => { for (const socket of sockets) socket.destroy(); },
    async assertClosed() { await until(() => sockets.size === 0); },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await until(() => sockets.size === 0);
    },
  };
}

async function withTunnel(forward, action) {
  const relay = await tunnel(forward);
  const oldPort = env.NEXUS_INF_REDIS_PROBE_PORT;
  env.NEXUS_INF_REDIS_PROBE_PORT = String(relay.port);
  try { await action(relay); }
  finally {
    if (oldPort === undefined) delete env.NEXUS_INF_REDIS_PROBE_PORT;
    else env.NEXUS_INF_REDIS_PROBE_PORT = oldPort;
    await relay.close();
  }
}

before(async () => {
  // Readiness must succeed through actual authenticated TLS. Each retry is a
  // new disposable fixture probe, not an automatic retry in the driver.
  env.NEXUS_INF_REDIS_PROBE_PORT = String(serverPort);
  const end = Date.now() + 12000;
  do {
    const probe = createDisposableInfRedisProbe(settings(serverPort));
    try {
      await probe.connect();
      assert.equal(probe.verifiedTls(), true);
      assert.equal(await probe.ping(), 'PONG');
      return;
    } catch { /* container may still be starting */ }
    finally { await probe.close(); }
    await sleep(100);
  } while (Date.now() < end);
  assert.fail('Disposable Redis TLS service readiness failed');
});

test('trusted Redis TLS PING and actual TCP closure, no reuse after close', { timeout: 10000 }, async () => {
  await withTunnel(true, async relay => {
    const probe = createDisposableInfRedisProbe(settings(relay.port));
    try {
      await probe.connect();
      assert.equal(probe.verifiedTls(), true);
      assert.equal(await probe.ping(), 'PONG');
      assert.equal(relay.accepted(), 1);
      await probe.close();
      await relay.assertClosed();
      assert.equal(probe.verifiedTls(), false);
      await assert.rejects(probe.ping(), /Disposable INF Redis probe unavailable/);
      await assert.rejects(probe.connect(), /Disposable INF Redis probe unavailable/);
      assert.equal(relay.accepted(), 1);
    } finally { await probe.close(); }
  });
});

for (const mode of ['certificate', 'hostname']) {
  test('Redis rejects wrong ' + mode + ' and closes TCP without PING', { timeout: 10000 }, async () => {
    await withTunnel(true, async relay => {
      const probe = createDisposableInfRedisProbe(settings(relay.port,
        mode === 'certificate' ? { ca: env.NEXUS_INF_REDIS_OTHER_CA } : { host: 'localhost' }));
      try {
        await assert.rejects(probe.connect(), /Disposable INF Redis probe unavailable/);
        assert.equal(probe.failureKind(), mode);
        assert.equal(probe.verifiedTls(), false);
        await assert.rejects(probe.ping(), /Disposable INF Redis probe unavailable/);
        await relay.assertClosed();
        assert.equal(relay.accepted(), 1);
      } finally { await probe.close(); }
    });
  });
}

test('stalled relay drains incoming bytes and observes peer-initiated TCP closure', { timeout: 10000 }, async () => {
  await withTunnel(false, async relay => {
    const peer = net.createConnection({ host: '127.0.0.1', port: relay.port });
    const data = Buffer.alloc(512, 42);
    try {
      await new Promise((resolve, reject) => {
        peer.once('error', reject);
        peer.once('connect', resolve);
      });
      peer.write(data);
      await until(() => relay.received() === data.length);
      peer.destroy();
      // No server-side destroy or relay cleanup before this assertion.
      await relay.assertClosed();
      assert.equal(relay.accepted(), 1);
    } finally { peer.destroy(); }
  });
});

test('Redis TLS negotiation deadline fails closed and leaves no TCP session', { timeout: 10000 }, async () => {
  await withTunnel(false, async relay => {
    const probe = createDisposableInfRedisProbe(settings(relay.port));
    try {
      const started = Date.now();
      await assert.rejects(probe.connect(), /Disposable INF Redis probe unavailable/);
      assert.ok(Date.now() - started < 6000, 'TLS deadline exceeded');
      assert.equal(probe.failureKind(), 'timeout');
      assert.ok(relay.received() > 0, 'expected actual TLS handshake bytes');
      assert.equal(probe.verifiedTls(), false);
      await assert.rejects(probe.ping(), /Disposable INF Redis probe unavailable/);
      await relay.assertClosed();
      assert.equal(relay.accepted(), 1);
    } finally { await probe.close(); }
  });
});

test('Redis transport loss does not reconnect or permit PING', { timeout: 10000 }, async () => {
  await withTunnel(true, async relay => {
    const probe = createDisposableInfRedisProbe(settings(relay.port));
    try {
      await probe.connect();
      assert.equal(await probe.ping(), 'PONG');
      relay.drop();
      await until(() => !probe.verifiedTls());
      await assert.rejects(probe.ping(), /Disposable INF Redis probe unavailable/);
      await probe.close();
      await relay.assertClosed();
      await sleep(250);
      assert.equal(relay.accepted(), 1);
    } finally { await probe.close(); }
  });
});

test('Redis refuses wrong target, port, identity, credential, trust and missing CI opt-in before TCP', { timeout: 10000 }, async () => {
  await withTunnel(true, async relay => {
    for (const override of [
      { host: 'example.invalid' }, { port: relay.port === 65535 ? 65534 : relay.port + 1 },
      { username: 'unexpected' }, { password: 'synthetic-wrong-password' },
      { ca: 'not a certificate' }, { ca: undefined },
    ]) {
      assert.throws(() => createDisposableInfRedisProbe(settings(relay.port, override)),
        /Disposable INF Redis probe unavailable/);
    }
    const original = env.NEXUS_DISPOSABLE_REDIS_TLS_REHEARSAL;
    try {
      delete env.NEXUS_DISPOSABLE_REDIS_TLS_REHEARSAL;
      assert.throws(() => createDisposableInfRedisProbe(settings(relay.port)),
        /Disposable INF Redis probe unavailable/);
    } finally { env.NEXUS_DISPOSABLE_REDIS_TLS_REHEARSAL = original; }
    assert.equal(relay.accepted(), 0);
  });
});
