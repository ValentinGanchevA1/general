'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { baselineFromManifest, pgpassField, inspectSnapshot } = require('./staging-logical-archive.cjs');

const name = '0001_initial.sql';
const baseline = {
  source: { database_name: 'postgres', login_role: 'postgres', effective_role: 'postgres',
    read_only: true, tls: true, tls_version: 'TLSv1.3' },
  inventory: { application_users: 0, auth_users: 0, storage_buckets: 0, storage_objects: 0,
    outbox_exists: false },
  tracker: [{ filename: name, applied_at: '2026-12-03 00:00:00+00' }],
  snapshot: '00000003-0000008D-1',
};

function clientFor(values) {
  const calls = [
    { rows: [values.source] },
    { rows: [values.inventory] },
    { rows: values.tracker },
    { rows: [{ snapshot: values.snapshot }] },
  ];
  return {
    async query(sql) {
      assert.match(sql, /^SELECT /);
      assert.ok(calls.length);
      return calls.shift();
    },
  };
}

test('exports a snapshot only after TLS, identity, inventory and tracker match', async () => {
  assert.deepEqual(await inspectSnapshot(clientFor(baseline), [name]), baseline);
});

test('rejects a surplus migration, an existing outbox or an unverified connection', async () => {
  await assert.rejects(inspectSnapshot(clientFor({
    ...baseline, tracker: [...baseline.tracker, { filename: '0077_account_cleanup_outbox.sql' }],
  }), [name]), { code: 'ERR_ASSERTION' });
  await assert.rejects(inspectSnapshot(clientFor({
    ...baseline, inventory: { ...baseline.inventory, outbox_exists: true },
  }), [name]), { code: 'ERR_ASSERTION' });
  await assert.rejects(inspectSnapshot(clientFor({
    ...baseline, source: { ...baseline.source, tls: false },
  }), [name]), { code: 'ERR_ASSERTION' });
});

test('escapes pgpass fields and rejects line breaks', () => {
  assert.equal(pgpassField('a:b\\c'), 'a\\:b\\\\c');
  assert.equal(pgpassField('\\:'), '\\\\\\:');
  assert.equal(pgpassField("$&:$'"), "$&\\:$'");
  assert.equal(pgpassField(''), '');
  assert.throws(() => pgpassField('nul\0byte'), { code: 'ERR_ASSERTION' });
  assert.throws(() => pgpassField('carriage\rreturn'), { code: 'ERR_ASSERTION' });
  assert.throws(() => pgpassField('line\nbreak'), { code: 'ERR_ASSERTION' });
});

const manifestFile = process.env.NEXUS_ARCHIVE_TEST_MANIFEST;
test('accepts the independently checked manifest and rejects modified hashes', { skip: !manifestFile }, () => {
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  assert.equal(baselineFromManifest(manifest).length, 71);
  manifest.files[0].sha256 = '0'.repeat(64);
  assert.throws(() => baselineFromManifest(manifest), { code: 'ERR_ASSERTION' });
});
