'use strict';
// A 74→75 transition only inside the existing runner-local staging rehearsal.
// The preceding historical SQL/ACL evidence remains scoped to 74 migrations.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {run}=require('./migrate.js');
const {verifyCheckout}=require('./mig-a05-release-manifest.cjs');
const manifest=require('./mig-a05-release-manifest.json');

async function transitionStaging(admin,owner,runtimeUrl,workerUrl,tls){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  for(const [client,role] of [[admin,'nexa_qa'],[owner,'nexus_staging_migrator']]){
    assert.equal(client.connectionParameters.host,'127.0.0.1');
    assert.equal(Number(client.connectionParameters.port),5432);
    const {rows:[r]}=await client.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS effective");
    assert.deepEqual(r,{db:'nexa_qa_bootstrap',login:role,effective:role});
  }
  for(const [raw,role] of [[runtimeUrl,'nexus_staging_runtime'],[workerUrl,'nexus_staging_deletion_worker']]){
    const u=new URL(raw);
    assert.equal(u.protocol,'postgresql:');assert.equal(u.hostname,'127.0.0.1');
    assert.equal(u.port,'5432');assert.equal(u.pathname,'/nexa_qa_bootstrap');
    assert.equal(u.username,role);assert.ok(u.password&&!u.search&&!u.hash);
  }
  const tracker=async()=>(await owner.query('SELECT filename,applied_at::text FROM public.schema_migrations ORDER BY filename')).rows;
  const present=async()=>(await owner.query("SELECT to_regprocedure('public.delete_account_atomic(uuid,text,integer)') IS NOT NULL AS present")).rows[0].present;
  const before=await tracker();
  assert.deepEqual(before.map(r=>r.filename),manifest.migrations.slice(0,74).map(m=>m.filename));
  assert.equal(await present(),false);
  console.log(JSON.stringify(verifyCheckout('held')));
  const {rows:[subject]}=await owner.query("INSERT INTO public.users(email,display_name,visibility,date_of_birth) VALUES($1,'QA Held Worker','private','1990-01-01') RETURNING id,auth_version",['qa-held-'+randomUUID()+'@example.invalid']);
  const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',GITHUB_ACTIONS:'true',NODE_ENV:'test',
    NEXUS_MIG_A05_HELD_DISPOSABLE:'1',DATABASE_URL:runtimeUrl,ACCOUNT_DELETION_DATABASE_URL:workerUrl,
    ACCOUNT_DELETION_REQUIRE_WORKER:'true',DATABASE_SSL_CA_PEM:tls.trusted,NEXUS_QA_HELD_SUBJECT:JSON.stringify(subject)};
  const child=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--detectOpenHandles','--runTestsByPath',
    'src/qa-mig-a05-held.integration.spec.ts'],{cwd:join(__dirname,'..'),env,stdio:'inherit',timeout:60000});
  if(child.error||child.status!==0)throw new Error('Held worker fail-closed check failed');
  assert.equal((await owner.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).rowCount,1);
  assert.equal((await owner.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[subject.id])).rowCount,0);
  assert.deepEqual(await tracker(),before);
  console.log(JSON.stringify({gate:'MIG-A05.4-B4-held',migrationCount:74,workerFailClosed:true,subjectAndOutboxUnchanged:true}));
  // Use only the original fixture verified by both Git blob and SHA-256.
  const name=manifest.candidate.filename;
  const fixture=join(__dirname,'fixtures','mig-a04',name);
  const target=join(__dirname,'..','migrations',name);
  fs.writeFileSync(target,fs.readFileSync(fixture),{flag:'wx'});
  let after;
  try{
    console.log(JSON.stringify(verifyCheckout('active')));
    const fault=new Error('QA candidate tracker failure');
    await assert.rejects(run({query:async(...args)=>{
      if(args[0].startsWith('INSERT INTO public.schema_migrations')&&args[1]?.[0]===name)throw fault;
      return owner.query(...args);
    }}),e=>e===fault);
    assert.equal(await present(),false);
    assert.deepEqual(await tracker(),before);
    await run(owner);
    after=await tracker();
    assert.deepEqual(after.slice(0,74),before);
    assert.deepEqual(after.map(r=>r.filename),manifest.migrations.map(m=>m.filename));
    assert.equal(await present(),true);
    await run(owner);
    assert.deepEqual(await tracker(),after);
  }finally{
    fs.unlinkSync(target);
    console.log(JSON.stringify(verifyCheckout('held')));
  }
  // Existing INF direct grants were proven by the preceding historical phase.
  // Transfer exactly those grant clauses to a separate non-login capability owner.
  await admin.query('BEGIN');
  try{
    await admin.query(`
      CREATE ROLE nexus_account_deletion_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      GRANT USAGE ON SCHEMA public, extensions TO nexus_account_deletion_owner;
      REVOKE SELECT(id,password_hash,auth_version,deleted_at), UPDATE(updated_at), DELETE ON public.users FROM nexus_staging_deletion_worker;
      REVOKE SELECT(id,participant_ids,kind), UPDATE(last_message_at), DELETE ON public.conversations FROM nexus_staging_deletion_worker;
      REVOKE SELECT(conversation_id), UPDATE(conversation_id) ON public.waves FROM nexus_staging_deletion_worker;
      REVOKE SELECT(reviewed_by), UPDATE(reviewed_by) ON public.user_id_verifications FROM nexus_staging_deletion_worker;
      REVOKE INSERT(provider,kind,subject_hash) ON public.analytics_external_deletion_requests FROM nexus_staging_deletion_worker;
      REVOKE SELECT(conversation_id,user_id,role,joined_at,left_at), UPDATE(role) ON public.conversation_members FROM nexus_staging_deletion_worker;
      REVOKE INSERT(user_id) ON public.account_cleanup_outbox FROM nexus_staging_deletion_worker;
      GRANT SELECT(id,password_hash,auth_version,deleted_at), UPDATE(updated_at), DELETE ON public.users TO nexus_account_deletion_owner;
      GRANT SELECT(id,participant_ids,kind), UPDATE(last_message_at), DELETE ON public.conversations TO nexus_account_deletion_owner;
      GRANT SELECT(conversation_id), UPDATE(conversation_id) ON public.waves TO nexus_account_deletion_owner;
      GRANT SELECT(reviewed_by), UPDATE(reviewed_by) ON public.user_id_verifications TO nexus_account_deletion_owner;
      GRANT INSERT(provider,kind,subject_hash) ON public.analytics_external_deletion_requests TO nexus_account_deletion_owner;
      GRANT SELECT(conversation_id,user_id,role,joined_at,left_at), UPDATE(role) ON public.conversation_members TO nexus_account_deletion_owner;
      GRANT INSERT(user_id) ON public.account_cleanup_outbox TO nexus_account_deletion_owner;
      ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) OWNER TO nexus_account_deletion_owner;
      GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker;
      REVOKE CREATE ON SCHEMA public FROM nexus_staging_migrator;
    `);
    const {rows:[r]}=await admin.query("SELECT NOT has_schema_privilege('nexus_staging_migrator','public','CREATE') AS migrator_locked,NOT has_table_privilege('nexus_staging_deletion_worker','public.users','DELETE') AS direct_delete_denied,has_function_privilege('nexus_staging_deletion_worker','public.delete_account_atomic(uuid,text,integer)','EXECUTE') AS capability_allowed");
    assert.deepEqual(r,{migrator_locked:true,direct_delete_denied:true,capability_allowed:true});
    await admin.query('COMMIT');
  }catch(e){await admin.query('ROLLBACK');throw e;}
  console.log(JSON.stringify({gate:'MIG-A05.4-B4-transition',historicalCount:74,candidateCount:75,rollbackVerified:true,
    historicalTrackerPreserved:true,rerunVerified:true,checkoutRestored:true,legacyDmlRevoked:true,
    migratorCreateRevokedAfterMigration:true,disposition:'DISPOSABLE_ONLY_PENDING_RUNTIME_QUALIFICATION'}));
}
module.exports={transitionStaging};
