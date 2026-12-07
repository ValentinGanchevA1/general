'use strict';

// Integration test: exclusively for the fresh GitHub-hosted PostGIS service.
// No default DATABASE_URL, no shared DB, no teardown of user data.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Client } = require('pg');
const { parseOptions, TARGET, MARKER } = require('./seed');

function invokeSeed(args) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'seed.js'), ...args], {
    env: { ...process.env, NEXUS_ALLOW_LOCAL_SEED: 'true' },
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.ifError(result.error);
  return result;
}

function successfulSeed(args) {
  const result = invokeSeed(args);
  assert.equal(result.status, 0, 'seed subprocess must succeed');
  return JSON.parse(result.stdout.trim());
}

test('real PostGIS: dry run, atomic rollback, 15 fixtures and repeat apply', { timeout: 180000 }, async () => {
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'CI-only integration test');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted', 'disposable hosted runner required');
  assert.equal(process.env.NEXUS_LOCAL_SEED_CI_DISPOSABLE, 'true', 'explicit disposable service required');

  const options = parseOptions({ ...process.env, NEXUS_ALLOW_LOCAL_SEED: 'true' }, ['--apply']);
  const client = new Client({ connectionString: options.connectionString, ssl: false, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rows: [identity] } = await client.query(
      "SELECT current_database() AS database, current_user AS role, session_user AS session_role, to_regclass('public.users') AS users_table, pg_catalog.shobj_description(oid, 'pg_database') AS marker FROM pg_catalog.pg_database WHERE datname = current_database()",
    );
    assert.equal(identity.database, TARGET);
    assert.equal(identity.role, TARGET);
    assert.equal(identity.session_role, TARGET);
    assert.equal(identity.users_table, null, 'must start with a fresh schema');
    assert.equal(identity.marker, null, 'service must not already be marked');
    await client.query("COMMENT ON DATABASE g88_qa_seed IS 'nexus-local-qa-seeder-v2'");
    const { rows: [marked] } = await client.query("SELECT pg_catalog.shobj_description(oid, 'pg_database') AS marker FROM pg_catalog.pg_database WHERE datname = current_database()");
    assert.equal(marked.marker, MARKER);

    // Reuse the production migration runner with this verified client, not its
    // CLI or generic environment-based connection resolver.
    const { run } = require('./migrate');
    const { rows: [version] } = await client.query("SELECT current_setting('server_version_num')::integer AS n");
    assert.equal(Math.floor(version.n / 10000), 17);
    await run(client);
    const expected = require('node:fs').readdirSync(path.join(__dirname, '../migrations')).filter(name => name.endsWith('.sql')).sort();
    const { rows: migrations } = await client.query('SELECT filename FROM public.schema_migrations ORDER BY filename');
    assert.equal(expected.length, 74);
    assert.deepEqual(migrations.map(row => row.filename), expected);
    assert.deepEqual(successfulSeed([]), { mode: 'dry-run', existing: 0, pending: 15, inserted: 0 });

    // Force the second fixture to fail after the first insert succeeds.
    await client.query("ALTER TABLE public.users ADD CONSTRAINT qa_seed_test_failure CHECK (email <> 'sam.chen@mock.g88.dev')");
    const failed = invokeSeed(['--apply']);
    assert.equal(failed.status, 1, 'injected constraint must reject the transaction');
    const { rows: [rolledBack] } = await client.query('SELECT count(*)::int AS users FROM public.users');
    assert.equal(rolledBack.users, 0, 'first insert must also roll back');
    await client.query('ALTER TABLE public.users DROP CONSTRAINT qa_seed_test_failure');

    assert.deepEqual(successfulSeed(['--apply']), { mode: 'apply', existing: 0, pending: 15, inserted: 15 });
    const { rows: [counts] } = await client.query(
      "SELECT count(*)::int AS users, count(*) FILTER (WHERE date_of_birth IS NOT NULL AND visibility = 'public')::int AS adult, count(*) FILTER (WHERE date_of_birth IS NULL AND visibility = 'private')::int AS missing_dob, count(*) FILTER (WHERE location IS NOT NULL AND location_h3_r10 IS NOT NULL AND avatar_url IS NULL)::int AS geo FROM public.users",
    );
    assert.deepEqual(counts, { users: 15, adult: 14, missing_dob: 1, geo: 15 });
    const { rows: [terms] } = await client.query('SELECT count(*)::int AS accepted FROM public.user_ugc_terms_acceptances');
    assert.equal(terms.accepted, 0, 'do not fabricate acceptance');
    const { rows: [alex] } = await client.query("SELECT password_hash FROM public.users WHERE email = 'alex.rivera@mock.g88.dev'");
    assert.equal(await require('bcrypt').compare(options.password, alex.password_hash), true);
    assert.deepEqual(successfulSeed(['--apply']), { mode: 'apply', existing: 15, pending: 0, inserted: 0 });
    assert.deepEqual(successfulSeed([]), { mode: 'dry-run', existing: 15, pending: 0, inserted: 0 });
  } finally {
    await client.end();
  }
});
