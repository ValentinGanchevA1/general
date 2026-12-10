'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fixtureConfig } = require('./qa-phase-ii8-story-acl-rehearsal.cjs');
const env = {
  NEXUS_II8_DISPOSABLE_ROLE_REHEARSAL: '1',
  NEXUS_II8_DISPOSABLE_MARKER: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  NEXUS_II8_DISPOSABLE_PASSWORD: 'qa-ii8-' + 'a'.repeat(32),
};
test('fixed loopback target ignores inherited DATABASE_URL', () => {
  const result = fixtureConfig({ ...env, DATABASE_URL: 'postgresql://unexpected.invalid/production' });
  assert.equal(result.connection.host, '127.0.0.1');
  assert.equal(result.connection.port, 5432);
  assert.equal(result.connection.database, 'nexa_qa_bootstrap');
  assert.equal(result.connection.user, 'nexa_qa');
});
for (const override of [
  { NEXUS_II8_DISPOSABLE_ROLE_REHEARSAL: undefined },
  { NEXUS_II8_DISPOSABLE_MARKER: 'invalid' },
  { NEXUS_II8_DISPOSABLE_PASSWORD: 'not-a-fixture' },
  { PGHOST: 'unexpected.invalid' },
  { PGOPTIONS: 'unexpected' },
]) {
  test('rejects unsafe fixture configuration: ' + Object.keys(override)[0], () => {
    assert.throws(() => fixtureConfig({ ...env, ...override }));
  });
}
