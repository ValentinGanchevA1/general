import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeLcov, parseTrackedPaths, resolveSource } from './sonar-lcov-preflight.mjs';

function fixture(t) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nexus-lcov-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = ['apps/backend/src/a.ts', 'apps/backend/src/b.tsx',
    'apps/backend/src/a.spec.ts', 'apps/mobile/src/a.ts', 'apps/backend/src/types.d.ts'];
  for (const file of files) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), 'export {};');
  }
  return { root, packageDir: 'apps/backend', tracked: new Set(files) };
}

const record = (file) => 'TN:\nSF:' + file + '\nDA:1,0\nLF:1\nLH:0\nend_of_record\n';

test('normalizes package-relative, root-relative and absolute source paths', (t) => {
  const c = fixture(t);
  for (const p of ['src/a.ts', 'apps/backend/src/a.ts', path.join(c.root, 'apps/backend/src/a.ts')]) {
    const result = normalizeLcov(record(p), c);
    assert.equal(result.text, record('apps/backend/src/a.ts'));
    assert.equal(result.records, 1);
    assert.equal(result.dataLines, 1);
  }
});

test('preserves independent source records and coverage counters', (t) => {
  const c = fixture(t);
  const result = normalizeLcov(record('src/a.ts') + record('src/b.tsx'), c);
  assert.equal(result.records, 2);
  assert.equal(result.dataLines, 2);
  assert.match(result.text, /DA:1,0\nLF:1\nLH:0/u);
});

test('supports CRLF LCOV input', (t) => {
  assert.equal(normalizeLcov(record('src/a.ts').replaceAll('\n', '\r\n'), fixture(t)).records, 1);
});

test('rejects source paths outside package scope and traversal', (t) => {
  const c = fixture(t);
  for (const p of ['../mobile/src/a.ts', 'apps/mobile/src/a.ts', '/etc/passwd',
    'src/../src/a.ts', 'C:\\src\\a.ts', 'src/a.spec.ts', 'src/types.d.ts', 'src/a.ts\u0000']) {
    assert.throws(() => resolveSource(p, c));
  }
});

test('rejects untracked and missing files', (t) => {
  const c = fixture(t);
  writeFileSync(path.join(c.root, 'apps/backend/src/untracked.ts'), '');
  assert.throws(() => resolveSource('src/untracked.ts', c));
  c.tracked.add('apps/backend/src/missing.ts');
  assert.throws(() => resolveSource('src/missing.ts', c));
});

test('rejects symlink source files', (t) => {
  const c = fixture(t);
  symlinkSync('a.ts', path.join(c.root, 'apps/backend/src/link.ts'));
  c.tracked.add('apps/backend/src/link.ts');
  assert.throws(() => resolveSource('src/link.ts', c), /non-symlink/u);
});

test('rejects duplicate source records even with different path spellings', (t) => {
  assert.throws(() => normalizeLcov(record('src/a.ts') + record('apps/backend/src/a.ts'), fixture(t)), /Duplicate/u);
});

test('rejects empty, unterminated and malformed records', (t) => {
  const c = fixture(t);
  for (const input of ['', 'end_of_record\n', 'SF:src/a.ts\nDA:1,0\n',
    'SF:src/a.ts\nend_of_record\n', 'DA:1,0\n',
    'SF:src/a.ts\nDA:0,1\nend_of_record\n',
    'SF:src/a.ts\nSF:src/b.tsx\nDA:1,0\nend_of_record\n']) {
    assert.throws(() => normalizeLcov(input, c));
  }
});

test('parses a NUL-delimited inventory without spawning Git', () => {
  const paths = ['apps/backend/src/a.ts', 'apps/mobile/src/пример.ts', 'docs/file name.md'];
  assert.deepEqual([...parseTrackedPaths(Buffer.from(paths.join('\0') + '\0'))], paths);
});

test('rejects empty, unterminated, duplicate and invalid UTF-8 inventories', () => {
  for (const input of ['', 'src/a.ts', '\0', 'src/a.ts\0\0', 'src/a.ts\0src/a.ts\0']) {
    assert.throws(() => parseTrackedPaths(Buffer.from(input)));
  }
  assert.throws(() => parseTrackedPaths(Buffer.from([0xff, 0])));
});

test('rejects unsafe tracked inventory paths', () => {
  for (const entry of ['/src/a.ts', '../src/a.ts', 'src/../a.ts', './src/a.ts',
    'src//a.ts', 'C:/src/a.ts', 'src\\a.ts', 'src/']) {
    assert.throws(() => parseTrackedPaths(Buffer.from(entry + '\0')), /Invalid/u);
  }
});

test('preserves function, branch, checksum and line counters when normalizing mixed line endings', (t) => {
  const c = fixture(t);
  const input = 'TN:unit\r\nSF:src/a.ts\nFN:1,example\r\nFNDA:2,example\nFNF:1\nFNH:1\nBRDA:1,0,0,2\nBRF:1\nBRH:1\nDA:1,2,checksum\nLF:1\nLH:1\nend_of_record\r\n';
  const result = normalizeLcov(input, c);
  assert.equal(result.text, input.replaceAll('\r\n', '\n').replace('SF:src/a.ts', 'SF:apps/backend/src/a.ts'));
  assert.equal(result.records, 1);
  assert.equal(result.dataLines, 1);
});

test('rejects non-source extensions and accepts exact TS and TSX suffixes', (t) => {
  const c = fixture(t);
  for (const name of ['src/a.ts.bak', 'src/a.TS', 'src/a.tsx.tmp', 'src/a.test.tsx']) {
    const file = 'apps/backend/' + name;
    writeFileSync(path.join(c.root, file), '');
    c.tracked.add(file);
    assert.throws(() => resolveSource(name, c), /outside tracked package source scope/u);
  }
  assert.equal(resolveSource('src/a.ts', c), 'apps/backend/src/a.ts');
  assert.equal(resolveSource('src/b.tsx', c), 'apps/backend/src/b.tsx');
});

test('rejects malformed DA entries and data outside a source record', (t) => {
  const c = fixture(t);
  for (const line of ['DA:1,-1', 'DA:1,', 'DA:1,2,', 'DA:1,2,x,y']) {
    assert.throws(() => normalizeLcov('SF:src/a.ts\n' + line + '\nend_of_record\n', c), /Invalid LCOV line coverage entry/u);
  }
  assert.throws(() => normalizeLcov('LF:1\n' + record('src/a.ts'), c), /outside source record/u);
});
