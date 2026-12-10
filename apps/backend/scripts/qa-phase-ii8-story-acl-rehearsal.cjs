'use strict';

// Disposable PG17/PostGIS only. All fixture DDL, grants and data roll back.
// SET LOCAL ROLE is a capability-semantic test, not login/TLS attestation.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { verifyInventory } = require('./qa-phase-ii8-migration-integrity.cjs');
const review = require('./qa-phase-ii8-migration-manifest.json');

const owner = 'nexus_story_cleanup_owner';
const api = 'nexus_qa_ii8_story_api';
const worker = 'nexus_qa_story_cleanup_worker';
const roles = [owner, api, worker];
const functions = [
  'story_cleanup_object_key(uuid,text)', 'assert_story_cleanup_owner()',
  'register_story_storage()', 'enqueue_story_storage_cleanup()',
  'claim_story_storage_cleanup()', 'finish_story_storage_cleanup(uuid,uuid,boolean)',
  'reap_story_storage_cleanup()',
];
const capabilities = functions.slice(4);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fixtureConfig(env) {
  assert.equal(env.NEXUS_II8_DISPOSABLE_ROLE_REHEARSAL, '1');
  assert.match(env.NEXUS_II8_DISPOSABLE_MARKER ?? '', uuid);
  assert.ok(/^qa-ii8-[a-f0-9]{32,64}$/.test(env.NEXUS_II8_DISPOSABLE_PASSWORD ?? ''), 'Synthetic fixture password required');
  assert.ok(!Object.keys(env).some(key => /^PG[A-Z_]/.test(key)), 'Ambient PG configuration forbidden');
  return {
    marker: env.NEXUS_II8_DISPOSABLE_MARKER,
    connection: {
      host: '127.0.0.1', port: 5432, database: 'nexa_qa_bootstrap',
      user: 'nexa_qa', password: env.NEXUS_II8_DISPOSABLE_PASSWORD,
      ssl: false, options: '', application_name: 'nexus-ii8-story-acl-disposable',
      connectionTimeoutMillis: 5000, query_timeout: 15000,
    },
  };
}

async function preflight(client, marker) {
  const { rows: [identity] } = await client.query(`
    SELECT current_database() AS db, session_user::text AS login, current_user::text AS effective,
      current_setting('server_version_num')::int/10000 AS major, inet_server_addr() IS NOT NULL AS tcp,
      (SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS admin,
      EXISTS(SELECT 1 FROM pg_extension WHERE extname='postgis') AS postgis,
      to_regclass('qa_phase_ii8.fixture_identity') IS NOT NULL AS marker_exists
  `);
  assert.deepEqual(identity, { db: 'nexa_qa_bootstrap', login: 'nexa_qa', effective: 'nexa_qa',
    major: 17, tcp: true, admin: true, postgis: true, marker_exists: true });
  const marked = await client.query('SELECT token::text, purpose FROM qa_phase_ii8.fixture_identity');
  assert.deepEqual(marked.rows, [{ token: marker, purpose: 'PHASE_II8_DISPOSABLE_ONLY' }]);
  const ledger = await client.query('SELECT filename, applied_at::text FROM public.schema_migrations ORDER BY filename');
  assert.deepEqual(ledger.rows.map(row => row.filename), review.migrations.map(entry => entry.filename));
  await assertEmpty(client);
  return ledger.rows;
}

async function assertEmpty(client) {
  const { rows: [row] } = await client.query(`
    SELECT (SELECT count(*)::int FROM public.users) AS users,
      (SELECT count(*)::int FROM public.stories) AS stories,
      (SELECT count(*)::int FROM public.story_storage_cleanup_outbox) AS story_jobs,
      (SELECT count(*)::int FROM public.account_cleanup_outbox) AS account_jobs,
      (SELECT count(*)::int FROM public.analytics_external_deletion_requests) AS analytics_jobs,
      (SELECT count(*)::int FROM pg_roles WHERE rolname=ANY($1::text[])) AS fixture_roles
  `, [roles]);
  assert.deepEqual(row, { users: 0, stories: 0, story_jobs: 0, account_jobs: 0, analytics_jobs: 0, fixture_roles: 0 });
}

async function scopedQuery(client, role, sql, parameters = []) {
  assert.ok(role === null || roles.includes(role));
  await client.query('SAVEPOINT ii8_operation');
  try {
    if (role !== null) await client.query('SET LOCAL ROLE ' + role);
    const result = await client.query(sql, parameters);
    if (role !== null) await client.query('RESET ROLE');
    await client.query('RELEASE SAVEPOINT ii8_operation');
    return result;
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT ii8_operation');
    await client.query('RELEASE SAVEPOINT ii8_operation');
    throw error;
  }
}

