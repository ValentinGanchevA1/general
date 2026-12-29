/**
 * NEXA Synthetic Monitor — P1 critical path
 *
 * Flow: login (or register on first run) → discovery → wave → chat via socket
 *       → interest-based message request (shared-interest gate, one-message
 *         cap, recipient-reply promotion)
 *
 * Note: the message-request check registers ONE throwaway receiver per run
 * (monitor-req-<uuid>@g88.app). The request→accept promotion is one-way, so a
 * reused pair could only be exercised once; a fresh receiver keeps the check
 * deterministic. These users accumulate slowly — prune periodically if needed.
 *
 * Exit 0 = all assertions pass
 * Exit 1 = any assertion failed
 *
 * Environment:
 *   MONITOR_API_URL          required explicit allowlisted origin
 *   MONITOR_ALLOW_PRODUCTION true only for explicitly approved production probes
 *   MONITOR_USER_A_EMAIL
 *   MONITOR_USER_A_PASSWORD
 *   MONITOR_USER_B_EMAIL
 *   MONITOR_USER_B_PASSWORD
 */

import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readMonitorConfig, createMonitorTransport, diagnostic } from './synthetic-monitor-security.mjs';

let config;
try {
  config = readMonitorConfig(process.env);
} catch {
  console.error('Monitor configuration rejected; explicit target and both credentials are required.');
  process.exit(1);
}

// Resolve only the workspace dependency installed from pnpm-lock.yaml.
const require = createRequire(new URL('../apps/mobile/package.json', import.meta.url));
const { io } = require('socket.io-client');
const { base: BASE, userA: USER_A, userB: USER_B } = config;
const SYNTHETIC_ADULT_DOB = '2000-01-01';
const { post, get, patch, connectSocket, closeSockets } = createMonitorTransport(BASE, fetch, io);

// ─── Helpers ─────────────────────────────────────────────────────────────────

const t0 = Date.now();
const elapsed = () => `+${Date.now() - t0}ms`;
let stepCount = 0;

function step(label) {
  stepCount++;
  console.log(`\n[${stepCount}] ${diagnostic(label)}`);
}

function ok(label, detail = '') {
  console.log(`  ✓ ${diagnostic(label, detail)}`);
}

function fail(label, detail = '') {
  throw new Error(diagnostic(label, detail));
}

/** Login; if 401 register (first run / reset). Returns { token, userId }. */
async function auth(user) {
  let res = await post('/auth/login', { email: user.email, password: user.password });
  if (res.status === 200) {
    const token = res.body.tokens.accessToken;
    ok('login monitor user', elapsed());
    const profile = await get('/users/me/profile', token);
    if (profile.status !== 200) fail('read monitor account profile', `HTTP ${profile.status}`);
    // Older synthetic monitor accounts were created before DOB was required.
    if (profile.body?.dateOfBirth === null) {
      const age = await patch('/auth/age-eligibility', { dateOfBirth: SYNTHETIC_ADULT_DOB }, token);
      if (age.status !== 200 || age.body?.eligible !== true) {
        fail('complete monitor account age eligibility', `HTTP ${age.status}`);
      }
      ok('monitor account age eligibility completed');
    }
    return { token, userId: res.body.user.id };
  }
  if (res.status === 401) {
    res = await post('/auth/register', {
      email: user.email,
      password: user.password,
      displayName: user.displayName,
      dateOfBirth: SYNTHETIC_ADULT_DOB,
    });
    if (res.status !== 201) fail('register monitor user', `HTTP ${res.status} ${JSON.stringify(res.body)}`);
    ok('register monitor user (first run)', elapsed());
    return { token: res.body.tokens.accessToken, userId: res.body.user.id };
  }
  fail('auth monitor user', `HTTP ${res.status}`);
}

function socketSend(socket, conversationId, body, clientMessageId) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 8_000);
    socket.emit('chat:send', { conversationId, body, clientMessageId }, (ack) => {
      clearTimeout(timer);
      resolve(ack?.ok ? ack.data : null);
    });
  });
}

