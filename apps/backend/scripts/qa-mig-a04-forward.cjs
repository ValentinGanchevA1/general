'use strict';

// MIG-A04: stage the original C2 SQL in an isolated CI checkout only.
// Never run against managed databases or alter the checked-in migration directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { Client } = require('pg');
const { run } = require('./migrate.js');
const manifest = require('./qa-gate-2-3c-manifest.json');
const { verifyCheckout } = require('./mig-a05-release-manifest.cjs');

const name = '0081_account_deletion_capability.sql';
const directory = path.join(__dirname, '..', 'migrations');
const fixture = path.join(__dirname, 'fixtures', 'mig-a04', name);
const target = path.join(directory, name);
const originalBlob = '3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0';

function gitBlob(bytes) {
  return createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
}
function verifyBaseline() {
  const actual = fs.readdirSync(directory).filter(f => f.endsWith('.sql')).sort();
  const expected = manifest.migrations.map(m => m.filename).sort();
  assert.equal(expected.length, 74);
  assert.deepEqual(actual, expected);
  for (const m of manifest.migrations) {
    assert.equal(gitBlob(fs.readFileSync(path.join(directory, m.filename))), m.gitBlob);
  }
  return expected;
}
function targetUrl(raw) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_MIG_A04_DISPOSABLE, '1');
  const url = new URL(raw);
  assert.equal(url.protocol, 'postgresql:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '5432');
  assert.equal(url.pathname, '/nexa_qa_bootstrap');
  assert.equal(url.username, 'nexa_qa');
  assert.ok(url.password && !url.search && !url.hash);
  assert.equal(decodeURIComponent(url.password), process.env.GITHUB_RUN_ID + '-' + process.env.GITHUB_RUN_ATTEMPT);
  return url;
}
async function tracker(client) {
  return (await client.query('SELECT filename, applied_at::text FROM public.schema_migrations ORDER BY filename')).rows;
}
async function capabilityPresent(client) {
  return (await client.query("SELECT to_regprocedure('public.delete_account_atomic(uuid,text,integer)') IS NOT NULL AS present")).rows[0].present;
}

async function verifyCapability(admin, url) {
  await assert.rejects(admin.query('SELECT public.delete_account_atomic(gen_random_uuid(), NULL, 0)'), { code: '42501' });
  await admin.query(`
    CREATE ROLE nexus_account_deletion_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    CREATE ROLE nexus_staging_deletion_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO nexus_account_deletion_owner, nexus_staging_deletion_worker;
    GRANT USAGE ON SCHEMA extensions TO nexus_account_deletion_owner, nexus_staging_deletion_worker;
    GRANT SELECT(id,password_hash,auth_version,deleted_at), UPDATE(updated_at), DELETE ON public.users TO nexus_account_deletion_owner;
    GRANT SELECT(id,participant_ids,kind), UPDATE(last_message_at), DELETE ON public.conversations TO nexus_account_deletion_owner;
    GRANT SELECT(conversation_id), UPDATE(conversation_id) ON public.waves TO nexus_account_deletion_owner;
    GRANT SELECT(reviewed_by), UPDATE(reviewed_by) ON public.user_id_verifications TO nexus_account_deletion_owner;
    GRANT INSERT(provider,kind,subject_hash) ON public.analytics_external_deletion_requests TO nexus_account_deletion_owner;
    GRANT SELECT(conversation_id,user_id,role,joined_at,left_at), UPDATE(role) ON public.conversation_members TO nexus_account_deletion_owner;
    GRANT INSERT(user_id) ON public.account_cleanup_outbox TO nexus_account_deletion_owner;
    ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) OWNER TO nexus_account_deletion_owner;
    REVOKE CREATE ON SCHEMA public FROM nexus_account_deletion_owner;
    GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker;
  `);
  const password = randomBytes(32).toString('hex');
  await admin.query("ALTER ROLE nexus_staging_deletion_worker PASSWORD '" + password + "'");
  const workerUrl = new URL(url);
  workerUrl.username = 'nexus_staging_deletion_worker';
  workerUrl.password = password;
  const worker = new Client({ connectionString: workerUrl.href, connectionTimeoutMillis: 5000, query_timeout: 30000 });
  await worker.connect();
  try {
    const identity = await worker.query('SELECT session_user AS login,current_user AS effective');
    assert.deepEqual(identity.rows, [{login:'nexus_staging_deletion_worker', effective:'nexus_staging_deletion_worker'}]);
    for (const sql of [
      'SELECT id FROM public.users',
      'DELETE FROM public.users WHERE false',
      'INSERT INTO public.account_cleanup_outbox(user_id) VALUES(gen_random_uuid())',
      'SELECT * FROM public.claim_account_cleanup()',
      'SET ROLE nexus_account_deletion_owner',
    ]) await assert.rejects(worker.query(sql), {code:'42501'});
    const {rows:[subject]} = await admin.query("INSERT INTO public.users(email,display_name,visibility,date_of_birth) VALUES('qa-mig-a04@example.invalid','QA capability','private','1990-01-01') RETURNING id,auth_version");
    const invoke = async epoch => (await worker.query('SELECT public.delete_account_atomic($1,NULL,$2) AS outcome',[subject.id,epoch])).rows[0].outcome;
    assert.equal(await invoke(subject.auth_version+1),'credentials_changed');
    assert.equal((await admin.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).rowCount,1);
    assert.equal((await admin.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[subject.id])).rowCount,0);
    assert.equal(await invoke(subject.auth_version),'deleted');
    assert.equal((await admin.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).rowCount,0);
    assert.equal((await admin.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[subject.id])).rowCount,1);
    assert.equal(await invoke(subject.auth_version),'not_found');
    const { verifyCandidate } = require('./qa-mig-a05-candidate.cjs');
    console.log(JSON.stringify(await verifyCandidate(admin, worker, workerUrl)));
  } finally { await worker.end(); }
}

