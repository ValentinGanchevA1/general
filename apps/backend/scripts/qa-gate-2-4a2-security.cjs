'use strict';
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');

async function verifyGate24a2(owner,clients){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  const {rows:[target]}=await owner.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS role");
  assert.deepEqual(target,{db:'nexa_qa_bootstrap',login:'nexus_staging_migrator',role:'nexus_staging_migrator'});
  await owner.query(readFileSync(join(__dirname,'qa-gate-2-4a2-value-boundary.sql'),'utf8'));
  const writer=clients.verification_worker, reviewer=clients.id_reviewer, runtime=clients.runtime;
  const {rows:[u]}=await runtime.query("INSERT INTO public.users(email,password_hash,display_name,visibility,date_of_birth) VALUES($1,'fixture','QA transition','private','1990-01-01') RETURNING id",['qa-'+randomUUID()+'@example.invalid']);
  const denied=[
    "UPDATE public.users SET verification_level='id' WHERE id=$1",
    "UPDATE public.users SET verification_level='selfie' WHERE id=$1",
    "UPDATE public.users SET verification_level='email' WHERE id=$1",
    "UPDATE public.users SET id_verification_status='verified' WHERE id=$1",
    "UPDATE public.users SET id_verification_status='rejected' WHERE id=$1",
    "UPDATE public.users SET id_verification_status='pending' WHERE id=$1",
    "UPDATE public.users SET email_verified_at=now()-interval '1 day' WHERE id=$1",
    "UPDATE public.users SET phone='+12025550199' WHERE id=$1"
  ];
  for(const q of denied)await assert.rejects(writer.query(q,[u.id]),{code:'42501'});
  await assert.rejects(writer.query("INSERT INTO public.users(email,display_name,google_id,verification_level,email_verified_at,visibility) VALUES($1,'QA denied',$2,'id',now(),'private')",['qa-'+randomUUID()+'@example.invalid',randomUUID()]),{code:'42501'});
  await writer.query("UPDATE public.users SET email_verified_at=now(),verification_level='email' WHERE id=$1",[u.id]);
  await writer.query("UPDATE public.users SET phone='+12025550198',phone_verified_at=now(),verification_level='phone' WHERE id=$1",[u.id]);
  await assert.rejects(writer.query("UPDATE public.users SET verification_level='email' WHERE id=$1",[u.id]),{code:'42501'});
  const {rows:[v]}=await writer.query("INSERT INTO public.user_id_verifications(user_id,selfie_url,id_front_url) VALUES($1,'fixture','fixture') RETURNING id",[u.id]);
  assert.equal((await runtime.query("SELECT id_verification_status FROM public.users WHERE id=$1",[u.id])).rows[0].id_verification_status,'pending');
  await reviewer.query("UPDATE public.user_id_verifications SET status='verified' WHERE id=$1",[v.id]);
  await reviewer.query("UPDATE public.users SET id_verification_status='verified',verification_level='id',id_verified_at=now() WHERE id=$1",[u.id]);
  await assert.rejects(writer.query("UPDATE public.users SET id_verification_status='pending' WHERE id=$1",[u.id]),{code:'42501'});
  await assert.rejects(writer.query("INSERT INTO public.user_id_verifications(user_id,selfie_url,id_front_url) VALUES($1,'fixture','fixture')",[u.id]),{code:'42501'});
  assert.equal((await runtime.query("SELECT verification_level FROM public.users WHERE id=$1",[u.id])).rows[0].verification_level,'id');
  await assert.rejects(writer.query('SELECT public.qa_guard_verification_writer()'),{code:'42501'});
  process.stdout.write(JSON.stringify({gate:'2.4A.2',phase:'SQL',valueBoundaryPassed:true,negativeChecks:13,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n');
}
module.exports={verifyGate24a2};