/** Like socketSend but resolves the full ack ({ ok, code, ... }) so the caller
 *  can assert an expected rejection code (e.g. chat.request_pending). */
function socketSendAck(socket, conversationId, body, clientMessageId) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, code: 'timeout' }), 8_000);
    socket.emit('chat:send', { conversationId, body, clientMessageId }, (ack) => {
      clearTimeout(timer);
      resolve(ack ?? { ok: false, code: 'no_ack' });
    });
  });
}

function joinConversation(socket, conversationId) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, code: 'timeout' }), 5_000);
    socket.emit('conversation:join', { conversationId }, (ack) => {
      clearTimeout(timer);
      resolve(ack ?? { ok: false, code: 'no_ack' });
    });
  });
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function checkDiscovery(a) {
  // ── Step 2: Discovery ─────────────────────────────────────────────────────────
  step('Discovery — POST /discovery/nearby');
  const discoveryRes = await post('/discovery/nearby', {
    viewport: { ne: { lat: 52.54, lng: 13.42 }, sw: { lat: 52.50, lng: 13.38 } },
    zoom: 14,
  }, a.token);
  if (discoveryRes.status !== 200) fail('discovery', `HTTP ${discoveryRes.status}`);
  if (!('viewportHash' in discoveryRes.body)) fail('discovery response missing viewportHash');
  ok(`discovery`, `${discoveryRes.body.points?.length ?? 0} points  hash=${discoveryRes.body.viewportHash}  ${elapsed()}`);
}

async function sendWave(from, to, label) {
  const wave = await post('/interactions/wave', { toUserId: to.userId, context: 'map' }, from.token);
  if (wave.status === 201) {
    ok(label);
    return wave.body.conversationId;
  }
  if (wave.status === 409 && wave.body?.code === 'wave.cooldown') {
    ok(label, 'cooldown');
    return null;
  }
  fail(label, `HTTP ${wave.status}`);
}

async function resolveConversation(a, b) {
  step('Wave — A → B, then B → A (or pick up existing conversation)');
  const first = await sendWave(a, b, 'wave A→B');
  if (first) return first;
  const second = await sendWave(b, a, 'wave B→A');
  if (second) return second;
  const convoRes = await get('/conversations', a.token);
  if (convoRes.status !== 200) fail('GET /conversations', `HTTP ${convoRes.status}`);
  const convos = convoRes.body ?? [];
  const existing = convos.find((c) =>
    Array.isArray(c.participantIds)
      ? c.participantIds.includes(b.userId)
      : JSON.stringify(c).includes(b.userId),
  );
  if (!existing) fail('conversation', 'no conversation between A and B');
  ok('conversation found');
  return existing.id;
}

async function checkChatDelivery(a, b, conversationId) {
  // ── Step 4: Socket — connect both users ───────────────────────────────────────
  step('Socket — connect A and B, send a message, assert delivery');

  let socketA, socketB;
  try {
    [socketA, socketB] = await Promise.all([
      connectSocket(a.token),
      connectSocket(b.token),
    ]);
    ok('socket A connected', `id=${socketA.id}  ${elapsed()}`);
    ok('socket B connected', `id=${socketB.id}`);
  } catch (e) {
    fail('socket connect', e.message);
  }

  const joinA = await joinConversation(socketA, conversationId);
  if (!joinA.ok) fail('conversation:join A', JSON.stringify(joinA));
  ok('conversation:join A');

  const joinB = await joinConversation(socketB, conversationId);
  if (!joinB.ok) fail('conversation:join B', JSON.stringify(joinB));
  ok('conversation:join B');

  // Set up B's message listener before A sends.
  const msgReceived = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 10_000);
    socketB.on('chat:message', (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
  });

  // A sends a message.
  const clientId = `monitor-${Date.now()}`;
  const msgBody  = `synthetic check ${new Date().toISOString()}`;
  const ack = await socketSend(socketA, conversationId, msgBody, clientId);
  if (!ack) fail('chat:send ack', 'timeout or ok:false — check server logs');
  ok('chat:send ack', `msgId=${ack.id}  ${elapsed()}`);

  // Assert B received it.
  const received = await msgReceived;
  if (!received) fail('chat:message delivery to B', 'not received within 8s');
  if (received.body !== msgBody) fail('chat:message body mismatch', `got "${received.body}"`);
  ok('chat:message received by B', elapsed());

  socketA.disconnect();
  socketB.disconnect();
}