async function main() {
  const url = targetUrl(process.env.NEXUS_MIG_A04_URL);
  const bytes = fs.readFileSync(fixture);
  assert.equal(gitBlob(bytes),originalBlob);
  console.log(JSON.stringify(verifyCheckout('held')));
  const expected = verifyBaseline();
  const start = process.env.NEXUS_MIG_A04_START;
  assert.ok(start === '71' || start === '74');
  const admin = new Client({connectionString:url.href,connectionTimeoutMillis:8000,query_timeout:30000});
  let staged = false;
  try {
    await admin.connect();
    const {rows:[identity]} = await admin.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS effective,current_setting('server_version_num')::int/10000 AS major,to_regclass('public.schema_migrations') IS NULL AND to_regclass('public.users') IS NULL AS empty");
    assert.deepEqual(identity,{db:'nexa_qa_bootstrap',login:'nexa_qa',effective:'nexa_qa',major:17,empty:true});
    // Match the existing staging-role rehearsal extension topology before any
    // app objects are created. The stock PostGIS image also installs optional
    // extensions in public/tiger/topology with inherited PUBLIC ACLs.
    await admin.query(`
      DROP EXTENSION IF EXISTS postgis_tiger_geocoder;
      DROP EXTENSION IF EXISTS postgis_topology;
      DROP EXTENSION IF EXISTS postgis_raster;
      DROP EXTENSION IF EXISTS postgis;
      DROP EXTENSION IF EXISTS pgcrypto;
      DROP EXTENSION IF EXISTS citext;
      CREATE SCHEMA extensions;
      CREATE EXTENSION postgis WITH SCHEMA extensions;
      CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
      CREATE EXTENSION citext WITH SCHEMA extensions;
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      SET search_path TO public, extensions, pg_catalog;
    `);
    const {rows:extensionSchemas} = await admin.query("SELECT e.extname,n.nspname AS schema FROM pg_catalog.pg_extension e JOIN pg_catalog.pg_namespace n ON n.oid=e.extnamespace WHERE e.extname IN ('postgis','pgcrypto','citext') ORDER BY e.extname");
    assert.deepEqual(extensionSchemas,['citext','pgcrypto','postgis'].map(extname=>({extname,schema:'extensions'})));
    console.log(JSON.stringify({gate:'MIG-A05',phase:'extension-topology',verified:true}));
    if (start === '71') {
      const stop = new Error('MIG-A04 isolated 71 prefix boundary');
      const sql = fs.readFileSync(path.join(directory,expected[71]),'utf8');
      assert.equal(expected[71],'0077_account_cleanup_outbox.sql');
      await assert.rejects(run({query: async (...args) => {
        if(args[0]===sql) throw stop;
        return admin.query(...args);
      }}), e => e === stop);
      assert.deepEqual((await tracker(admin)).map(r=>r.filename),expected.slice(0,71));
    }
    await run(admin);
    const before = await tracker(admin);
    assert.deepEqual(before.map(r=>r.filename),expected);
    assert.equal(await capabilityPresent(admin),false);
    fs.writeFileSync(target,bytes,{flag:'wx'});
    staged = true;
    console.log(JSON.stringify(verifyCheckout('active')));
    const fault = new Error('MIG-A04 injected tracker failure');
    await assert.rejects(run({query: async (...args) => {
      if (args[0].startsWith('INSERT INTO public.schema_migrations') && args[1]?.[0]===name) throw fault;
      return admin.query(...args);
    }}), e => e === fault);
    assert.equal(await capabilityPresent(admin),false);
    assert.deepEqual(await tracker(admin),before);
    await run(admin);
    assert.equal(await capabilityPresent(admin),true);
    const after = await tracker(admin);
    assert.deepEqual(after.map(r=>r.filename),[...expected,name]);
    assert.deepEqual(after.slice(0,74),before);
    await run(admin);
    assert.deepEqual(await tracker(admin),after);
    await verifyCapability(admin,url);
    console.log(JSON.stringify({gate:'MIG-A04',start:Number(start),end:75,originalBlob,rollbackVerified:true,oldTrackerPreserved:true,rerunVerified:true,lockedCapabilityDenied:true,directWorkerDenials:5,credentialMismatchPreserved:true,atomicDeletionAndOutboxVerified:true,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'}));
  } finally {
    if (staged) fs.unlinkSync(target);
    await admin.end().catch(()=>undefined);
    verifyBaseline();
    verifyCheckout('held');
  }
}
main().catch(error => {
  // Avoid exposing connection configuration or SQL/provider exception text.
  console.error('MIG-A04 failed:',error.name, error.code ?? '');
  process.exitCode = 1;
});
