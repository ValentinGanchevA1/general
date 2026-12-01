'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { reviewManifest, indexSql } = require('./staging-migration-security-review.cjs');

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const bytes = Buffer.from('CREATE EXTENSION IF NOT EXISTS citext;\nCREATE FUNCTION f() RETURNS int SECURITY\nDEFINER LANGUAGE sql AS $$ SELECT 1 $$;\nGRANT EXECUTE ON FUNCTION f() TO anon;\nALTER TABLE users ENABLE ROW LEVEL SECURITY;\n');
const file = { filename: '0001_initial.sql', bytes: bytes.length, sha256: sha(bytes) };
const manifest = {
  directory: 'apps/backend/migrations',
  commit: 'a'.repeat(40),
  migrationCount: 1,
  files: [file],
  manifestSha256: sha(file.sha256 + '  ' + file.filename + '\n'),
};

test('indexes multiline security markers and returns only filename/hash/line evidence', () => {
  const result = reviewManifest(manifest, () => bytes);
  assert.equal(result.migrationCount, 1);
  assert.equal(result.totals.extension, 1);
  assert.equal(result.totals.privilegedRoutine, 1);
  assert.equal(result.totals.acl, 1);
  assert.equal(result.totals.rls, 1);
  assert.deepEqual(result.files[0].markers.find((marker) => marker.kind === 'privilegedRoutine'), {
    kind: 'privilegedRoutine', line: 2,
  });
  assert.equal(result.disposition, 'LEXICAL_REVIEW_INDEX_ONLY_NOT_BOOTSTRAP_AUTHORIZATION');
  assert.equal(JSON.stringify(result).includes('SELECT 1'), false);
  assert.deepEqual(indexSql(Buffer.from('SELECT 1;')), []);
});

test('rejects altered SQL bytes, invalid fingerprints, duplicate and traversal filenames', () => {
  assert.throws(() => reviewManifest(manifest, () => Buffer.from('SELECT 2;')));
  assert.throws(() => reviewManifest({ ...manifest, manifestSha256: '0'.repeat(64) }, () => bytes));
  assert.throws(() => reviewManifest({ ...manifest, migrationCount: 2, files: [file, file] }, () => bytes));
  assert.throws(() => reviewManifest({ ...manifest, files: [{ ...file, filename: '../secret.sql' }] }, () => bytes));
  assert.throws(() => reviewManifest({ ...manifest, migrationCount: 0, files: [] }, () => bytes));
});