async function prepareRequestReceiver(a, r, SHARED_TAG) {
  // Give A and R a common interest so the gate opens the request path.
  const patchA = await patch('/users/me/profile', { interests: [SHARED_TAG] }, a.token);
  if (patchA.status !== 200) fail('patch A interests', `HTTP ${patchA.status}`);
  const patchR = await patch('/users/me/profile', { interests: [SHARED_TAG] }, r.token);
  if (patchR.status !== 200) fail('patch R interests', `HTTP ${patchR.status}`);
  ok('shared interest set', `A & R both like "${SHARED_TAG}"`);

  const privateProfile = await get(`/users/${r.userId}`, a.token);
  if (privateProfile.status !== 404 || privateProfile.body?.code !== 'users.not_found') {
    fail('private receiver profile should be hidden', `HTTP ${privateProfile.status}`);
  }
  ok('private receiver profile hidden', 'HTTP 404');

  const publish = await patch('/users/me/profile', { visibility: 'public' }, r.token);
  if (publish.status !== 200 || publish.body?.visibility !== 'public') {
    fail('enable receiver profile visibility', `HTTP ${publish.status}`);
  }

  // A views R's public profile and should be able to send a message request.
  const rel0 = await get(`/users/${r.userId}`, a.token);
  if (rel0.status !== 200) fail('GET /users/:id (R)', `HTTP ${rel0.status}`);
  ok('public receiver profile accessible', 'HTTP 200');
  const relationship0 = rel0.body?.relationship;
  if (!relationship0) fail('relationship block missing on public profile');
  if (relationship0.canMessage !== 'request') fail('expected canMessage=request', `got "${relationship0.canMessage}"`);
  if (relationship0.matched !== false) fail('expected matched=false before any message');
  if (!Array.isArray(relationship0.sharedInterests) || !relationship0.sharedInterests.includes(SHARED_TAG)) {
    fail('expected sharedInterests to include the tag', JSON.stringify(relationship0.sharedInterests));
  }
  ok('relationship = request', `sharedInterests=${JSON.stringify(relationship0.sharedInterests)}`);
}

async function openRequestConversation(a, r) {
  // Open the request conversation.
  const openRes = await post('/conversations', { targetUserId: r.userId }, a.token);
  if (openRes.status !== 201) fail('POST /conversations', `HTTP ${openRes.status} ${JSON.stringify(openRes.body)}`);
  if (openRes.body?.status !== 'pending' || openRes.body?.permission !== 'request') {
    fail('expected pending/request', JSON.stringify(openRes.body));
  }
  const reqConvoId = openRes.body.conversationId;
  ok('request conversation opened', `id=${reqConvoId}  ${elapsed()}`);
  return reqConvoId;
}

async function verifyPromotion(a, r, socketReqA, reqConvoId) {
  // Relationship now reflects an accepted chat, and A can send freely.
  const rel1 = await get(`/users/${r.userId}`, a.token);
  if (rel1.body?.relationship?.canMessage !== 'chat') {
    fail('expected canMessage=chat after promotion', JSON.stringify(rel1.body?.relationship));
  }
  if (rel1.body?.relationship?.matched !== true) fail('expected matched=true after promotion');
  ok('promotion confirmed', 'canMessage=chat, matched=true');

  const m3 = await socketSendAck(socketReqA, reqConvoId, 'now unrestricted', `req-${Date.now()}-3`);
  if (!m3.ok) fail('post-promotion send', JSON.stringify(m3));
  ok('messaging unrestricted after promotion', elapsed());
}

