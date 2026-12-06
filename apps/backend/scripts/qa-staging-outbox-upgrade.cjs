'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { run } = require('./migrate.js');

const migrations = join(__dirname, '..', 'migrations');
const outboxMigration = '0077_account_cleanup_outbox.sql';
const followupMigration = '0079_user_ugc_terms_acceptances.sql';
const capabilityMigration = '0080_account_deletion_capability.sql';

async function tracker(client) {
  const { rows } = await client.query(
    'SELECT filename, applied_at::text FROM public.schema_migrations ORDER BY filename',
  );
  return rows;
}

async function outboxInventory(client) {
  const { rows: [row] } = await client.query(`
    SELECT to_regclass('public.account_cleanup_outbox') IS NOT NULL AS outbox,
           to_regclass('public.account_cleanup_due_idx') IS NOT NULL AS due_index,
           to_regclass('public.account_cleanup_lease_idx') IS NOT NULL AS lease_index,
           to_regprocedure('public.claim_account_cleanup()') IS NOT NULL AS claim,
           to_regprocedure('public.finish_account_cleanup(uuid,uuid,boolean)') IS NOT NULL AS finish,
           to_regprocedure('public.reap_account_cleanup()') IS NOT NULL AS reap
  `);
  assert.ok(row);
  return Object.values(row);
}

function disposablePostgresCommand(args, options) {
  const container = process.env.NEXUS_QA_POSTGRES_CONTAINER;
  assert.match(container ?? '', /^[0-9a-f]{64}$/, 'Expected the disposable PostgreSQL service container ID');
  return execFileSync('/usr/bin/docker', ['exec', '-i', container, ...args], {
    timeout: 60_000, maxBuffer: 32 * 1024 * 1024, ...options,
  });
}

async function verifyRestoredBaseline(archive, connect, baseline, expectedAccount, absent, present) {
  disposablePostgresCommand(['createdb', '-U', 'nexa_qa', '--template=template0', 'nexa_qa_recovery']);
  try {
    disposablePostgresCommand(
      ['pg_restore', '-U', 'nexa_qa', '--exit-on-error', '--single-transaction', '-d', 'nexa_qa_recovery'],
      { input: archive },
    );
    const restored = connect();
    try {
      await restored.connect();
      const { rows: [identity] } = await restored.query('SELECT current_database() AS db, current_user::text AS role');
      assert.deepEqual(identity, { db: 'nexa_qa_recovery', role: 'nexus_staging_migrator' });
      await restored.query('SET search_path TO public, extensions, pg_catalog');
      assert.deepEqual(await tracker(restored), baseline);
      assert.deepEqual(await outboxInventory(restored), absent);
      const account = async () => (await restored.query(
        'SELECT id, email, display_name FROM public.users WHERE id = $1', [expectedAccount[0].id],
      )).rows;
      assert.deepEqual(await account(), expectedAccount);

      await run(restored);
      const replayed = await tracker(restored);
      assert.deepEqual(replayed.slice(0, baseline.length), baseline);
      assert.deepEqual(replayed.slice(baseline.length).map(row => row.filename), [outboxMigration, followupMigration, capabilityMigration]);
      assert.deepEqual(await outboxInventory(restored), present);
      assert.deepEqual(await account(), expectedAccount);
    } finally {
      await restored.end();
    }
  } finally {
    disposablePostgresCommand(['dropdb', '-U', 'nexa_qa', 'nexa_qa_recovery']);
  }
}

async function verifyOutboxUpgrade(client, connectRecovery) {
  // The caller establishes the loopback destination and restricted CI login.
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL, '1');

  const files = readdirSync(migrations).filter(file => file.endsWith('.sql')).sort();
  assert.equal(files.length, 74);
  assert.deepEqual(files.slice(-3), [outboxMigration, followupMigration, capabilityMigration]);
  const baselineFiles = files.slice(0, -3);
  const outboxFiles = files.slice(0, -2);
  const migrationSql = readFileSync(join(migrations, outboxMigration), 'utf8');
  const stopAtBaseline = new Error('Disposable upgrade baseline reached');
  await assert.rejects(run({
    query(sql, params) {
      if (sql === migrationSql) throw stopAtBaseline;
      return client.query(sql, params);
    },
  }), error => error === stopAtBaseline);

  const baseline = await tracker(client);
  const absent = [false, false, false, false, false, false];
  const present = [true, true, true, true, true, true];
  assert.deepEqual(baseline.map(row => row.filename), baselineFiles);
  assert.deepEqual(await outboxInventory(client), absent);

  const userId = randomUUID();
  const email = 'qa-outbox-upgrade-' + userId + '@example.invalid';
  const displayName = 'QA existing account';
  await client.query(
    "INSERT INTO public.users (id, email, display_name, visibility, date_of_birth) VALUES ($1, $2, $3, 'private', '1990-01-01')",
    [userId, email, displayName],
  );
  const fixture = async () => (await client.query(
    'SELECT id, email, display_name FROM public.users WHERE id = $1', [userId],
  )).rows;
  const expectedFixture = [{ id: userId, email, display_name: displayName }];

  try {
    const archive = disposablePostgresCommand(
      ['pg_dump', '-U', 'nexa_qa', '--format=custom', '--dbname=nexa_qa_bootstrap'],
    );
    assert.equal(archive.subarray(0, 5).toString('ascii'), 'PGDMP');
    let faultReached = false;
    await assert.rejects(run({
      async query(sql, params) {
        const result = await client.query(sql, params);
        if (sql.startsWith('INSERT INTO public.schema_migrations') && params?.[0] === outboxMigration) {
          // Force a real PostgreSQL error after the DDL and tracker write but before COMMIT.
          assert.deepEqual(await outboxInventory(client), present);
          assert.deepEqual((await tracker(client)).map(row => row.filename), outboxFiles);
          faultReached = true;
          await client.query('SELECT 1 / 0');
        }
        return result;
      },
    }), { code: '22012' });
    assert.equal(faultReached, true);
    assert.deepEqual(await tracker(client), baseline);
    assert.deepEqual(await outboxInventory(client), absent);
    assert.deepEqual(await fixture(), expectedFixture);

    await run(client);
    const committed = await tracker(client);
    assert.deepEqual(committed.map(row => row.filename), files);
    assert.deepEqual(committed.slice(0, baseline.length), baseline);
    assert.deepEqual(await outboxInventory(client), present);
    assert.deepEqual(await fixture(), expectedFixture);

    await run(client);
    assert.deepEqual(await tracker(client), committed);
    assert.deepEqual(await fixture(), expectedFixture);
    await verifyRestoredBaseline(archive, connectRecovery, baseline, expectedFixture, absent, present);
    assert.deepEqual(await tracker(client), committed);
    assert.deepEqual(await outboxInventory(client), present);
    assert.deepEqual(await fixture(), expectedFixture);
    process.stdout.write(JSON.stringify({
      stagingOutboxUpgrade: true,
      baselineMigrations: baseline.length,
      finalMigrations: committed.length,
      ddlAndTrackerRollbackVerified: true,
      preexistingAccountPreserved: true,
      retryAndRerunVerified: true,
      postCommitRestoreAndReplayVerified: true,
      disposition: 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',
    }) + '\n');
  } finally {
    await client.query('DELETE FROM public.users WHERE id = $1', [userId]);
  }
}

module.exports = { verifyOutboxUpgrade };
