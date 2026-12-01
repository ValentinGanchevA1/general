'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseStagingTarget, inspectReadOnly } = require('./staging-bootstrap-preflight.cjs');

const ref = 'dvpgvchvackudnjyosag';
const direct = 'postgresql://postgres:dummy@db.' + ref + '.supabase.co:5432/postgres';
const pooler = 'postgresql://postgres.' + ref + ':dummy@aws-0-eu-west-1.pooler.supabase.com:5432/postgres';

test('only exact staging direct and session-pooler targets are allowed with verified TLS', () => {
  for (const raw of [direct, pooler]) {
    const config = parseStagingTarget(raw);
    assert.deepEqual(config.ssl, { rejectUnauthorized: true });
    assert.equal(config.options, '-c default_transaction_read_only=on');
    assert.equal(config.port, 5432);
  }
});

test('rejects production, wrong pooler role, transaction pooler, URL overrides and untrusted hosts', () => {
  for (const raw of [
    undefined, '', 'not a URL',
    direct.replace(ref, 'hmtwlkplyjbskljntdkl'),
    pooler.replace(ref, 'hmtwlkplyjbskljntdkl'),
    pooler.replace('postgres.' + ref, 'postgres'),
    direct.replace(':5432', ':6543'),
    direct + '?host=localhost',
    direct + '?sslmode=disable',
    direct + '#fragment',
    direct.replace('.supabase.co', '.supabase.co.invalid'),
    direct.replace('/postgres', '/other'),
    direct.replace(':dummy@', ':@'),
    direct.replace(':dummy@', ':du%00mmy@'),
    direct.replace(':dummy@', ':du%20mmy@'),
    direct.replace(':dummy@', ':du%09mmy@'),
    direct.replace('postgres:dummy', 'post%00gres:dummy'),
    direct.replace('postgres:dummy', 'post%20gres:dummy'),
    direct.replace(':dummy@', ':%ZZ@'),
    'postgresql://postgres:dummy@localhost/postgres',
  ]) assert.throws(() => parseStagingTarget(raw), /^Error: Rejected staging destination/);
});

const empty = {
  version_num: 170012, read_only: true, default_read_only: true,
  expected_database: true, public_relations: 0, public_routines: 0,
  tracker_exists: false, postgis: true, pgcrypto: true, citext: false,
  owner_public_default_grants: 0, auth_users: 0, storage_buckets: 0,
  storage_objects: 0, realtime_public_tables: 0,
};
function fakeClient(row, fail = false) {
  const calls = [];
  return {
    calls,
    async query(sql) {
      calls.push(sql);
      if (sql.trimStart().startsWith('SELECT')) {
        if (fail) throw new Error('mock query failed');
        return { rows: [row] };
      }
      return { rows: [] };
    },
  };
}

test('empty inventory is evidence only and never authorizes mutations', async () => {
  const client = fakeClient(empty);
  const report = await inspectReadOnly(client);
  assert.equal(report.candidateForReviewedBootstrap, true);
  assert.equal(report.extensions.citext, false);
  assert.equal(report.securityInventory.dataApiConfiguration, 'EXTERNAL_ATTESTATION_REQUIRED');
  assert.equal(report.securityInventory.implicitGlobalFunctionExecute, 'REVIEW_REQUIRED');
  assert.equal(report.disposition, 'EVIDENCE_ONLY_NOT_MIGRATION_OR_DEPLOY_AUTHORIZATION');
  assert.equal(client.calls.length, 3);
  assert.match(client.calls[0], /READ ONLY$/);
  assert.match(client.calls[1], /^\s*SELECT/);
  assert.equal(client.calls[2], 'ROLLBACK');
});

test('nonempty or incompatible inventory never qualifies', async () => {
  for (const patch of [
    { public_relations: 1 }, { public_routines: 1 }, { tracker_exists: true },
    { version_num: 160012 }, { postgis: false }, { pgcrypto: false },
    { owner_public_default_grants: 24 }, { auth_users: 1 }, { storage_buckets: 1 },
    { storage_objects: 1 }, { realtime_public_tables: 1 },
  ]) assert.equal((await inspectReadOnly(fakeClient({ ...empty, ...patch }))).candidateForReviewedBootstrap, false);
});

test('rejects invalid read-only evidence and rolls back even on inventory failure', async () => {
  for (const client of [
    fakeClient({ ...empty, read_only: false }),
    fakeClient({ ...empty, default_read_only: false }),
    fakeClient({ ...empty, expected_database: false }),
    fakeClient({ ...empty, owner_public_default_grants: undefined }),
    fakeClient({ ...empty, auth_users: -1 }),
    fakeClient(undefined),
    fakeClient(null),
    fakeClient(empty, true),
  ]) {
    await assert.rejects(inspectReadOnly(client));
    assert.equal(client.calls.at(-1), 'ROLLBACK');
  }
});
