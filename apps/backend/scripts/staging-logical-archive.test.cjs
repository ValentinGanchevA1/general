'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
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
const archiveDigest = '20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a';
const termsDigest = 'b4bb70e68b1267efa3b3b91f44b152e94767dbed75cc45ed85cfe5f57720f626';
const termsHash = 'ce208f190495900173af036da760c239bf93191b1490563ea63f9d9840e95ddd';

test('accepts only the pinned archive baseline and rejects modified hashes or a newer manifest', { skip: !manifestFile }, () => {
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  let historicalFixture = manifest;
  if (manifest.files.length === 74) {
    // The disposable rehearsal now includes Terms. This is not authorization
    // to capture a remote archive with a different migration manifest.
    const digest = files => createHash('sha256').update(files.map(f=>f.sha256+'  '+f.filename+'\n').join('')).digest('hex');
    assert.equal(digest(manifest.files.slice(0,73)),termsDigest);
    assert.equal(manifest.manifestSha256,digest(manifest.files));
    assert.equal(manifest.files[73].filename,'0080_function_search_path_hardening.sql');
    assert.equal(manifest.files[73].sha256,'0b32f1cb0175ae28f2ea845427440a52d5f58267287000e091fbcd22624d751d');
    const terms = manifest.files[72];
    assert.equal(terms.filename, '0079_user_ugc_terms_acceptances.sql');
    assert.equal(terms.sha256, termsHash);
    assert.throws(() => baselineFromManifest(manifest), { code: 'ERR_ASSERTION' });
    // Test the historical 72-file input separately, using the reviewed prefix
    // and its original commit identity. The real guard recomputes its digest.
    historicalFixture = {
      commit: '4ea071930db848273d49de623cab78cab700e569',
      manifestSha256: archiveDigest,
      files: manifest.files.slice(0, 72),
    };
  }
  assert.equal(baselineFromManifest(historicalFixture).length, 71);
  const tampered = structuredClone(historicalFixture);
  tampered.files[0].sha256 = '0'.repeat(64);
  assert.throws(() => baselineFromManifest(tampered), { code: 'ERR_ASSERTION' });
});
