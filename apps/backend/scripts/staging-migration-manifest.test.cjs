'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { buildManifest } = require('./staging-migration-manifest.cjs');
const commit = 'a'.repeat(40);
const first = 'b'.repeat(40);
const second = 'c'.repeat(40);
const entry = (blob, name, mode = '100644') => mode + ' blob ' + blob + '\t' + name + '\0';
const a = entry(first, '0001_initial.sql');
const b = entry(second, '0002_next.sql');
const contents = { [first]: Buffer.from('SELECT 1;\n'), [second]: Buffer.from('SELECT 2;\n') };

test('hashes exact bytes, orders filenames and produces a reproducible manifest digest', () => {
  const one = buildManifest(commit, a + b, (id) => contents[id]);
  const two = buildManifest(commit, b + a, (id) => contents[id]);
  assert.deepEqual(one, two);
  assert.equal(one.migrationCount, 2);
  assert.equal(one.files[0].sha256, createHash('sha256').update(contents[first]).digest('hex'));
  assert.equal(one.disposition, 'COMMITTED_BYTES_ONLY_NOT_MIGRATION_AUTHORIZATION');
  const changed = buildManifest(commit, a + b, (id) => Buffer.concat([contents[id], Buffer.from('\r\n')]));
  assert.notEqual(changed.manifestSha256, one.manifestSha256);
});

test('rejects invalid commit, duplicate names, symlinks, invalid SQL names and empty input', () => {
  for (const tree of ['', a + a, entry(first, 'bad.sql'), entry(first, '0001_link.sql', '120000')]) {
    assert.throws(() => buildManifest(commit, tree, (id) => contents[id]));
  }
  assert.throws(() => buildManifest('master', a, (id) => contents[id]));
  assert.throws(() => buildManifest(commit, a, () => Buffer.alloc(0)));
});
