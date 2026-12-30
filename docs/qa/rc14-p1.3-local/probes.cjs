'use strict';

// Disposable local qualification only. No driver, endpoint or credentials here.
const assert = require('node:assert/strict');

function createEvidence(mode) {
  assert.ok(['snapshot', 'failure'].includes(mode));
  return { mode, snapshot: null, dumpCalls: 0, rollbackCount: 0, closeCount: 0,
    injectedFailure: false, writerCommitted: false };
}

function trackedSession(session, evidence, observe, onSecondDump) {
  return {
    client: {
      async query(query) {
        if (query === 'ROLLBACK') {
          // A failed observation must never prevent an attempted rollback.
          let observationError;
          try { await observe('beforeRollback'); } catch (error) { observationError = error; }
          const result = await session.client.query(query);
          evidence.rollbackCount++;
          await observe('afterRollback');
          if (observationError) throw observationError;
          return result;
        }
        const result = await session.client.query(query);
        if (query === 'SELECT pg_catalog.pg_export_snapshot() AS snapshot') {
          const snapshot = result.rows[0]?.snapshot;
          assert.equal(result.rows.length, 1);
          assert.match(snapshot, /^[a-fA-F0-9]+-[a-fA-F0-9]+-\d+$/);
          evidence.snapshot = snapshot;
        }
        return result;
      },
    },
    async *dump(args) {
      assert.ok(evidence.snapshot);
      assert.equal(args.filter(arg => arg.startsWith('--snapshot=')).length, 1);
      assert.ok(args.includes('--snapshot=' + evidence.snapshot));
      evidence.dumpCalls++;
      assert.ok(evidence.dumpCalls <= 2);
      if (evidence.dumpCalls === 1) {
        assert.ok(args.includes('--schema-only'));
        assert.ok(!args.includes('--data-only'));
      } else {
        assert.ok(args.includes('--data-only'));
        assert.ok(!args.includes('--schema-only'));
        if (evidence.mode === 'failure') {
          evidence.injectedFailure = true;
          throw new Error('injected local second-stream failure');
        }
        await onSecondDump(session.client);
        evidence.writerCommitted = true;
      }
      yield* session.dump(args);
    },
    async close() {
      await session.close();
      evidence.closeCount++;
      await observe('closed');
    },
  };
}

function assertEvidence(evidence) {
  assert.ok(evidence.snapshot);
  assert.equal(evidence.dumpCalls, 2);
  assert.equal(evidence.rollbackCount, 1);
  assert.equal(evidence.closeCount, 1);
  assert.equal(evidence.writerCommitted, evidence.mode === 'snapshot');
  assert.equal(evidence.injectedFailure, evidence.mode === 'failure');
}

module.exports = { createEvidence, trackedSession, assertEvidence };
