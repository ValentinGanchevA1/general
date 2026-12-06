import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTree, inventory, validateInventory, summarize } from './sonar-scope-inventory.mjs';

const oid = 'a'.repeat(40);
const entry = (path, mode = '100644', sha = oid) => ({ path, mode, type: mode === '160000' ? 'commit' : 'blob', sha });
const rows = (...paths) => inventory(paths.map(path => entry(path)));

test('Git tree uses NUL framing and rejects malformed records', () => {
  const record = `100644 blob ${oid}\tapps/a.ts\0`;
  assert.deepEqual(parseTree(Buffer.from(record)), [entry('apps/a.ts')]);
  assert.throws(() => parseTree(Buffer.from(record.slice(0, -1))), /incomplete/);
  assert.throws(() => parseTree(Buffer.from('invalid\0')), /invalid/);
  assert.throws(() => parseTree(Buffer.from([255, 0])), TypeError);
});
test('rejects duplicate paths, traversal, backslashes and invalid Git modes', () => {
  assert.throws(() => rows('a.ts', 'a.ts'), /duplicate/);
  for (const path of ['../a.ts', '/a.ts', 'a//b.ts', 'a/./b.ts', 'a\\b.ts', 'a\nb.ts']) {
    assert.throws(() => rows(path), /invalid/);
  }
  assert.throws(() => inventory([entry('a.ts', '100600')]), /invalid/);
});
test('actual Jest, Node, Python and browser test conventions are distinct from main code', () => {
  const paths = ['apps/backend/src/a.integration.spec.ts','apps/mobile/src/a.test.tsx','scripts/ci/a.test.mjs','scripts/ci/test_sonar_type_context.py','web/e2e/realtime-fixture.ts','apps/mobile/jest/native-mocks.js','.semgrep/tests/nexa-security.ts','tools/figma/nexa-library/test.mjs'];
  for (const path of paths) assert.equal(rows(path)[0][3], 'TEST');
  for (const path of ['apps/backend/src/a.ts','scripts/ci/sonar_type_context.py','scripts/ci/sonar_source_audit.py','apps/mobile/jest.config.js']) assert.equal(rows(path)[0][3], 'MAIN');
});
test('ambiguous tooling, fixtures and special Git entries remain visible for review', () => {
  for (const path of ['scripts/android-two-device-ui.py','scripts/test-socket.mjs','apps/backend/scripts/fixtures/x.json','ops/sql/a.sql']) assert.equal(rows(path)[0][3], 'REVIEW');
  assert.equal(inventory([entry('link.ts','120000')])[0][3], 'REVIEW');
  assert.equal(inventory([entry('module','160000')])[0][3], 'REVIEW');
  assert.equal(rows('README.md')[0][3], 'OTHER');
  assert.equal(rows('apps/backend/migrations/archive.test.ts')[0][3], 'MAIN');
  assert.equal(rows('apps/backend/migrations-extra/archive.test.ts')[0][3], 'TEST');
  assert.equal(rows('a.test.dir/file.ts')[0][3], 'MAIN');
});
test('snapshot is deterministic and partitions every tracked path exactly once', () => {
  const actual = rows('z.ts','a.test.ts','README.md','scripts/test-socket.mjs');
  assert.deepEqual(actual, rows('README.md','scripts/test-socket.mjs','z.ts','a.test.ts'));
  assert.deepEqual(summarize(actual).counts, {MAIN:1,TEST:1,REVIEW:1,OTHER:1});
  validateInventory(actual, actual);
  assert.deepEqual(rows('z.ts', 'A.ts', 'a.ts', 'é.ts').map(row => row[0]), ['A.ts', 'a.ts', 'z.ts', 'é.ts']);
});
test('rejects omission, unexpected paths, role drift and overlapping assignments', () => {
  const actual = rows('a.ts','b.test.ts');
  assert.throws(() => validateInventory(actual, actual.slice(0,1)), /added/);
  assert.throws(() => validateInventory(actual.slice(0,1), actual), /missing/);
  const wrong = actual.map(row => [...row]); wrong[0][3] = 'TEST';
  assert.throws(() => validateInventory(actual, wrong), /changed/);
  assert.throws(() => validateInventory(actual, [...actual, wrong[0]]), /duplicate/);
  assert.throws(() => validateInventory([...actual, actual[0]], actual), /duplicate/);
});
test('migration paths remain MAIN and immutable against recorded blob identity', () => {
  const path = 'apps/backend/migrations/0001_initial.sql';
  const expected = rows(path);
  assert.equal(expected[0][3], 'MAIN');
  assert.throws(() => validateInventory(inventory([entry(path,'100644','b'.repeat(40))]), expected), /changed/);
  assert.throws(() => validateInventory([], expected), /missing/);
});
