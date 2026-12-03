'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { run } = require('./migrate.js');

const migrations = join(__dirname, '..', 'migrations');
const outboxMigration = '0077_account_cleanup_outbox.sql';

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

async function verifyOutboxUpgrade(client) {
  // The caller establishes the loopback destination and restricted CI login.
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL, '1');

  const files = readdirSync(migrations).filter(file => file.endsWith('.sql')).sort();
  assert.equal(files.length, 72);
  assert.equal(files.at(-1), outboxMigration);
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
  assert.deepEqual(baseline.map(row => row.filename), files.slice(0, -1));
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
    let faultReached = false;
    await assert.rejects(run({
      async query(sql, params) {
        const result = await client.query(sql, params);
        if (sql.startsWith('INSERT INTO public.schema_migrations') && params?.[0] === outboxMigration) {
          // Force a real PostgreSQL error after the DDL and tracker write but before COMMIT.
          assert.deepEqual(await outboxInventory(client), present);
          assert.deepEqual((await tracker(client)).map(row => row.filename), files);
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
    assert.deepEqual(committed.slice(0, -1), baseline);
    assert.deepEqual(await outboxInventory(client), present);
    assert.deepEqual(await fixture(), expectedFixture);

    await run(client);
    assert.deepEqual(await tracker(client), committed);
    assert.deepEqual(await fixture(), expectedFixture);
    process.stdout.write(JSON.stringify({
      stagingOutboxUpgrade: true,
      baselineMigrations: baseline.length,
      finalMigrations: committed.length,
      ddlAndTrackerRollbackVerified: true,
      preexistingAccountPreserved: true,
      retryAndRerunVerified: true,
      disposition: 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',
    }) + '\n');
  } finally {
    await client.query('DELETE FROM public.users WHERE id = $1', [userId]);
  }
}

module.exports = { verifyOutboxUpgrade };
