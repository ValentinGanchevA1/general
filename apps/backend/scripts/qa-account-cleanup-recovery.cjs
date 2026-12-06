'use strict';
const assert = require('node:assert/strict');
const {randomUUID, randomBytes} = require('node:crypto');
const {Client} = require('pg');
async function verifyAccountCleanup(admin, owner, runtime) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  for (const [client,role] of [[admin,'nexa_qa'],[owner,'nexus_staging_migrator'],[runtime,'nexus_staging_runtime']]) {
    assert.equal(client.connectionParameters.host,'127.0.0.1');
    assert.deepEqual((await client.query('SELECT current_database() AS db,current_user::text AS role')).rows,[{db:'nexa_qa_bootstrap',role}]);
  }
  const password=randomBytes(32).toString('hex');
  await admin.query("CREATE ROLE nexus_staging_cleanup_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_staging_cleanup_worker');
  await admin.query('GRANT USAGE ON SCHEMA public TO nexus_staging_cleanup_worker');
  await owner.query('GRANT EXECUTE ON FUNCTION public.claim_account_cleanup(),public.finish_account_cleanup(uuid,uuid,boolean),public.reap_account_cleanup() TO nexus_staging_cleanup_worker');
  const connect=()=>new Client({host:'127.0.0.1',port:5432,database:'nexa_qa_bootstrap',user:'nexus_staging_cleanup_worker',password});
  const first=connect(),second=connect();
  const claim=async client=>(await client.query('SELECT * FROM public.claim_account_cleanup()')).rows[0];
  const finish=async (client,job,ok)=>(await client.query('SELECT public.finish_account_cleanup($1,$2,$3) AS changed',[job.user_id,job.lease_token,ok])).rows[0].changed;
  const due=async id=>owner.query("UPDATE public.account_cleanup_outbox SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE user_id=$1",[id]);
  const expire=async id=>owner.query("UPDATE public.account_cleanup_outbox SET lease_until=clock_timestamp()-interval '1 second' WHERE user_id=$1",[id]);
  try {
    await first.connect(); await second.connect();
    for(const client of [first,second]) {
      assert.deepEqual((await client.query('SELECT session_user::text AS login,current_user::text AS role')).rows,[{login:'nexus_staging_cleanup_worker',role:'nexus_staging_cleanup_worker'}]);
      for(const sql of ['SELECT * FROM public.account_cleanup_outbox','DELETE FROM public.account_cleanup_outbox WHERE false','UPDATE public.account_cleanup_outbox SET attempts=0 WHERE false','INSERT INTO public.account_cleanup_outbox(user_id) VALUES(gen_random_uuid())','SELECT id FROM public.users','SET ROLE nexus_staging_migrator']) await assert.rejects(client.query(sql),{code:'42501'});
    }
    for(const sql of ['SELECT * FROM public.claim_account_cleanup()','SELECT public.finish_account_cleanup(gen_random_uuid(),gen_random_uuid(),true)','SELECT public.reap_account_cleanup()','SELECT * FROM public.account_cleanup_outbox']) await assert.rejects(runtime.query(sql),{code:'42501'});
    // Even a malformed owner-inserted queue entry must not target a live account.
    const {rows:[live]}=await owner.query("INSERT INTO public.users(email,display_name,visibility,date_of_birth) VALUES('qa-cleanup-live@example.invalid','QA live guard','private','1990-01-01') RETURNING id");
    try {
      await owner.query('INSERT INTO public.account_cleanup_outbox(user_id) VALUES($1)',[live.id]);
      await due(live.id);
      assert.equal(await claim(first),undefined);
      const token=randomUUID();
      await owner.query("UPDATE public.account_cleanup_outbox SET status='leased',lease_token=$2,lease_until=clock_timestamp()+interval '10 minutes' WHERE user_id=$1",[live.id,token]);
      assert.equal(await finish(first,{user_id:live.id,lease_token:token},true),false);
      assert.equal(await finish(first,{user_id:live.id,lease_token:token},false),false);
      assert.equal((await owner.query('SELECT id FROM public.users WHERE id=$1',[live.id])).rowCount,1);
      process.stdout.write('Live-account cleanup claim and finish denied\n');
    } finally {
      await owner.query('DELETE FROM public.account_cleanup_outbox WHERE user_id=$1',[live.id]);
      await owner.query('DELETE FROM public.users WHERE id=$1',[live.id]);
    }
    const id=randomUUID();
    await owner.query('BEGIN');
    await owner.query('INSERT INTO public.account_cleanup_outbox(user_id) VALUES($1)',[id]);
    await owner.query('ROLLBACK');
    assert.equal((await owner.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[id])).rowCount,0);
    for(let i=0;i<2;i++) await owner.query('INSERT INTO public.account_cleanup_outbox(user_id) VALUES($1) ON CONFLICT DO NOTHING',[id]);
    assert.equal((await owner.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[id])).rowCount,1);
    await due(id);
    const claims=await Promise.all([claim(first),claim(second)]);
    assert.equal(claims.filter(Boolean).length,1);
    const old=claims.find(Boolean);
    assert.equal(old.user_id,id);
    await expire(id);
    const recovered=await claim(second);
    assert.equal(recovered.user_id,id);
    assert.notEqual(recovered.lease_token,old.lease_token);
    assert.equal(await finish(first,old,true),false);
    assert.equal(await finish(first,old,false),false);
    assert.equal(await finish(second,recovered,false),true);
    assert.equal(await claim(first),undefined);
    await due(id);
    const final=await claim(first);
    assert.equal(await finish(first,final,true),true);
    assert.equal(await finish(first,final,true),false);
    const exhausted=randomUUID();
    await owner.query('INSERT INTO public.account_cleanup_outbox(user_id) VALUES($1)',[exhausted]);
    await due(exhausted);
    for(let i=0;i<8;i++){
      const job=await claim(first);
      assert.equal(job.user_id,exhausted);
      await expire(exhausted);
    }
    assert.equal(await claim(second),undefined);
    assert.equal((await second.query('SELECT public.reap_account_cleanup() AS n')).rows[0].n,1);
    assert.deepEqual((await owner.query('SELECT status,attempts FROM public.account_cleanup_outbox WHERE user_id=$1',[exhausted])).rows,[{status:'failed',attempts:8}]);
    const evidence={applicationOutboxRecovery:true,exclusiveClaims:true,staleTokenDenied:true,retryDelay:true,exhaustedCrashReaped:true,enqueueRollbackAndDedup:true,cleanupRoleDirectAccessDenied:true,liveAccountClaimAndFinishDenied:true};
    process.stdout.write(JSON.stringify(evidence)+'\n');
    return evidence;
  } finally { await first.end(); await second.end(); }
}
module.exports={verifyAccountCleanup};
