'use strict';
const assert = require('node:assert/strict');
const {randomUUID,randomBytes} = require('node:crypto');
const {checkServerIdentity} = require('node:tls');
const {Client} = require('pg');
const {capabilityWorkerReadonlyMetadataSql}=require('../.mig-a05-build/config/capability-worker-readonly-metadata');
const {cleanupCapabilityMetadataSql} = require('../.mig-a05-build/config/cleanup-capability-metadata');
const {AccountCleanupRunner} = require('../.mig-a05-build/modules/users/account-cleanup-runner');

async function verifyCleanupParity(admin, certificates) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_MIG_A04_DISPOSABLE,'1');
  assert.equal(admin.host,'127.0.0.1');
  assert.equal(Number(admin.port),5432);
  assert.deepEqual((await admin.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS effective")).rows,
    [{db:'nexa_qa_bootstrap',login:'nexa_qa',effective:'nexa_qa'}]);
  const role='nexus_staging_cleanup_worker';
  const password=randomBytes(32).toString('hex');
  await admin.query(`
    CREATE ROLE nexus_account_cleanup_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    CREATE ROLE nexus_staging_cleanup_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO nexus_account_cleanup_owner,nexus_staging_cleanup_worker;
    GRANT SELECT(id) ON public.users TO nexus_account_cleanup_owner;
    GRANT SELECT(user_id,status,attempts,next_attempt_at,lease_token,lease_until),
      UPDATE(status,attempts,next_attempt_at,lease_token,lease_until,completed_at) ON public.account_cleanup_outbox TO nexus_account_cleanup_owner;
    ALTER FUNCTION public.claim_account_cleanup() OWNER TO nexus_account_cleanup_owner;
    ALTER FUNCTION public.finish_account_cleanup(uuid,uuid,boolean) OWNER TO nexus_account_cleanup_owner;
    ALTER FUNCTION public.reap_account_cleanup() OWNER TO nexus_account_cleanup_owner;
    GRANT EXECUTE ON FUNCTION public.claim_account_cleanup(),public.finish_account_cleanup(uuid,uuid,boolean),public.reap_account_cleanup() TO nexus_staging_cleanup_worker;
    CREATE SCHEMA qa_cleanup_shadow;
    CREATE TABLE qa_cleanup_shadow.probe(id integer);
  `);
  await admin.query("ALTER ROLE nexus_staging_cleanup_worker PASSWORD '"+password+"'");
  const connect=()=>new Client({host:'127.0.0.1',port:5432,database:'nexa_qa_bootstrap',user:role,password,
    ssl:{ca:certificates.trusted,rejectUnauthorized:true,checkServerIdentity:(_host,cert)=>checkServerIdentity('127.0.0.1',cert)},
    connectionTimeoutMillis:5000,query_timeout:30000});
  const first=connect(),second=connect();
  const metadata=async (client,database='nexa_qa_bootstrap')=>(await client.query(cleanupCapabilityMetadataSql(),[role,database])).rows;
  const claim=async client=>(await client.query('SELECT * FROM public.claim_account_cleanup()')).rows[0];
  const finish=async (client,job,ok)=>(await client.query('SELECT public.finish_account_cleanup($1,$2,$3) AS changed',[job.user_id,job.lease_token,ok])).rows[0].changed;
  const due=async id=>admin.query("UPDATE public.account_cleanup_outbox SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE user_id=$1",[id]);
  const expire=async id=>admin.query("UPDATE public.account_cleanup_outbox SET lease_until=clock_timestamp()-interval '1 second' WHERE user_id=$1",[id]);
  const state=async id=>(await admin.query("SELECT status,attempts,lease_token,lease_until IS NULL AS no_lease,completed_at IS NOT NULL AS completed,next_attempt_at>clock_timestamp() AS future FROM public.account_cleanup_outbox WHERE user_id=$1",[id])).rows[0];
  const insert=async id=>admin.query('INSERT INTO public.account_cleanup_outbox(user_id) VALUES($1)',[id]);
  const drift=[
    ['GRANT SELECT(user_id) ON public.account_cleanup_outbox TO nexus_staging_cleanup_worker','REVOKE SELECT(user_id) ON public.account_cleanup_outbox FROM nexus_staging_cleanup_worker'],
    ['GRANT SELECT(email) ON public.users TO nexus_account_cleanup_owner','REVOKE SELECT(email) ON public.users FROM nexus_account_cleanup_owner'],
    ['GRANT EXECUTE ON FUNCTION public.claim_account_cleanup() TO PUBLIC','REVOKE EXECUTE ON FUNCTION public.claim_account_cleanup() FROM PUBLIC'],
    ['GRANT EXECUTE ON FUNCTION public.reap_account_cleanup() TO nexus_staging_cleanup_worker WITH GRANT OPTION','REVOKE GRANT OPTION FOR EXECUTE ON FUNCTION public.reap_account_cleanup() FROM nexus_staging_cleanup_worker'],
    ['GRANT SELECT ON qa_cleanup_shadow.probe TO nexus_staging_cleanup_worker','REVOKE SELECT ON qa_cleanup_shadow.probe FROM nexus_staging_cleanup_worker'],
    ['GRANT SELECT ON qa_cleanup_shadow.probe TO nexus_account_cleanup_owner','REVOKE SELECT ON qa_cleanup_shadow.probe FROM nexus_account_cleanup_owner'],
    ['ALTER FUNCTION public.finish_account_cleanup(uuid,uuid,boolean) SET search_path=public,pg_catalog','ALTER FUNCTION public.finish_account_cleanup(uuid,uuid,boolean) SET search_path=pg_catalog,pg_temp'],
  ];
  try {
    await first.connect(); await second.connect();
    for(const client of [first,second]){
      assert.deepEqual((await client.query('SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_catalog.pg_backend_pid()')).rows,[{ssl:true}]);
      assert.deepEqual(await metadata(client),[{ok:true}]);
      assert.deepEqual(await metadata(client,'wrong-database'),[{ok:false}]);
      for(const sql of ['SELECT * FROM public.account_cleanup_outbox','DELETE FROM public.account_cleanup_outbox WHERE false','UPDATE public.account_cleanup_outbox SET attempts=0 WHERE false','INSERT INTO public.account_cleanup_outbox(user_id) VALUES(gen_random_uuid())','SELECT id FROM public.users','SET ROLE nexus_account_cleanup_owner','SELECT public.delete_account_atomic(gen_random_uuid(),NULL,0)']) await assert.rejects(client.query(sql),{code:'42501'});
    }
    const readOnlySql=capabilityWorkerReadonlyMetadataSql('cleanup','disposable-ci');
    assert.deepEqual((await first.query(readOnlySql)).rows,[{ok:false}]);
    await first.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      assert.deepEqual((await first.query(readOnlySql)).rows,[{ok:true}]);
      assert.deepEqual((await first.query(capabilityWorkerReadonlyMetadataSql('cleanup','managed-staging'))).rows,[{ok:false}]);
    } finally {await first.query('ROLLBACK');}
    console.log(JSON.stringify({gate:'MIG-A05.4-B-readonly',worker:'cleanup',verifiedTls:true,readOnly:true,wrongScopeDenied:true,rollback:true}));
    let index=0;
    for(const [apply,revert] of drift){
      console.log(JSON.stringify({gate:'MIG-A05.3',phase:'acl-drift',index:++index}));
      await admin.query(apply);
      try { assert.deepEqual(await metadata(first),[{ok:false}]); }
      finally {await admin.query(revert);}
      assert.deepEqual(await metadata(first),[{ok:true}]);
    }
    console.log(JSON.stringify({gate:'MIG-A05.3',phase:'live-user-guard'}));
    const {rows:[live]}=await admin.query("INSERT INTO public.users(email,display_name,visibility,date_of_birth) VALUES('qa-cleanup-live@example.invalid','QA live','private','1990-01-01') RETURNING id");
    await insert(live.id); await due(live.id);
    assert.equal(await claim(first),undefined);
    assert.equal((await state(live.id)).status,'queued');
    const liveToken=randomUUID();
    await admin.query("UPDATE public.account_cleanup_outbox SET status='leased',attempts=1,lease_token=$2,lease_until=clock_timestamp()+interval '10 minutes' WHERE user_id=$1",[live.id,liveToken]);
    assert.equal(await finish(first,{user_id:live.id,lease_token:liveToken},true),false);
    assert.equal(await finish(first,{user_id:live.id,lease_token:liveToken},false),false);
    assert.equal((await state(live.id)).status,'leased');
    await expire(live.id);
    assert.equal(await claim(second),undefined);
    console.log(JSON.stringify({gate:'MIG-A05.3',phase:'concurrent-recovery'}));
    const id=randomUUID(); await insert(id); await due(id);
    const claims=await Promise.all([claim(first),claim(second)]);
    assert.equal(claims.filter(Boolean).length,1);
    const old=claims.find(Boolean); assert.equal(old.user_id,id);
    await expire(id);
    assert.equal(await finish(first,old,true),false);
    const recovered=await claim(second);
    assert.equal(recovered.user_id,id); assert.notEqual(recovered.lease_token,old.lease_token);
    assert.equal(await finish(first,old,true),false);
    assert.equal(await finish(first,old,false),false);
    assert.equal(await finish(second,recovered,false),true);
    let st=await state(id); assert.equal(st.status,'queued'); assert.equal(st.attempts,2); assert.equal(st.future,true); assert.equal(st.no_lease,true);
    assert.equal(await claim(first),undefined);
    console.log(JSON.stringify({gate:'MIG-A05.3',phase:'real-runner-mock-providers'}));
    const originalEnv=process.env;
    const runtimeUrl=process.env.NEXUS_MIG_A04_URL;
    const url=new URL(runtimeUrl);url.username=role;url.password=password;url.searchParams.set('sslmode','require');
    let objectCalls=0,presenceCalls=0;
    const objects={async deleteUserObjects(subject){assert.equal(subject,id);if(++objectCalls===1)throw new Error('synthetic provider failure');}};
    const presence={async purgeDeletedUser(subject){assert.equal(subject,id);presenceCalls++;}};
    let rejected,runner;
    try{
      process.env={...originalEnv,NODE_ENV:'production',DATABASE_URL:runtimeUrl,ACCOUNT_CLEANUP_DATABASE_URL:url.href,ACCOUNT_CLEANUP_ENABLED:'true',DATABASE_SSL_CA_PEM:certificates.untrusted};
      delete process.env.RENDER_SERVICE_ID;delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      rejected=new AccountCleanupRunner(objects,presence);
      await assert.rejects(rejected.onModuleInit(),/Restricted cleanup connection unavailable/);
      process.env.DATABASE_SSL_CA_PEM=certificates.trusted;
      runner=new AccountCleanupRunner(objects,presence);
      await runner.onModuleInit();
      await due(id);
      await admin.query(drift[4][0]);
      try{await assert.rejects(runner.runOnce(),/Invalid cleanup role/);}
      finally{await admin.query(drift[4][1]);}
      assert.equal(objectCalls,0); assert.equal(presenceCalls,0);
      assert.equal(await runner.runOnce(),true); // mock provider failure requeues
      st=await state(id); assert.equal(st.status,'queued');assert.equal(st.attempts,3);assert.equal(st.future,true);
      assert.equal(objectCalls,1);assert.equal(presenceCalls,0);
      assert.equal(await runner.runOnce(),false);
      await due(id);
      assert.equal(await runner.runOnce(),true);
      st=await state(id);assert.equal(st.status,'completed');assert.equal(st.attempts,4);assert.equal(st.completed,true);assert.equal(st.no_lease,true);
      assert.equal(objectCalls,2);assert.equal(presenceCalls,1);
      assert.equal(await runner.runOnce(),false);
    }finally{
      try{await runner?.onModuleDestroy();await rejected?.onModuleDestroy();}
      finally{process.env=originalEnv;}
    }
    console.log(JSON.stringify({gate:'MIG-A05.3',phase:'attempt-cap-and-reap'}));
    const exhausted=randomUUID();await insert(exhausted);await due(exhausted);
    for(let i=1;i<=8;i++){const j=await claim(first);assert.equal(j.user_id,exhausted);assert.equal((await state(exhausted)).attempts,i);await expire(exhausted);}
    assert.equal(await claim(second),undefined);
    assert.equal((await second.query('SELECT public.reap_account_cleanup() AS n')).rows[0].n,1);
    st=await state(exhausted);assert.equal(st.status,'failed');assert.equal(st.attempts,8);assert.equal(st.no_lease,true);
    assert.equal((await second.query('SELECT public.reap_account_cleanup() AS n')).rows[0].n,0);
    const terminal=randomUUID();await insert(terminal);await due(terminal);
    await admin.query('UPDATE public.account_cleanup_outbox SET attempts=7 WHERE user_id=$1',[terminal]);
    const last=await claim(first);assert.equal(last.user_id,terminal);assert.equal(await finish(first,last,false),true);
    st=await state(terminal);assert.equal(st.status,'failed');assert.equal(st.attempts,8);assert.equal(st.no_lease,true);
    assert.equal(await claim(first),undefined);
    assert.equal((await admin.query('SELECT id FROM public.users WHERE id=$1',[live.id])).rowCount,1);
    console.log(JSON.stringify({gate:'MIG-A05.3',exactMetadata:true,verifiedTlsClients:2,aclDriftDenials:drift.length,restorations:drift.length,
      directDenials:14,wrongDatabaseDenials:2,liveClaimAndFinishDenied:true,exclusiveClaim:true,staleTokenDenied:true,
      providerFailureRetry:true,actualRunner:true,mockObjectCalls:objectCalls,mockPresenceCalls:presenceCalls,realProviderCalls:0,
      attemptCap:true,exhaustedReap:true,disposition:'DISPOSABLE_ONLY_NO_MANAGED_AUTHORIZATION'}));
  }finally{await first.end();await second.end();}
}
module.exports={verifyCleanupParity};
