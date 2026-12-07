'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseOptions, planExisting, seedTransaction, FIXTURES, TARGET, MARKER } = require('./seed');

const env = {
  NEXUS_LOCAL_SEED_DATABASE_URL: 'postgresql://g88_qa_seed:example@127.0.0.1:5433/g88_qa_seed',
  NEXUS_LOCAL_SEED_PASSWORD: 'local-fixture-example-only',
  NEXUS_ALLOW_LOCAL_SEED: 'true',
};

test('defaults to dry-run and never falls back to DATABASE_URL', () => {
  assert.equal(parseOptions(env, []).apply, false);
  assert.throws(() => parseOptions({ DATABASE_URL: env.NEXUS_LOCAL_SEED_DATABASE_URL }, []));
});

test('rejects production, wrong database/role/host/port, URL options and missing opt-in', () => {
  for (const url of [
    'postgresql://g88:example@127.0.0.1:5433/g88',
    'postgresql://g88_qa_seed:example@db.example.org:5433/g88_qa_seed',
    'postgresql://g88_qa_seed:example@127.0.0.1:5432/g88_qa_seed',
    'postgresql://g88_qa_seed:example@127.0.0.1:5433/g88_qa_seed?host=remote',
    'postgresql://other:example@127.0.0.1:5433/g88_qa_seed',
  ]) {
    assert.throws(() => parseOptions({ ...env, NEXUS_LOCAL_SEED_DATABASE_URL: url }, ['--apply']));
  }
  assert.throws(() => parseOptions({ ...env, NODE_ENV: 'production' }, ['--apply']));
  assert.throws(() => parseOptions({ ...env, NEXUS_ALLOW_LOCAL_SEED: 'false' }, ['--apply']));
  assert.throws(() => parseOptions({ ...env, NEXUS_LOCAL_SEED_PASSWORD: 'short' }, ['--apply']));
  assert.throws(() => parseOptions(env, ['--unexpected']));
});

test('stable fixtures, no overwriting, refuse all nonfixture identities', () => {
  assert.equal(FIXTURES.length, 15);
  assert.equal(new Set(FIXTURES.map((f) => f.id)).size, 15);
  assert.equal(FIXTURES.filter((f) => f.dob === null).length, 1);
  assert.equal(planExisting(FIXTURES).length, 0);
  assert.equal(planExisting(FIXTURES.slice(0, 2)).length, 13);
  assert.throws(() => planExisting([{ id: 'existing-real-user', email: 'real@example.com' }]));
  assert.throws(() => planExisting([{ id: FIXTURES[0].id, email: 'other@example.com' }]));
  assert.throws(() => planExisting([{ id: 'wrong-id', email: FIXTURES[0].email }]));
});

function fakeClient({ rows = [], marker = MARKER } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql) {
      calls.push(sql);
      if (sql.includes('current_database()')) {
        return { rows: [{ database: TARGET, role: TARGET, session_role: TARGET, marker }] };
      }
      if (sql.startsWith('SELECT id::text')) return { rows };
      return { rows: [] };
    },
  };
}

test('dry-run is read only and never hashes or inserts', async () => {
  const client = fakeClient();
  const fail = () => { throw new Error('unexpected write'); };
  const result = await seedTransaction(client, parseOptions(env, []), { hashPassword: fail, insertFixture: fail });
  assert.deepEqual(result, { existing: 0, pending: 15, inserted: 0 });
  assert.equal(client.calls[0], 'BEGIN READ ONLY');
  assert.equal(client.calls.at(-1), 'ROLLBACK');
  assert.equal(client.calls.some((sql) => sql.startsWith('LOCK')), false);
});

test('apply rolls back on marker or existing user mismatch before any insert', async () => {
  for (const client of [fakeClient({ marker: null }), fakeClient({ rows: [{ id: 'real', email: 'real@example.com' }] })]) {
    const fail = () => assert.fail('unexpected write');
    await assert.rejects(seedTransaction(client, parseOptions(env, ['--apply']), { hashPassword: fail, insertFixture: fail }));
    assert.equal(client.calls.at(-1), 'ROLLBACK');
    assert.equal(client.calls.includes('COMMIT'), false);
  }
});

