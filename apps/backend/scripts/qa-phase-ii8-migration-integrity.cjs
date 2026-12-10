'use strict';

// Offline, read-only gate. No DB, provider, network or process invocation.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const baseline = require('./qa-gate-2-3c-manifest.json');
const unified = require('./qa-phase-ii8-migration-manifest.json');
const digest = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
const gitBlob = bytes => digest('sha1', Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes]));
const sha256 = bytes => digest('sha256', bytes);
const additions = [
  { filename: '0081_account_deletion_capability.sql', gitBlob: '3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0', sha256: 'e183d0954fee2a44f87d6723a8ba69371334f82619dcb10b4df9a91e60f2bb91' },
  { filename: '0082_story_storage_cleanup_outbox.sql', gitBlob: '70152bb637c88b872fbc21178779d9536b9f6da9', sha256: 'e2c91f59ff0a4b77b9cedce7f894574c78be99c99ef44987c7097827e28ce729' },
];

function verifyInventory(dir = join(__dirname, '..', 'migrations'), review = unified) {
  assert.equal(baseline.status, 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION');
  assert.equal(review.status, 'VALIDATION_ONLY_PENDING_RUNTIME_ACCEPTANCE');
  assert.equal(review.baselineMigrationCount, 74);
  assert.equal(review.migrationCount, 76);
  assert.deepEqual(review.approvedDecisions, ['MIG-DEC-01', 'MIG-DEC-02']);
  assert.equal(baseline.migrations.length, 74);
  assert.equal(review.migrations.length, 76);
  assert.deepEqual(review.migrations.slice(0, 74), baseline.migrations);
  assert.deepEqual(review.migrations.slice(74), additions.map(({ filename, gitBlob: id }) => ({ filename, gitBlob: id })));

  const files = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.name.endsWith('.sql'));
  assert.ok(files.every(entry => entry.isFile() && !entry.isSymbolicLink()), 'Unexpected nonregular SQL path');
  const names = files.map(entry => entry.name).sort();
  assert.equal(names.length, 76);
  assert.ok(names.every(name => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)), 'Invalid migration filename');
  assert.equal(new Set(names.map(name => name.slice(0, 4))).size, 76, 'Duplicate migration prefix');
  assert.deepEqual(names, review.migrations.map(entry => entry.filename));

  const entries = names.map((filename, index) => {
    const bytes = readFileSync(join(dir, filename));
    assert.equal(gitBlob(bytes), review.migrations[index].gitBlob, 'Git blob mismatch: ' + filename);
    return sha256(bytes) + '  ' + filename + '\n';
  });
  const prefix = count => sha256(entries.slice(0, count).join(''));
  // Preserve every historical independent byte assertion from Gate 2.3C.
  assert.equal(prefix(71), 'b9e946810c86b0ae9809b09732d8a5079904f405ff58ef7f24a9f6ab3f16c5a1', 'Historical 71-file prefix mismatch');
  assert.equal(names[71], '0077_account_cleanup_outbox.sql');
  assert.equal(prefix(72), '20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a', 'Historical 72-file prefix mismatch');
  assert.equal(entries[72], 'ce208f190495900173af036da760c239bf93191b1490563ea63f9d9840e95ddd  0079_user_ugc_terms_acceptances.sql\n');
  assert.equal(prefix(73), 'b4bb70e68b1267efa3b3b91f44b152e94767dbed75cc45ed85cfe5f57720f626', 'Historical 73-file prefix mismatch');
  assert.equal(entries[73], '0b32f1cb0175ae28f2ea845427440a52d5f58267287000e091fbcd22624d751d  0080_function_search_path_hardening.sql\n');
  additions.forEach((entry, index) => assert.equal(entries[74 + index], entry.sha256 + '  ' + entry.filename + '\n', 'Approved SQL bytes mismatch'));
  return { gate: 'PHASE_II8_MIGRATION_INTEGRITY', files: names.length, historicalFiles: 74,
    approvedAdditions: 2, uniquePrefixes: true, gitBlobsVerified: names.length,
    manifestSha256: prefix(76), disposition: 'OFFLINE_BYTES_ONLY_NOT_RUNTIME_ACCEPTANCE' };
}

if (require.main === module) {
  try { process.stdout.write(JSON.stringify(verifyInventory()) + '\n'); }
  catch { process.stderr.write('Phase II.8 migration integrity rejected (details redacted)\n'); process.exitCode = 1; }
}
module.exports = { verifyInventory };
