'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { cpSync, mkdtempSync, rmSync, appendFileSync, renameSync, writeFileSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { verifyInventory } = require('./qa-phase-ii8-migration-integrity.cjs');
const review = require('./qa-phase-ii8-migration-manifest.json');
const original = join(__dirname, '..', 'migrations');

function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), 'nexus-ii8-integrity-'));
  const dir = join(root, 'migrations');
  try { cpSync(original, dir, { recursive: true }); fn(dir); }
  finally { rmSync(root, { recursive: true, force: true }); }
}

test('verifies all 76 actual repository migration files', () => {
  const evidence = verifyInventory();
  assert.equal(evidence.files, 76);
  assert.equal(evidence.gitBlobsVerified, 76);
  assert.match(evidence.manifestSha256, /^[a-f0-9]{64}$/);
});

for (const name of ['0001_initial.sql', '0080_function_search_path_hardening.sql',
  '0081_account_deletion_capability.sql', '0082_story_storage_cleanup_outbox.sql']) {
  test('rejects changed bytes: ' + name, () => fixture(dir => {
    appendFileSync(join(dir, name), '\n-- synthetic change\n');
    assert.throws(() => verifyInventory(dir), /Git blob mismatch/);
  }));
}
test('rejects missing migration', () => fixture(dir => {
  unlinkSync(join(dir, '0082_story_storage_cleanup_outbox.sql'));
  assert.throws(() => verifyInventory(dir));
}));
test('rejects extra migration', () => fixture(dir => {
  writeFileSync(join(dir, '0083_synthetic.sql'), '-- synthetic\n');
  assert.throws(() => verifyInventory(dir));
}));
test('rejects duplicate prefix at unchanged count', () => fixture(dir => {
  renameSync(join(dir, '0082_story_storage_cleanup_outbox.sql'), join(dir, '0081_synthetic.sql'));
  assert.throws(() => verifyInventory(dir), /Duplicate migration prefix/);
}));
test('rejects altered manifest identity and relabeling as runtime acceptance', () => {
  const changed = structuredClone(review);
  changed.migrations[75].gitBlob = '0'.repeat(40);
  assert.throws(() => verifyInventory(original, changed));
  assert.throws(() => verifyInventory(original, { ...review, status: 'ACCEPTED' }));
});