test('apply inserts missing fixtures, commits once, and leaves existing rows alone', async () => {
  const client = fakeClient({ rows: FIXTURES.slice(0, 2) });
  const inserted = [];
  const result = await seedTransaction(client, parseOptions(env, ['--apply']), {
    hashPassword: async () => 'fake-hash',
    insertFixture: async (_client, fixture) => { inserted.push(fixture.id); },
  });
  assert.deepEqual(inserted, FIXTURES.slice(2).map((f) => f.id));
  assert.deepEqual(result, { existing: 2, pending: 13, inserted: 13 });
  assert.equal(client.calls.at(-1), 'COMMIT');
  assert.equal(client.calls.some((sql) => /DELETE|TRUNCATE|UPDATE/.test(sql)), false);
});

test('apply failure during insertion rolls back instead of committing', async () => {
  const client = fakeClient();
  let inserts = 0;
  await assert.rejects(seedTransaction(client, parseOptions(env, ['--apply']), {
    hashPassword: async () => 'fake-hash',
    insertFixture: async () => { if (++inserts === 2) throw new Error('simulated insert failure'); },
  }));
  assert.equal(inserts, 2);
  assert.equal(client.calls.at(-1), 'ROLLBACK');
  assert.equal(client.calls.includes('COMMIT'), false);
});

test('CI Docker uses absolute executable, local socket and minimal environment', () => {
  const { docker } = require('./seed-ci-runner.cjs');
  const { randomBytes } = require('node:crypto');
  const credential = randomBytes(32).toString('hex');
  const calls = [];
  const fakeSpawn = (file, args, options) => {
    calls.push({ file, args, options });
    return { status: 0 };
  };
  docker(['run', '--env', 'POSTGRES_PASSWORD'], { databaseCredential: credential }, fakeSpawn);
  docker(['rm', '-f', 'fixture-container'], { timeout: 15000 }, fakeSpawn);
  for (const call of calls) {
    assert.equal(call.file, '/usr/bin/docker');
    assert.equal(call.args[0], '--host=unix:///var/run/docker.sock');
    assert.equal(call.options.env.PATH, '/usr/bin:/bin');
    assert.equal(call.args.some((arg) => arg.includes(credential)), false);
  }
  assert.deepEqual(calls[0].options.env, { PATH: '/usr/bin:/bin', POSTGRES_PASSWORD: credential });
  assert.deepEqual(calls[1].options.env, { PATH: '/usr/bin:/bin' });
  assert.equal(calls[1].options.timeout, 15000);
});

test('rejects URL fragments, encoded alternate hosts, missing credentials and oversized fixture passwords', () => {
  for (const url of [
    env.NEXUS_LOCAL_SEED_DATABASE_URL + '#fragment',
    'postgresql://g88_qa_seed:example@localhost:5433/g88_qa_seed',
    'postgresql://g88_qa_seed@127.0.0.1:5433/g88_qa_seed',
    'postgresql://g88_qa_seed:example@127.0.0.1:5433/g88_qa_seed?sslmode=disable',
  ]) assert.throws(() => parseOptions({ ...env, NEXUS_LOCAL_SEED_DATABASE_URL: url }, []));
  assert.throws(() => parseOptions({ ...env, NEXUS_LOCAL_SEED_PASSWORD: 'é'.repeat(37) }, ['--apply']));
  assert.throws(() => parseOptions({ ...env, NODE_ENV: ' Production ' }, []));
});

test('rejects duplicate fixture identity and rolls back if target role differs', async () => {
  assert.throws(() => planExisting([FIXTURES[0], FIXTURES[0]]));
  const client = fakeClient();
  const original = client.query.bind(client);
  client.query = async (sql) => {
    const result = await original(sql);
    if (sql.includes('current_database()')) result.rows[0].session_role = 'other-role';
    return result;
  };
  const fail = () => assert.fail('unexpected write');
  await assert.rejects(seedTransaction(client, parseOptions(env, ['--apply']), { hashPassword: fail, insertFixture: fail }));
  assert.equal(client.calls.at(-1), 'ROLLBACK');
  assert.equal(client.calls.some(sql => sql.startsWith('LOCK')), false);
});
