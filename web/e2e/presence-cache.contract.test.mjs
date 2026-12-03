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