async function provision(client) {
  for (const role of roles) {
    await client.query('CREATE ROLE ' + role + ' NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
    await client.query('GRANT USAGE ON SCHEMA public TO ' + role);
  }
  // These fixture-only restrictions also roll back. Never modify a managed default ACL.
  await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await client.query('REVOKE CREATE,TEMPORARY ON DATABASE nexa_qa_bootstrap FROM PUBLIC');
  const { rows: [extension] } = await client.query("SELECT n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='postgis'");
  assert.ok(['public', 'extensions'].includes(extension?.schema));
  if (extension.schema === 'extensions') {
    await client.query('REVOKE CREATE ON SCHEMA extensions FROM PUBLIC');
    await client.query('GRANT USAGE ON SCHEMA extensions TO ' + api);
  }
  await client.query('GRANT SELECT(media_url,deleted_at) ON public.stories TO ' + owner);
  await client.query('GRANT SELECT(id,author_id,media_url,object_key,status,attempts,next_attempt_at,lease_token,lease_until,completed_at) ON public.story_storage_cleanup_outbox TO ' + owner);
  await client.query('GRANT INSERT(author_id,media_url,object_key,status), UPDATE(status,attempts,next_attempt_at,lease_token,lease_until,completed_at) ON public.story_storage_cleanup_outbox TO ' + owner);
  for (const fn of functions) await client.query('ALTER FUNCTION public.' + fn + ' OWNER TO ' + owner);
  for (const fn of capabilities) await client.query('GRANT EXECUTE ON FUNCTION public.' + fn + ' TO ' + worker);

  await client.query('GRANT SELECT(id,author_id,media_url,deleted_at,expires_at), UPDATE(deleted_at) ON public.stories TO ' + api);
  await client.query('GRANT INSERT(id,author_id,media_url,media_type,location,location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,location_h3_r8,location_h3_r9,location_h3_r10,approx_lat,approx_lng,expires_at) ON public.stories TO ' + api);

  const { rows } = await client.query(`
    SELECT p.oid::regprocedure::text AS routine, p.prosecdef AS definer,
      o.rolname AS owner_name,
      has_function_privilege($1,p.oid,'EXECUTE') AS worker_execute,
      has_function_privilege($2,p.oid,'EXECUTE') AS api_execute,
      EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute
    FROM pg_proc p JOIN pg_roles o ON o.oid=p.proowner
    WHERE p.oid=ANY($3::regprocedure[])
  `, [worker, api, functions.map(fn => 'public.' + fn)]);
  assert.equal(rows.length, 7);
  for (const row of rows) {
    assert.equal(row.owner_name, owner);
    assert.equal(row.api_execute, false);
    assert.equal(row.public_execute, false);
    assert.equal(row.worker_execute, capabilities.some(fn => row.routine.endsWith(fn)));
  }
  // No direct worker access, including column grants. Full all-schema, real-login
  // attestation remains a separate ACL-R09/R13 acceptance gate.
  const { rows: [acl] } = await client.query(`
    SELECT NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
        AND (has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
          OR has_any_column_privilege($1,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) AS no_tables,
      NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='S' AND has_sequence_privilege($1,c.oid,'USAGE,SELECT,UPDATE')) AS no_sequences,
      NOT has_database_privilege($1,current_database(),'CREATE,TEMP') AS no_database_create
  `, [worker]);
  assert.deepEqual(acl, { no_tables: true, no_sequences: true, no_database_create: true });
}

async function exercise(client) {
  let checks = 0;
  const query = (role, sql, args) => scopedQuery(client, role, sql, args);
  const admin = (sql, args) => query(null, sql, args);
  const deny = async (role, sql, code, args = []) => {
    await assert.rejects(query(role, sql, args), { code });
    checks++;
  };
  const author = randomUUID();
  await admin("INSERT INTO public.users(id,email,password_hash,display_name,visibility,date_of_birth) VALUES($1,$2,'synthetic-only','QA fixture','private','1990-01-01')", [author, author + '@example.invalid']);
  const url = name => 'https://fixture-bucket.s3.eu-north-1.amazonaws.com/stories/' + author + '/' + name + '.mp4';
  const insertSql = `INSERT INTO public.stories(id,author_id,media_url,media_type,location,
    location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,location_h3_r8,location_h3_r9,location_h3_r10,
    approx_lat,approx_lng,expires_at)
    VALUES($1,$2,$3,'video','SRID=4326;POINT(0 0)',$4,$5,$6,$7,$8,$9,$10,0,0,NOW()+interval '1 hour')`;
  const { latLngToCell } = require('h3-js');
  const cells = Array.from({ length: 7 }, (_, index) => latLngToCell(0, 0, index + 4));
  const args = (id, media) => [id, author, media, ...cells];
  const story = randomUUID(), media = url('first');
  // Locked owner guard must reject before any activation.
  await deny(null, insertSql, '42501', args(story, media));
  await provision(client);
  const { rows: [job] } = await (async () => {
    await query(api, insertSql, args(story, media));
    return admin('SELECT id,status FROM public.story_storage_cleanup_outbox WHERE media_url=$1', [media]);
  })();
  assert.equal(job.status, 'live');
  checks++;
  await deny(api, insertSql, '23505', args(randomUUID(), media));
  await deny(api, 'SELECT * FROM public.story_storage_cleanup_outbox', '42501');
  await deny(worker, 'SELECT * FROM public.story_storage_cleanup_outbox', '42501');
  await deny(worker, 'SELECT * FROM public.stories', '42501');
  await deny(api, 'SELECT public.claim_story_storage_cleanup()', '42501');
  await deny(worker, 'SELECT public.delete_account_atomic($1,NULL,1)', '42501', [author]);
  const claim = () => query(worker, 'SELECT * FROM public.claim_story_storage_cleanup()');
  const finish = async (id, token, ok) =>
    (await query(worker, 'SELECT public.finish_story_storage_cleanup($1,$2,$3) AS changed', [id, token, ok])).rows[0]?.changed;
  const remove = id => query(api, 'UPDATE public.stories SET deleted_at=NOW() WHERE id=$1', [id]);
  const state = async id => (await admin('SELECT status,attempts FROM public.story_storage_cleanup_outbox WHERE id=$1', [id])).rows[0];
  assert.equal((await claim()).rowCount, 0); checks++;

  await client.query('SAVEPOINT ii8_removal_rollback');
  await remove(story);
  assert.equal((await state(job.id)).status, 'queued');
  await client.query('ROLLBACK TO SAVEPOINT ii8_removal_rollback');
  await client.query('RELEASE SAVEPOINT ii8_removal_rollback');
  assert.equal((await state(job.id)).status, 'live'); checks++;
  assert.equal((await admin('SELECT deleted_at FROM public.stories WHERE id=$1', [story])).rows[0].deleted_at, null);

  await remove(story);
  const first = (await claim()).rows[0];
  assert.equal(first.job_id, job.id);
  assert.equal(first.media_url, media);
  assert.equal(await finish(job.id, randomUUID(), true), false); checks++;
  assert.equal(await finish(job.id, first.lease_token, false), true);
  assert.deepEqual(await state(job.id), { status: 'queued', attempts: 1 }); checks++;
  await admin("UPDATE public.story_storage_cleanup_outbox SET next_attempt_at=NOW()-interval '1 minute' WHERE id=$1", [job.id]);
  const retry = (await claim()).rows[0];
  assert.notEqual(retry.lease_token, first.lease_token);
  assert.equal(await finish(job.id, first.lease_token, true), false);
  assert.equal(await finish(job.id, retry.lease_token, true), true);
  assert.deepEqual(await state(job.id), { status: 'completed', attempts: 2 }); checks++;
  await deny(api, insertSql, '23505', args(randomUUID(), media));
  await deny(null, 'UPDATE public.stories SET deleted_at=NULL WHERE id=$1', '23514', [story]);

  const last = randomUUID(), lastMedia = url('exhausted');
  await query(api, insertSql, args(last, lastMedia));
  await remove(last);
  await admin('UPDATE public.story_storage_cleanup_outbox SET attempts=7 WHERE media_url=$1', [lastMedia]);
  const exhausted = (await claim()).rows[0];
  assert.equal(exhausted.media_url, lastMedia);
  await admin("UPDATE public.story_storage_cleanup_outbox SET lease_until=NOW()-interval '1 minute' WHERE id=$1", [exhausted.job_id]);
  assert.equal((await query(worker, 'SELECT public.reap_story_storage_cleanup() AS n')).rows[0].n, 1);
  assert.deepEqual(await state(exhausted.job_id), { status: 'failed', attempts: 8 }); checks++;

  const cascade = randomUUID(), cascadeMedia = url('cascade');
  await query(api, insertSql, args(cascade, cascadeMedia));
  await admin('DELETE FROM public.users WHERE id=$1', [author]);
  assert.equal((await admin('SELECT 1 FROM public.stories WHERE id=$1', [cascade])).rowCount, 0);
  assert.equal((await admin('SELECT status FROM public.story_storage_cleanup_outbox WHERE media_url=$1', [cascadeMedia])).rows[0].status, 'queued');
  checks++;
  return checks;
}

async function main() {
  const config = fixtureConfig(process.env);
  verifyInventory();
  const { Client } = require('pg');
  const client = new Client(config.connection);
  let began = false;
  try {
    await client.connect();
    const before = await preflight(client, config.marker);
    await client.query('BEGIN');
    began = true;
    await client.query("SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='3s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
    await client.query('LOCK TABLE public.users,public.stories,public.story_storage_cleanup_outbox IN SHARE ROW EXCLUSIVE MODE');
    await assertEmpty(client);
    const checks = await exercise(client);
    await client.query('ROLLBACK');
    began = false;
    await assertEmpty(client);
    const after = await client.query('SELECT filename,applied_at::text FROM public.schema_migrations ORDER BY filename');
    assert.deepEqual(after.rows, before);
    process.stdout.write(JSON.stringify({ gate: 'PHASE_II8_STORY_ACL_ROLLBACK', checks,
      rollbackVerified: true, providerCalls: 0, realLoginTlsAcceptance: false,
      disposition: 'DISPOSABLE_CAPABILITY_SEMANTICS_ONLY' }) + '\n');
  } finally {
    if (began) await client.query('ROLLBACK').catch(() => undefined);
    await client.end().catch(() => undefined);
  }
}

if (require.main === module) {
  main().catch(() => { process.stderr.write('Phase II.8 story ACL rehearsal rejected (details redacted)\n'); process.exitCode = 1; });
}
module.exports = { fixtureConfig };
