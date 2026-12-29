import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeLcov } from './normalize-lcov.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lcov-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const component = 'apps/backend';
  const src = path.join(root, component, 'src');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'sample.ts'), 'export const x = 1;\n');
  return { root, component, src };
}
const record = (file, hits = 1) => 'TN:\nSF:' + file + '\nDA:1,' + hits + '\nLF:1\nLH:' + hits + '\nend_of_record\n';
test('normalizes workspace-relative and absolute sources', t => {
  const { root, component, src } = fixture(t);
  for (const source of ['src/sample.ts', path.join(src, 'sample.ts')]) {
    const result = normalizeLcov(record(source), root, component);
    assert.match(result.text, /SF:apps\/backend\/src\/sample.ts/);
    assert.equal(result.records, 1);
    assert.equal(result.hits, 1);
  }
});
test('rejects missing paths, outside paths and symlink escape', t => {
  const { root, component, src } = fixture(t);
  const external = path.join(root, 'outside.ts');
  fs.writeFileSync(external, 'export const y = 2;');
  fs.symlinkSync(external, path.join(src, 'escape.ts'));
  for (const source of ['src/absent.ts', '../../outside.ts', 'src/escape.ts']) {
    assert.throws(() => normalizeLcov(record(source), root, component), /source|symlink/i);
  }
});
test('rejects empty, zero-hit, duplicate and incomplete reports', t => {
  const { root, component } = fixture(t);
  for (const text of ['', record('src/sample.ts', 0), record('src/sample.ts') + record('src/sample.ts'),
    'SF:src/sample.ts\nDA:1,1\n', 'SF:src/sample.ts\nDA:broken\nend_of_record\n']) {
    assert.throws(() => normalizeLcov(text, root, component));
  }
});

test('accepts a declared zero-line type-only module but rejects inconsistent totals', t => {
  const { root, component, src } = fixture(t);
  fs.writeFileSync(path.join(src, 'types.ts'), 'export type T = string;\n');
  const empty = 'SF:src/types.ts\nLF:0\nLH:0\nend_of_record\n';
  const result = normalizeLcov(record('src/sample.ts') + empty, root, component);
  assert.equal(result.zeroLineRecords, 1);
  assert.equal(result.lines, 1);
  assert.equal(result.records, 2);
  assert.throws(() => normalizeLcov(record('src/sample.ts') + empty.replace('LF:0', 'LF:1'), root, component));
});
