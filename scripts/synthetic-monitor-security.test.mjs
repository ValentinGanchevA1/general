import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readMonitorConfig, createMonitorTransport, diagnostic } from './synthetic-monitor-security.mjs';

const env = {
  MONITOR_API_URL: 'http://127.0.0.1:3000',
  MONITOR_USER_A_EMAIL: 'a@example.test', MONITOR_USER_A_PASSWORD: 'fake-a',
  MONITOR_USER_B_EMAIL: 'b@example.test', MONITOR_USER_B_PASSWORD: 'fake-b',
};
test('explicit origin and all four credentials required', () => {
  for (const key of Object.keys(env)) {
    const missing = { ...env }; delete missing[key];
    assert.throws(() => readMonitorConfig(missing));
    assert.throws(() => readMonitorConfig({ ...env, [key]: '' }));
  }
  assert.throws(() => readMonitorConfig({ ...env, MONITOR_USER_B_EMAIL: 'A@example.test' }));
  assert.equal(readMonitorConfig(env).base, env.MONITOR_API_URL);
});
test('rejects credentials in URL, paths, query, fragments and foreign hosts', () => {
  for (const target of ['http://a:b@127.0.0.1:3000','http://127.0.0.1:3000/api',
    'http://127.0.0.1:3000?x=1','http://127.0.0.1:3000/#x','https://example.test']) {
    assert.throws(() => readMonitorConfig({ ...env, MONITOR_API_URL: target }));
  }
});
test('production requires explicit opt-in; no network used', () => {
  const prod = { ...env, MONITOR_API_URL: 'https://g88-api.onrender.com' };
  assert.throws(() => readMonitorConfig(prod));
  assert.equal(readMonitorConfig({ ...prod, MONITOR_ALLOW_PRODUCTION: 'true' }).base, prod.MONITOR_API_URL);
});
test('diagnostics discard remote response bodies and control characters', () => {
  assert.equal(diagnostic('login\nresult', 'HTTP 401 private-token\n::error::'), 'login result HTTP 401');
  assert.equal(diagnostic('socket', 'private-token\n::error::'), 'socket');
});
test('mocked HTTP uses explicit origin, rejects redirects, disallows path escape', async () => {
  const calls = [];
  const fetchMock = async (...args) => { calls.push(args); return { status: 200, json: async () => ({ ok: true }) }; };
  const t = createMonitorTransport(env.MONITOR_API_URL, fetchMock, () => { throw new Error('unexpected socket'); });
  assert.deepEqual(await t.post('/auth/login', { email: 'a@example.test' }), { status: 200, body: { ok: true } });
  assert.equal(calls[0][0], env.MONITOR_API_URL + '/api/v1/auth/login');
  assert.equal(calls[0][1].redirect, 'error');
  await t.get('/users/me', 'fake-token');
  assert.equal(calls[1][1].headers.Authorization, 'Bearer fake-token');
  await assert.rejects(t.get('/../../outside', 'fake-token'));
  await assert.rejects(t.get('//foreign.test', 'fake-token'));
  assert.equal(calls.length, 2);
});
test('mocked socket connects and is cleaned up, rejection is redacted', async () => {
  const sockets = [];
  const t = createMonitorTransport(env.MONITOR_API_URL, () => { throw new Error('unexpected HTTP'); }, (url, opts) => {
    assert.equal(url, env.MONITOR_API_URL + '/realtime');
    const s = new EventEmitter();
    s.disconnect = () => { s.closed = true; };
    sockets.push(s);
    queueMicrotask(() => opts.auth.token === 'fake-ok' ? s.emit('connect') : s.emit('connect_error', new Error('private-token')));
    return s;
  });
  assert.equal(await t.connectSocket('fake-ok'), sockets[0]);
  await assert.rejects(t.connectSocket('fake-bad'), { message: 'Socket connection failed' });
  assert.equal(sockets[1].closed, true);
  t.closeSockets();
  assert.equal(sockets[0].closed, true);
});
