import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { cleanupChrome, createTab, delay, evaluate, launchChrome, waitFor } from '../../../web/e2e/chrome-cdp.mjs';

// Real browser, real hook, real Axios refresh and Socket.IO clients.
// All credentials and API responses below are synthetic; every endpoint is loopback-only.
const backendRequire = createRequire(new URL('../../backend/package.json', import.meta.url));
const { Server } = backendRequire('socket.io');
const allowed = new Set();
const accepted = [];
const rejected = [];
const refreshes = [];
const pending = [];
let fixtureJs;
let runtime;

const server = createServer((request, response) => {
  void handleRequest(request, response).catch(() => {
    response.writeHead(500).end();
  });
});
const io = new Server(server, { serveClient: false, transports: ['websocket'] });
const admin = io.of('/admin');
admin.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (typeof token !== 'string' || !allowed.has(token)) {
    rejected.push(token);
    next(new Error('Unauthorized'));
    return;
  }
  socket.data.fixtureToken = token;
  next();
});
admin.on('connection', socket => accepted.push(socket.data.fixtureToken));

try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./verification-socket.fixture.tsx', import.meta.url))],
    tsconfig: fileURLToPath(new URL('../tsconfig.json', import.meta.url)),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome120'],
    write: false,
    define: {
      'import.meta.env.VITE_API_URL': JSON.stringify(base + '/api/v1'),
      'import.meta.env.VITE_WS_URL': JSON.stringify(base + '/admin'),
      'import.meta.env.DEV': 'false',
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
  });
  fixtureJs = result.outputFiles[0].text;
  runtime = await launchChrome('nexus-admin-refresh-e2e-');
  const tab = await createTab(runtime.cdp, base, "typeof window.nexusAdminE2E === 'object'");
  const otherTab = await createTab(runtime.cdp, base, "typeof window.nexusAdminE2E === 'object'");
  const call = (expression, session = tab) => evaluate(runtime.cdp, session, 'window.nexusAdminE2E.' + expression);
  const snapshot = () => call('snapshot()');
  const expectState = (predicate, label) => waitFor(async () => {
    const state = await snapshot();
    return predicate(state) ? state : null;
  }, 8_000, label);
  const expectConnected = token => expectState(
    state => state.connected && state.access === token && activeTokens().includes(token), 'connected ' + token);
  const begin = async (token, refresh, admitted = true) => {
    await call('unmount()');
    await waitFor(() => admin.sockets.size === 0, 5_000, 'prior socket cleanup');
    assert.equal(pending.length, 0);
    allowed.clear();
    if (admitted) allowed.add(token);
    await call('start(' + [token, refresh, 'fixture-user'].map(JSON.stringify).join(',') + ')');
    if (admitted) await expectConnected(token);
  };
  const disconnect = token => {
    const socket = [...admin.sockets.values()].find(s => s.data.fixtureToken === token);
    assert.ok(socket, 'missing admitted fixture socket');
    allowed.delete(token);
    socket.disconnect(true);
  };
  const observeRequest = async (token, before) => {
    await waitFor(() => pending.length === 1, 8_000, 'refresh request');
    assert.equal(refreshes.length, before + 1);
    assert.equal(pending[0].token, token);
    // Join the actual in-flight API promise. This prevents a false PASS based on a sleep.
    await call('observeRefresh()');
  };
  const finish = async (status, accessToken, refreshToken, admit = false) => {
    if (admit) allowed.add(accessToken);
    const request = pending.shift();
    assert.ok(request);
    sendJson(request.response, status, status === 200
      ? { accessToken, refreshToken, expiresAt: '2099-01-01T00:00:00.000Z' }
      : { message: 'Unauthorized' });
    return expectState(state => state.refreshSettled, 'refresh promise settlement');
  };
  const noRetry = async (before, token) => {
    // The client must not immediately re-enter refresh or admit a revoked credential.
    await delay(350);
    assert.equal(refreshes.length, before + 1);
    assert.equal(pending.length, 0);
    assert.ok(!activeTokens().includes(token));
  };

  // 1. Server revocation -> refresh -> renewed connection -> live event invalidates cache.
  await begin('a0', 'r0');
  await call('markFresh()');
  assert.equal((await snapshot()).invalidated, false);
  let before = refreshes.length;
  disconnect('a0');
  await observeRequest('r0', before);
  const renewed = await finish(200, 'a1', 'r1', true);
  assert.equal(renewed.refreshResult, 'a1');
  const connected = await expectConnected('a1');
  assert.equal(connected.refresh, 'r1');
  await expectState(s => s.invalidated, 'reconnect invalidates pending queries');
  await call('markFresh()');
  admin.emit('verification:updated', { id: 'fixture-event', userId: 'fixture-user', status: 'pending' });
  await expectState(s => s.invalidated, 'post-reconnect live event');
  await noRetry(before, 'a0');
  console.log('PASS: server revocation, refresh, reconnect and cache invalidation');

  // 2. Initial namespace authorization rejection must also recover once.
  before = refreshes.length;
  await begin('b0', 's0', false);
  await observeRequest('s0', before);
  assert.ok(rejected.includes('b0'));
  await finish(200, 'b1', 's1', true);
  await expectConnected('b1');
  await noRetry(before, 'b0');
  console.log('PASS: initial namespace connect_error recovers with fresh token');

  // 3. A delayed successful refresh must not resurrect a logged-out session.
  await begin('c0', 't0');
  before = refreshes.length;
  disconnect('c0');
  await observeRequest('t0', before);
  await call('logout()');
  const loggedOut = await finish(200, 'c1', 't1', true);
  assert.equal(loggedOut.refreshResult, null);
  assert.equal(loggedOut.access, null);
  assert.equal(loggedOut.refresh, null);
  assert.equal(loggedOut.userId, null);
  assert.equal(loggedOut.connected, false);
  await noRetry(before, 'c1');
  assert.ok(!accepted.includes('c1'));
  console.log('PASS: logout during pending refresh does not resurrect session');

  // 4. A replacement login must survive an old refresh completing afterwards.
  await begin('d0', 'u0');
  before = refreshes.length;
  disconnect('d0');
  await observeRequest('u0', before);
  allowed.add('replacement');
  await call('replaceSession("replacement","replacement-refresh","replacement-user")');
  await expectConnected('replacement');
  const replaced = await finish(200, 'd1', 'u1', true);
  assert.equal(replaced.refreshResult, null);
  assert.equal(replaced.access, 'replacement');
  assert.equal(replaced.refresh, 'replacement-refresh');
  assert.equal(replaced.userId, 'replacement-user');
  assert.equal(replaced.connected, true);
  await noRetry(before, 'd1');
  assert.ok(!accepted.includes('d1'));
  console.log('PASS: stale refresh cannot overwrite a replacement login');

  // 5. Failed refresh clears credentials and does not retry.
  await begin('e0', 'v0');
  before = refreshes.length;
  disconnect('e0');
  await observeRequest('v0', before);
  const denied = await finish(401);
  assert.equal(denied.refreshResult, null);
  assert.equal(denied.access, null);
  assert.equal(denied.refresh, null);
  assert.equal(denied.connected, false);
  await noRetry(before, 'e0');
  console.log('PASS: refresh rejection fails closed');

  // 6. A second rejected handshake cannot cause an unbounded refresh loop.
  await begin('f0', 'w0');
  before = refreshes.length;
  disconnect('f0');
  await observeRequest('w0', before);
  await finish(200, 'f1', 'w1', false);
  await waitFor(() => rejected.includes('f1'), 8_000, 'refreshed token denied');
  await expectState(s => !s.connected, 'denied refreshed token disconnected');
  await noRetry(before, 'f1');
  assert.ok(!accepted.includes('f1'));
  console.log('PASS: repeated authorization denial does not loop refresh');

  // 7. A real storage event from a second browser tab disconnects an active admin.
  await begin('g0', 'x0');
  before = refreshes.length;
  await call('logout()', otherTab);
  await expectState(s => !s.connected && s.access === null && s.refresh === null, 'cross-tab logout');
  await waitFor(() => !activeTokens().includes('g0'), 5_000, 'server-side socket cleanup');
  assert.equal(refreshes.length, before);
  console.log('PASS: cross-tab storage logout disconnects without refresh');

  console.log('Admin browser refresh lifecycle: 7/7 PASS (loopback fixture, no provider access)');
} finally {
  for (const request of pending.splice(0)) sendJson(request.response, 503, {});
  try {
    if (runtime) await cleanupChrome(runtime);
  } finally {
    await new Promise(resolve => io.close(resolve));
  }
}

function activeTokens() {
  return [...admin.sockets.values()].map(s => s.data.fixtureToken);
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function handleRequest(request, response) {
  if (request.method === 'GET' && request.url === '/') {
    const address = server.address();
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self' ws://127.0.0.1:" + address.port,
      'Cache-Control': 'no-store',
    });
    response.end('<!doctype html><html><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
    return;
  }
  if (request.method === 'GET' && request.url === '/fixture.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(fixtureJs);
    return;
  }
  if (request.method === 'POST' && request.url === '/api/v1/auth/refresh') {
    let body = '';
    for await (const chunk of request) {
      body += chunk;
      if (body.length > 4096) { response.writeHead(413).end(); return; }
    }
    const token = JSON.parse(body).refreshToken;
    assert.equal(typeof token, 'string');
    refreshes.push(token);
    pending.push({ token, response });
    return;
  }
  response.writeHead(404).end();
}
