'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { validate } = require('./validate-security-lcov.cjs');
const root = path.resolve(__dirname, '..');
const source = 'src/modules/auth/access-token-epoch.ts';
const record = 'TN:\nSF:' + source + '\nDA:1,1\nDA:2,0\nLF:2\nLH:1\nend_of_record\n';
test('normalizes and counts validated sources', () => {
  const result = validate(record, root, [source]);
  assert.equal(result.files, 1);
  assert.equal(result.covered, 1);
  assert.equal(result.total, 2);
  assert.match(result.lcov, /SF:apps\/backend\/src\//);
});
test('rejects missing and malformed records', () => {
  for (const bad of ['', record.replace('LF:2','LF:3'), record.replace('end_of_record',''), record + record, record.replace('DA:1,1','DA:1,0'), record.replace(source,'../../outside.ts')]) {
    assert.throws(() => validate(bad, root, [source]));
  }
});
