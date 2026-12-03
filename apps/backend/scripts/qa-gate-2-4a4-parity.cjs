'use strict';
const assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const signatures=['public.g88_slugify(text)','public.clear_event_attendee_pulse_share_on_non_going()','public.enforce_event_review_update()','public.queue_posthog_subject_deletion()','public.sync_dm_conversation_members()'];
const path='pg_catalog, public, pg_temp';
async function guard(db,role){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  const {rows:[r]}=await db.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS role");
  assert.deepEqual(r,{db:'nexa_qa_bootstrap',login:role,role});
}
async function verifyPostgisVersion(admin){
  await guard(admin,'nexa_qa');
  const expected=process.env.NEXUS_QA_EXPECT_POSTGIS;
  assert.ok(['3.3.7','3.7.0'].includes(expected),'exact expected version required');
  const {rows:[r]}=await admin.query("SELECT current_setting('server_version') AS pg,extversion,extensions.postgis_lib_version() AS lib,extensions.postgis_full_version() AS full FROM pg_extension WHERE extname='postgis'");
  assert.equal(r.extversion,expected);
  assert.equal(r.lib,expected);
  process.stdout.write(JSON.stringify({gate:'2.4A.4',phase:'version',postgres:r.pg,postgis:r.extversion,library:r.lib,full:r.full,scope:'UPSTREAM_CORE_NOT_MANAGED_PROVIDER'})+'\n');
}
async function verifySearchPath(owner){
  await guard(owner,'nexus_staging_migrator');
  for(const sig of signatures){
    const {rows:[r]}=await owner.query("SELECT prosecdef,proconfig,pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid=to_regprocedure($1)",[sig]);
    assert.deepEqual(r,{prosecdef:false,proconfig:null,owner:'nexus_staging_migrator'});
    // Fixed signatures only; no remote SQL and no migration files.
    await owner.query('ALTER FUNCTION '+sig+' SET search_path TO '+path);
    const {rows:[after]}=await owner.query("SELECT prosecdef,proconfig,pg_get_userbyid(proowner) AS owner FROM pg_proc WHERE oid=to_regprocedure($1)",[sig]);
    assert.deepEqual(after,{prosecdef:false,proconfig:['search_path='+path],owner:'nexus_staging_migrator'});
  }
  // Controlled, rolled-back proof against temp-table shadowing, as owner.
  // Normal runtime TEMP denial is independently tested in Gate 2.4A.1.
  await owner.query('BEGIN');
  try{
    await owner.query('CREATE TEMP TABLE analytics_external_deletion_requests (LIKE public.analytics_external_deletion_requests)');
    await owner.query('CREATE TEMP TABLE conversation_members (LIKE public.conversation_members)');
    await owner.query('SET LOCAL search_path TO pg_temp, public, extensions, pg_catalog');
    const users=[];
    for(let i=0;i<2;i++){
      const {rows:[u]}=await owner.query("INSERT INTO public.users(email,password_hash,display_name,visibility,date_of_birth) VALUES($1,'fixture','QA shadow','private','1990-01-01') RETURNING id",['qa-shadow-'+randomUUID()+'@example.invalid']);
      users.push(u.id);
    }
    const ids=users.sort();
    const {rows:[dm]}=await owner.query("INSERT INTO public.conversations(participant_ids,status,initiated_by) VALUES($1::uuid[],'accepted',$2) RETURNING id",[ids,ids[0]]);
    assert.deepEqual((await owner.query('SELECT user_id FROM public.conversation_members WHERE conversation_id=$1 AND left_at IS NULL ORDER BY user_id',[dm.id])).rows.map(r=>r.user_id),ids);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM pg_temp.conversation_members')).rows[0].n,0);
    const hash=createHash('sha256').update(randomUUID()).digest('hex');
    await owner.query('INSERT INTO public.analytics_subjects(user_id,subject_hash) VALUES($1,$2)',[ids[0],hash]);
    await owner.query('DELETE FROM public.analytics_subjects WHERE user_id=$1',[ids[0]]);
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM public.analytics_external_deletion_requests WHERE subject_hash=$1 AND provider='posthog'",[hash])).rows[0].n,1);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM pg_temp.analytics_external_deletion_requests')).rows[0].n,0);
    assert.equal((await owner.query("SELECT public.g88_slugify('  QA  Place  ') AS slug")).rows[0].slug,'qa-place');
  }finally{await owner.query('ROLLBACK');}
  process.stdout.write(JSON.stringify({gate:'2.4A.4',phase:'search_path',pinnedFunctions:5,shadowProbePassed:2,slugProbePassed:true,scope:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n');
}
module.exports={verifyPostgisVersion,verifySearchPath};
