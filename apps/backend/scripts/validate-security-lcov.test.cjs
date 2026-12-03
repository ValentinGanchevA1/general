'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { validate } = require('./validate-security-lcov.cjs');
const root = path.resolve(__dirname, '..');
const source = 'src/modules/auth/access-token-epoch.ts';
const record = 'TN:\nSF:' + source + '\nDA:1,1\nDA:2,0\nLF:2\nLH:1\nFN:1,fixture\nFNDA:1,fixture\nFNF:1\nFNH:1\nBRDA:1,0,0,1\nBRDA:1,0,1,-\nBRF:2\nBRH:1\nend_of_record\n';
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

test('validates branches and functions and rejects inconsistent counters', () => {
  const result = validate(record, root, [source]);
  assert.deepEqual(result.branches, { total: 2, covered: 1 });
  assert.deepEqual(result.functions, { total: 1, covered: 1 });
  for (const bad of [record.replace('BRH:1','BRH:2'), record.replace('FNF:1','FNF:2'),
    record.replace('FNDA:1,fixture','FNDA:1,unknown'), record.replace('BRDA:1,0,1,-','BRDA:1,0,0,1'),
    record.replace('FNH:1','FNH:0')]) assert.throws(() => validate(bad, root, [source]));
});