async function checkRequestMessaging(a, r, reqConvoId) {
  // Sockets for A and R, both joined to the request room.
  let socketReqA, socketReqR;
  try {
    [socketReqA, socketReqR] = await Promise.all([connectSocket(a.token), connectSocket(r.token)]);
    ok('sockets connected (A, R)', elapsed());
  } catch (e) {
    fail('socket connect (request flow)', e.message);
  }

  const jReqA = await joinConversation(socketReqA, reqConvoId);
  if (!jReqA.ok) fail('conversation:join A (request)', JSON.stringify(jReqA));
  const jReqR = await joinConversation(socketReqR, reqConvoId);
  if (!jReqR.ok) fail('conversation:join R (request)', JSON.stringify(jReqR));
  ok('both joined request conversation');

  // A sends the single allowed request message.
  const m1 = await socketSendAck(socketReqA, reqConvoId, 'request: hi from monitor', `req-${Date.now()}-1`);
  if (!m1.ok) fail('first request message', JSON.stringify(m1));
  ok('request message #1 sent', elapsed());

  // A's SECOND message must be blocked by the one-message cap.
  const m2 = await socketSendAck(socketReqA, reqConvoId, 'request: should be blocked', `req-${Date.now()}-2`);
  if (m2.ok) fail('one-message cap', 'second message was accepted but should be blocked');
  if (m2.code !== 'chat.request_pending') fail('expected chat.request_pending', `got "${m2.code}"`);
  ok('one-message cap enforced', `code=${m2.code}`);

  // R replies → promotes the conversation to accepted (A should receive it).
  const replyReceived = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 10_000);
    socketReqA.on('chat:message', (msg) => {
      if (msg.senderId === r.userId) { clearTimeout(timer); resolve(msg); }
    });
  });
  const rReply = await socketSendAck(socketReqR, reqConvoId, 'reply: accepted!', `req-${Date.now()}-reply`);
  if (!rReply.ok) fail('R reply', JSON.stringify(rReply));
  if (!(await replyReceived)) fail('A did not receive R reply');
  ok('R reply promotes request', elapsed());

  await verifyPromotion(a, r, socketReqA, reqConvoId);

  socketReqA.disconnect();
  socketReqR.disconnect();
}

async function checkMessageRequest(a) {
  // ── Step 5: Interest-based message request ────────────────────────────────────
  step('Message request — shared-interest gate, one-message cap, reply promotes');

  const SHARED_TAG = 'synthetic-monitor';

  // Fresh receiver each run: request→accept promotion is one-way, so a reused pair
  // could only exercise the request path once. A throwaway user keeps it hermetic.
  const reqUser = {
    email: `monitor-req-${randomUUID()}@g88.app`,
    password: randomUUID(),
    displayName: 'Monitor Req',
  };
  const r = await auth(reqUser);
  try {
    await prepareRequestReceiver(a, r, SHARED_TAG);
    const reqConvoId = await openRequestConversation(a, r);
    await checkRequestMessaging(a, r, reqConvoId);
  } finally {
    const restore = await patch('/users/me/profile', { visibility: 'private' }, r.token);
    if (restore.status !== 200 || restore.body?.visibility !== 'private') {
      fail('restore receiver profile visibility', `HTTP ${restore.status}`);
    }
    ok('receiver profile restored to private');
  }
}

async function runMonitor() {
  console.log(`NEXA Synthetic Monitor — ${new Date().toISOString()}`);
  console.log(`Target: ${BASE}\n`);
  step('Auth — login or register both monitor users');
  const a = await auth(USER_A);
  const b = await auth(USER_B);
  await checkDiscovery(a);
  const conversationId = await resolveConversation(a, b);
  await checkChatDelivery(a, b, conversationId);
  await checkMessageRequest(a);
  console.log(`\n✅  All checks passed in ${Date.now() - t0}ms`);
}

try {
  await runMonitor();
} catch {
  // Network/provider exceptions and response bodies may contain sensitive data.
  console.error('Synthetic monitor failed; inspect redacted step markers.');
  process.exitCode = 1;
} finally {
  closeSockets();
}
