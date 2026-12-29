import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PresenceRequestGate, invalidateConversationPresence } from '../src/presence-cache.ts';

test('a late response cannot restore presence across invalidation or a newer request', () => {
  const gate = new PresenceRequestGate();
  const old = gate.begin();
  gate.invalidate();
  assert.equal(gate.isCurrent(old), false);
  const next = gate.begin();
  assert.equal(gate.isCurrent(next), true);
  assert.equal(gate.isCurrent(old), false);
  gate.invalidate();
  assert.equal(gate.isCurrent(next), false);
});

test('neutral invalidation does not substitute false or overwrite unrelated peers', () => {
  const rows = [{ id: 'a', peerOnline: true }, { id: 'b', peerOnline: false }];
  assert.deepEqual(invalidateConversationPresence(rows, row => row.id === 'a'), [
    { id: 'a', peerOnline: null }, { id: 'b', peerOnline: false },
  ]);
  assert.equal(rows[0].peerOnline, true);
});

import { remainingPresenceLease, PRESENCE_LEASE_MS } from '../../packages/shared/src/presence-lease.ts';

test('presence lease starts with the request, never with response arrival', () => {
  const started = { wall: 100_000, monotonic: 1_000 };
  assert.equal(remainingPresenceLease(started, { wall: 129_999, monotonic: 30_999 }), 1);
  assert.equal(remainingPresenceLease(started, { wall: 130_000, monotonic: 31_000 }), 0);
  assert.equal(PRESENCE_LEASE_MS, 30_000);
});

test('lease expires on either clock and fails closed on clock regression or invalid input', () => {
  const started = { wall: 100_000, monotonic: 1_000 };
  for (const now of [
    { wall: 131_000, monotonic: 1_100 },
    { wall: 100_100, monotonic: 31_001 },
    { wall: 99_999, monotonic: 2_000 },
    { wall: 100_001, monotonic: 999 },
    { wall: Number.NaN, monotonic: 2_000 },
  ]) assert.equal(remainingPresenceLease(started, now), 0);
  assert.equal(remainingPresenceLease(null, started), 0);
});
