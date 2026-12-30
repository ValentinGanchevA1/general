'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createEvidence, trackedSession, assertEvidence } = require('./probes.cjs');

const snapshot = '00000003-00000001-1';
const exportSql = 'SELECT pg_catalog.pg_export_snapshot() AS snapshot';
const args = (section, id = snapshot) => ['--snapshot=' + id, section === 'schema' ? '--schema-only' : '--data-only'];
async function drain(stream) { for await (const chunk of stream) assert.ok(Buffer.isBuffer(chunk)); }

function fake(mode, failObserver = false) {
  const events = [];
  const evidence = createEvidence(mode);
  const session = {
    client: { async query(query) {
      events.push(query === 'ROLLBACK' ? 'rollback' : 'query');
      return { rows: query === exportSql ? [{ snapshot }] : [] };
    }},
    async *dump(sectionArgs) {
      events.push(sectionArgs.includes('--schema-only') ? 'schema' : 'ledger');
      yield Buffer.from('PGDMP');
    },
    async close() { events.push('close'); },
  };
  const tracked = trackedSession(session, evidence, async phase => {
    events.push(phase);
    if (failObserver && phase === 'beforeRollback') throw new Error('observation unavailable');
  }, async () => { events.push('writer'); });
  return { events, evidence, tracked };
}

test('snapshot proof runs the writer after schema stream and before ledger stream', async () => {
  const { events, evidence, tracked } = fake('snapshot');
  await tracked.client.query(exportSql);
  await drain(tracked.dump(args('schema')));
  await drain(tracked.dump(args('ledger')));
  await tracked.client.query('ROLLBACK');
  await tracked.close();
  assertEvidence(evidence);
  assert.deepEqual(events, ['query','schema','writer','ledger','beforeRollback','rollback','afterRollback','close','closed']);
});

test('wrong snapshot is rejected before the second stream or writer', async () => {
  const { events, tracked } = fake('snapshot');
  await tracked.client.query(exportSql);
  await drain(tracked.dump(args('schema')));
  await assert.rejects(drain(tracked.dump(args('ledger','00000004-00000001-1'))));
  assert.deepEqual(events, ['query','schema']);
});

test('failure injects after first stream, still permits real rollback and close', async () => {
  const { events, evidence, tracked } = fake('failure');
  await tracked.client.query(exportSql);
  await drain(tracked.dump(args('schema')));
  await assert.rejects(drain(tracked.dump(args('ledger'))), { message: 'injected local second-stream failure' });
  await tracked.client.query('ROLLBACK');
  await tracked.close();
  assertEvidence(evidence);
  assert.deepEqual(events, ['query','schema','beforeRollback','rollback','afterRollback','close','closed']);
});

test('failed pre-rollback observation cannot block underlying rollback', async () => {
  const { events, evidence, tracked } = fake('failure', true);
  await assert.rejects(tracked.client.query('ROLLBACK'), { message: 'observation unavailable' });
  await tracked.close();
  assert.equal(evidence.rollbackCount, 1);
  assert.equal(evidence.closeCount, 1);
  assert.deepEqual(events, ['beforeRollback','rollback','afterRollback','close','closed']);
});
