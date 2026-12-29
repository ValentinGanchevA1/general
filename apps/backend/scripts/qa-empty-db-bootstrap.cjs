'use strict';

/**
 * Disposable-only bootstrap smoke test for the current source-controlled
 * migration set. It refuses all remote database targets before opening a
 * connection. This is not a staging restore, production attestation, or
 * migration-history reconciliation.
 */
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Client } = require('pg');
const { run } = require('./migrate.js');

function assertDisposableTarget(raw) {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error('DATABASE_URL is required for the disposable migration smoke test');
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('DATABASE_URL is malformed (value redacted)');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.search !== '' ||
    url.hash !== '' ||
    !['127.0.0.1', 'localhost'].includes(url.hostname) ||
    (url.port || '5432') !== '5432' ||
    url.username !== 'nexa_qa' ||
    database !== 'nexa_qa_bootstrap'
  ) {
    throw new Error('Refusing non-disposable database target (connection details redacted)');
  }
  return true;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  assertDisposableTarget(databaseUrl);

  const migrationDirectory = path.join(__dirname, '..', 'migrations');
  const expected = fs.readdirSync(migrationDirectory)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  const client = new Client({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 8000,
    query_timeout: 30000,
  });

  try {
    await client.connect();
    const inf10 = process.env.NEXUS_INF10_CLEAN_BOOTSTRAP === '1';
    if (inf10) {
      assert.equal(process.env.GITHUB_ACTIONS,'true');
      assert.equal(expected.length,74);
      const {rows:[fresh]}=await client.query(
        "SELECT current_database() AS db,session_user::text AS login,current_setting('server_version_num')::int/10000 AS major," +
        "to_regclass('public.schema_migrations') IS NULL AND to_regclass('public.users') IS NULL AS empty");
      assert.deepEqual(fresh,{db:'nexa_qa_bootstrap',login:'nexa_qa',major:17,empty:true});
    }
    await run(client);
    if (inf10) {
      const tracker = async()=> (await client.query('SELECT filename,applied_at::text FROM public.schema_migrations ORDER BY filename')).rows;
      const before = await tracker();
      assert.deepEqual(before.map(r=>r.filename),expected);
      const inventory = async()=> (await client.query(
        "SELECT p.oid::text AS oid,p.proname AS name,p.proconfig AS config,p.prosecdef AS definer,pg_get_functiondef(p.oid) AS definition " +
        "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN " +
        "('clear_event_attendee_pulse_share_on_non_going','enforce_event_review_update','g88_slugify','queue_posthog_subject_deletion','sync_dm_conversation_members') ORDER BY p.proname")).rows;
      const functions = await inventory();
      assert.equal(functions.length,5);
      assert.ok(functions.every(r=>!r.definer&&JSON.stringify(r.config)===JSON.stringify(['search_path=pg_catalog, pg_temp'])));
      const {rows:[trigger]}=await client.query(
        "SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('clear_event_attendee_pulse_share_on_non_going','enforce_event_review_update','queue_posthog_subject_deletion','sync_dm_conversation_members') AND NOT t.tgisinternal");
      assert.equal(trigger.n,4);
      const {rows:[slug]}=await client.query("SELECT public.g88_slugify('  QA -- Test! ') AS slug");
      assert.equal(slug.slug,'qa-test');
      await run(client);
      assert.deepEqual(await tracker(),before);
      assert.deepEqual(await inventory(),functions);
    }

    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      const identity = await client.query(
        "SELECT current_setting('server_version_num')::integer AS version_num, " +
        "current_setting('transaction_read_only') AS read_only",
      );
      const versionNum = identity.rows[0]?.version_num;
      if (!Number.isInteger(versionNum) || Math.floor(versionNum / 10000) !== 17) {
        throw new Error('Disposable bootstrap did not run on PostgreSQL 17');
      }
      if (identity.rows[0]?.read_only !== 'on') {
        throw new Error('Verification transaction is not read-only');
      }

      const tracker = await client.query(
        'SELECT filename FROM public.schema_migrations ORDER BY filename',
      );
      const actual = tracker.rows.map((row) => row.filename);
      if (
        actual.length !== expected.length ||
        new Set(actual).size !== actual.length ||
        actual.some((filename, index) => filename !== expected[index])
      ) {
        throw new Error('Applied migration tracker differs from the source-controlled migration set');
      }

      const required = await client.query(
        `SELECT
           to_regclass('public.users') IS NOT NULL AS users_exists,
           to_regclass('public.events') IS NOT NULL AS events_exists,
           to_regclass('public.listings') IS NOT NULL AS listings_exists,
           to_regclass('public.conversations') IS NOT NULL AS conversations_exists,
           to_regclass('public.messages') IS NOT NULL AS messages_exists,
           to_regclass('public.device_tokens') IS NOT NULL AS device_tokens_exists,
           to_regclass('public.v_discoverable_entity') IS NOT NULL AS discovery_view_exists,
           to_regclass('public.schema_migrations') IS NOT NULL AS tracker_exists,
           EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AS postgis_exists,
           EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'citext') AS citext_exists,
           EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') AS pgcrypto_exists`,
      );
      const row = required.rows[0];
      if (!row?.users_exists || !row?.events_exists || !row?.listings_exists ||
          !row?.conversations_exists || !row?.messages_exists || !row?.device_tokens_exists ||
          !row?.discovery_view_exists || !row?.tracker_exists ||
          !row?.postgis_exists || !row?.citext_exists || !row?.pgcrypto_exists) {
        throw new Error('Required fresh-schema objects or extensions are missing');
      }

      process.stdout.write(JSON.stringify({
        postgresMajor: 17,
        sourceMigrationFileCount: expected.length,
        appliedMigrationCount: actual.length,
        migrationNamesMatch: true,
        requiredCoreSchemaObjects: true,
        requiredExtensionsPresent: true,
        disposableTargetOnly: true,
        ...(inf10 ? { gate:'INF-10',path:'clean-0-to-74',functionsPinned:5,triggerBindingsVerified:4,rerunTrackerAndDefinitionsUnchanged:true,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION' } : {}),
      }, null, 2) + '\n');
    } finally {
      await client.query('ROLLBACK');
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (require.main === module) {
  main().catch((error) => {
    // Do not print a connection string or any environment values.
    process.stderr.write(`Disposable PostgreSQL migration bootstrap failed: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { assertDisposableTarget };
