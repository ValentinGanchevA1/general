'use strict';

/** Provider-shaped PostgreSQL fixture only; no provider credentials or network targets. */
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');

async function assertFixture(client, role) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL, '1');
  assert.equal(client.connectionParameters.host, '127.0.0.1');
  assert.equal(client.connectionParameters.port, 5432);
  const { rows: [row] } = await client.query(`
    SELECT current_database() AS db, current_user::text AS effective,
      session_user::text AS login FROM pg_catalog.pg_roles WHERE rolname=current_user
  `);
  assert.deepEqual(row, { db: 'nexa_qa_bootstrap', effective: role, login: role });
}

async function verifyRoutines(owner) {
  const { rows } = await owner.query(`
    SELECT p.proname, p.prosecdef, p.proconfig,
      p.proowner = current_user::regrole AS owner_ok,
      EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
        AND has_function_privilege(r.oid,p.oid,'EXECUTE')) AS api_execute,
      EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a
        WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN (
      'g88_slugify','enforce_event_review_update','clear_event_attendee_pulse_share_on_non_going',
      'queue_posthog_subject_deletion','sync_dm_conversation_members')
  `);
  assert.equal(rows.length, 5);
  for (const row of rows) {
    assert.equal(row.prosecdef, false);
    assert.equal(row.owner_ok, true);
    assert.deepEqual(row.proconfig, ['search_path=pg_catalog, public, pg_temp']);
    assert.equal(row.api_execute, false);
    assert.equal(row.public_execute, false);
  }
}

async function verifyProviderAcl(admin, owner, runtime) {
  await assertFixture(admin, 'nexa_qa');
  await assertFixture(owner, 'nexus_staging_migrator');
  await assertFixture(runtime, 'nexus_staging_runtime');
  const { rows } = await owner.query(`
    SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
    WHERE e.extname IN ('postgis','citext','pgcrypto') ORDER BY e.extname
  `);
  assert.deepEqual(rows, ['citext','pgcrypto','postgis'].map(extname => ({extname,nspname:'extensions'})));
  assert.equal((await runtime.query('SHOW search_path')).rows[0].search_path, 'pg_catalog, public, extensions, pg_temp');
  const spatial = "SELECT ST_DWithin(ST_SetSRID(ST_MakePoint(0,0),4326)::geography,ST_SetSRID(ST_MakePoint(0,0),4326)::geography,1) AS nearby";
  await assert.rejects(runtime.query('SELECT extensions.ST_MakePoint(0,0)'), {code:'42501'});
  // Type resolution fails before function lookup when extensions is invisible.
  await assert.rejects(runtime.query(spatial), {code:'42704'});
  await admin.query('GRANT USAGE ON SCHEMA extensions TO nexus_staging_runtime');
  assert.equal((await runtime.query(spatial)).rows[0].nearby, true);
  assert.equal((await runtime.query("SELECT 'QA'::citext = 'qa'::citext AS equal")).rows[0].equal, true);
  await assert.rejects(runtime.query('CREATE TABLE extensions.qa_forbidden(id integer)'), {code:'42501'});
  await assert.rejects(runtime.query('CREATE TABLE public.qa_forbidden(id integer)'), {code:'42501'});
  await verifyRoutines(owner);
  process.stdout.write(JSON.stringify({
    providerExtensionSchema:true, runtimeLoginSearchPath:true,
    missingSchemaUsageDenied:true, postgisAndCitextAfterUsage:true,
    extensionAndPublicDdlDenied:true, pinnedInvokerRoutines:5,
    disposition:'DISPOSABLE_PROVIDER_SHAPE_ONLY_NOT_SUPABASE_PARITY',
  })+'\n');
}

async function verifyAnalyticsSequence(owner, runtime) {
  await assertFixture(owner, 'nexus_staging_migrator');
  await assertFixture(runtime, 'nexus_staging_runtime');
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  const email = 'qa-'+randomUUID()+'@example.invalid';
  const insert = "INSERT INTO public.analytics_events(subject_hash,event_name) VALUES ($1,'app.session_started') RETURNING id";
  await runtime.query('BEGIN');
  try {
    const { rows:[user] } = await runtime.query(
      "INSERT INTO public.users(email,password_hash,display_name,visibility,date_of_birth) VALUES ($1,'qa-fixture','QA','private','1990-01-01') RETURNING id",[email]);
    await runtime.query('INSERT INTO public.analytics_subjects(user_id,subject_hash) VALUES ($1,$2)',[user.id,hash]);
    await runtime.query('SAVEPOINT missing_sequence');
    await assert.rejects(runtime.query(insert,[hash]), {code:'42501'});
    await runtime.query('ROLLBACK TO SAVEPOINT missing_sequence');
    // Independent owner session grants only USAGE; no sequence SELECT or UPDATE.
    await owner.query('GRANT USAGE ON SEQUENCE public.analytics_events_id_seq TO nexus_staging_runtime');
    assert.ok((await runtime.query(insert,[hash])).rows[0].id);
    await runtime.query('SAVEPOINT forbidden_setval');
    await assert.rejects(runtime.query("SELECT setval('public.analytics_events_id_seq',1)"), {code:'42501'});
    await runtime.query('ROLLBACK TO SAVEPOINT forbidden_setval');
  } finally {
    await runtime.query('ROLLBACK');
  }
  assert.equal((await owner.query('SELECT id FROM public.analytics_events WHERE subject_hash=$1',[hash])).rowCount,0);
  const { rows:[acl] } = await owner.query(`
    SELECT has_sequence_privilege('nexus_staging_runtime','public.analytics_events_id_seq','USAGE') AS usage,
      has_sequence_privilege('nexus_staging_runtime','public.analytics_events_id_seq','SELECT') AS read,
      has_sequence_privilege('nexus_staging_runtime','public.analytics_events_id_seq','UPDATE') AS update,
      EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
        AND has_sequence_privilege(r.oid,'public.analytics_events_id_seq','USAGE,SELECT,UPDATE')) AS api_access
  `);
  assert.deepEqual(acl,{usage:true,read:false,update:false,api_access:false});
  process.stdout.write(JSON.stringify({
    analyticsSequenceDeniedBeforeGrant:true, analyticsInsertAfterUsage:true,
    sequenceSetvalDenied:true, analyticsRowsRolledBack:true, apiSequenceAccessDenied:true,
    disposition:'DISPOSABLE_SEQUENCE_CANDIDATE_ONLY',
  })+'\n');
}

module.exports = { verifyProviderAcl, verifyAnalyticsSequence };
