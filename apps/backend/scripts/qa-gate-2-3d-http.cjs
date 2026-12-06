'use strict';
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {join}=require('node:path');
async function verifyGate23d(admin,owner,runtimePassword) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  for(const [client,role] of [[admin,'nexa_qa'],[owner,'nexus_staging_migrator']]){
    const {rows:[r]}=await client.query("SELECT current_database() AS db,session_user::text AS role,current_user::text AS effective,inet_server_addr() IS NOT NULL AS tcp");
    assert.deepEqual(r,{db:'nexa_qa_bootstrap',role,effective:role,tcp:true});
  }
  const pw=randomBytes(32).toString('hex');
  await admin.query("CREATE ROLE nexus_staging_deletion_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pw+"'");
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_staging_deletion_worker');
  await admin.query('GRANT USAGE ON SCHEMA public, extensions TO nexus_staging_deletion_worker');
  // Capability is locked until a separate reviewed owner activation. This
  // provisioning exists only in the guarded disposable rehearsal.
  await assert.rejects(owner.query("SELECT public.delete_account_atomic(gen_random_uuid(),NULL,0)"),{code:'42501'});
  await admin.query('CREATE ROLE nexus_account_deletion_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS');
  await admin.query('GRANT USAGE, CREATE ON SCHEMA public TO nexus_account_deletion_owner');
  await admin.query('GRANT USAGE ON SCHEMA extensions TO nexus_account_deletion_owner');
  await owner.query(`
    GRANT SELECT(id,password_hash,auth_version,deleted_at), UPDATE(updated_at), DELETE ON public.users TO nexus_account_deletion_owner;
    GRANT SELECT(id,participant_ids,kind), UPDATE(last_message_at), DELETE ON public.conversations TO nexus_account_deletion_owner;
    GRANT SELECT(conversation_id), UPDATE(conversation_id) ON public.waves TO nexus_account_deletion_owner;
    GRANT SELECT(reviewed_by), UPDATE(reviewed_by) ON public.user_id_verifications TO nexus_account_deletion_owner;
    GRANT INSERT(provider,kind,subject_hash) ON public.analytics_external_deletion_requests TO nexus_account_deletion_owner;
    GRANT SELECT(conversation_id,user_id,role,joined_at,left_at), UPDATE(role) ON public.conversation_members TO nexus_account_deletion_owner;
    GRANT INSERT(user_id) ON public.account_cleanup_outbox TO nexus_account_deletion_owner;
  `);
  await admin.query('ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) OWNER TO nexus_account_deletion_owner');
  await admin.query('REVOKE CREATE ON SCHEMA public FROM nexus_account_deletion_owner');
  await admin.query('REVOKE ALL ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM PUBLIC, anon, authenticated, service_role, nexus_staging_runtime');
  await admin.query('GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker');
  const {Client}=require('pg');
  const probe=new Client({host:'127.0.0.1',port:5432,database:'nexa_qa_bootstrap',user:'nexus_staging_deletion_worker',password:pw});
  let capabilityEvidence;
  try {
    await probe.connect();
    for(const statement of [
      'SELECT id FROM public.users', 'SELECT password_hash FROM public.users',
      'DELETE FROM public.users WHERE false','DELETE FROM public.conversations WHERE false',
      'UPDATE public.user_id_verifications SET reviewed_by=NULL WHERE false',
      'INSERT INTO public.account_cleanup_outbox(user_id) VALUES(gen_random_uuid())',
      'SELECT * FROM public.claim_account_cleanup()',
      'SET ROLE nexus_account_deletion_owner','SET ROLE nexus_staging_migrator',
      'CREATE TABLE public.qa_forbidden_deletion(id integer)',
    ]) await assert.rejects(probe.query(statement),{code:'42501'});
    const {rows:[acl]}=await admin.query(`SELECT p.prosecdef, o.rolcanlogin,
      o.rolsuper OR o.rolcreaterole OR o.rolcreatedb OR o.rolreplication OR o.rolbypassrls AS elevated,
      has_schema_privilege(o.oid,'public','CREATE') AS owner_create,
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member=o.oid OR roleid=o.oid) AS memberships,
      has_function_privilege('nexus_staging_runtime',p.oid,'EXECUTE') AS runtime_execute,
      has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
      has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
      has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute
      FROM pg_proc p JOIN pg_roles o ON o.oid=p.proowner
      WHERE p.oid='public.delete_account_atomic(uuid,text,integer)'::regprocedure`);
    assert.deepEqual(acl,{prosecdef:true,rolcanlogin:false,elevated:false,owner_create:false,memberships:false,
      runtime_execute:false,anon_execute:false,authenticated_execute:false,service_execute:false});
    const {rows:[fixture]}=await owner.query("INSERT INTO public.users(email,display_name,visibility,date_of_birth) VALUES('qa-capability-epoch@example.invalid','QA capability','private','1990-01-01') RETURNING id,auth_version");
    try {
      assert.deepEqual((await probe.query('SELECT public.delete_account_atomic($1,NULL,$2) AS outcome',[fixture.id,fixture.auth_version+1])).rows,[{outcome:'credentials_changed'}]);
      assert.equal((await owner.query('SELECT id FROM public.users WHERE id=$1',[fixture.id])).rowCount,1);
      assert.equal((await owner.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[fixture.id])).rowCount,0);
    } finally { await owner.query('DELETE FROM public.users WHERE id=$1',[fixture.id]); }
    capabilityEvidence={atomicDeletionCapabilityAcl:true,directWorkerOperationsDenied:10,credentialMismatchPreservedAccount:true,restrictedNoLoginOwnerVerified:true,unactivatedCapabilityDenied:true};
    process.stdout.write(JSON.stringify({...capabilityEvidence,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n');
  } finally { await probe.end(); }
  // Disposable-only fault injection after enqueue and all user-delete cascades.
  await owner.query(`CREATE FUNCTION public.qa_reject_account_delete() RETURNS trigger
    LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $qa$
    BEGIN IF OLD.display_name='QA Rollback Fault' THEN RAISE EXCEPTION 'QA injected deletion failure'; END IF; RETURN OLD; END; $qa$;
    CREATE TRIGGER qa_reject_account_delete AFTER DELETE ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.qa_reject_account_delete()`);
  const observerPassword=randomBytes(32).toString('hex');
  await admin.query("CREATE ROLE nexus_qa_cleanup_observer LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+observerPassword+"'");
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_qa_cleanup_observer');
  await admin.query('GRANT USAGE ON SCHEMA public TO nexus_qa_cleanup_observer');
  await owner.query('GRANT SELECT(user_id,status) ON public.account_cleanup_outbox TO nexus_qa_cleanup_observer');
  const moderationPassword=randomBytes(32).toString('hex');
  await admin.query("CREATE ROLE nexus_qa_moderation LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+moderationPassword+"'");
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_qa_moderation');
  await admin.query('GRANT USAGE ON SCHEMA public, extensions TO nexus_qa_moderation');
  await owner.query(`
    GRANT SELECT(id, user_id, status, selfie_url, id_front_url, id_back_url, created_at, reviewed_by,
      reviewed_at, rejection_reason, face_similarity, selfie_face_count, id_front_face_count,
      selfie_face_confidence, id_front_face_confidence, rekognition_status, rekognition_error, rekognition_at),
      UPDATE(status, reviewed_by, reviewed_at, rejection_reason) ON public.user_id_verifications TO nexus_qa_moderation;
    GRANT SELECT(id, reporter_id, target_type, target_id, reason, status, created_at, reviewed_at),
      UPDATE(status, reviewed_by, reviewed_at, review_note) ON public.content_abuse_reports TO nexus_qa_moderation;
    GRANT SELECT(id, display_name, verification_level, id_verified_at),
      UPDATE(id_verification_status, id_verified_at, verification_level, updated_at) ON public.users TO nexus_qa_moderation;
    GRANT SELECT(id, author_id, caption, media_url, deleted_at), UPDATE(deleted_at) ON public.stories TO nexus_qa_moderation;

    REVOKE SELECT(user_id, status, selfie_url, id_front_url, id_back_url, created_at, reviewed_by,
      reviewed_at, rejection_reason, face_similarity, selfie_face_count, id_front_face_count,
      selfie_face_confidence, id_front_face_confidence, rekognition_status, rekognition_error, rekognition_at),
      UPDATE(status, reviewed_by, reviewed_at, rejection_reason) ON public.user_id_verifications FROM nexus_staging_runtime;
    -- The public upsert still needs SELECT on its conflict key, reason and status.
    REVOKE SELECT(id, created_at, reviewed_at),
      UPDATE(status, reviewed_by, reviewed_at, review_note) ON public.content_abuse_reports FROM nexus_staging_runtime;
    REVOKE UPDATE(id_verified_at) ON public.users FROM nexus_staging_runtime;
  `);
  const db=(user,password)=>'postgresql://'+user+':'+password+'@127.0.0.1:5432/nexa_qa_bootstrap';
  // Whitelist environment: no inherited provider/production secrets or endpoints.
  const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',GITHUB_ACTIONS:'true',NODE_ENV:'test',
    QA_MODERATION_DATABASE_URL:db('nexus_qa_moderation',moderationPassword),
    QA_CLEANUP_OBSERVER_URL:db('nexus_qa_cleanup_observer',observerPassword),
    NEXUS_GATE_23D_DISPOSABLE:'1',DATABASE_URL:db('nexus_staging_runtime',runtimePassword),
    ACCOUNT_DELETION_DATABASE_URL:db('nexus_staging_deletion_worker',pw),ACCOUNT_DELETION_REQUIRE_WORKER:'true',
    REDIS_URL:'redis://127.0.0.1:6379/15',JWT_SECRET:randomBytes(48).toString('hex'),
    ANALYTICS_HMAC_KEY:randomBytes(32).toString('hex'),NEXUS_REQUIRE_ADULT_AGE:'true',
    POSTHOG_ENABLED:'false',POSTHOG_PRIVACY_ENABLED:'false',SOCKET_IO_REDIS_ADAPTER:'false'};
  const result=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--detectOpenHandles','--runTestsByPath','src/qa-gate-2-3d.integration.spec.ts','src/modules/stories/stories-cleanup.service.spec.ts'],{cwd:join(__dirname,'..'),env,stdio:'inherit',timeout:240000});
  if(result.error||result.status!==0) {
    process.stderr.write('Gate 2.3D child exit: '+JSON.stringify({status:result.status,signal:result.signal,errorCode:result.error?.code??null})+'\n');
    throw new Error('Gate 2.3D HTTP/socket rehearsal failed');
  }
  const jobs=await owner.query("SELECT o.user_id FROM public.account_cleanup_outbox o JOIN public.users u ON u.id=o.user_id");
  assert.equal(jobs.rowCount,0,'No surviving user may have an account cleanup job');
  const committed=await owner.query("SELECT count(*)::int AS n FROM public.account_cleanup_outbox WHERE status='queued'");
  assert.equal(committed.rows[0].n,2,'Each successful HTTP deletion should persist one cleanup job');
  await owner.query('DROP TRIGGER qa_reject_account_delete ON public.users; DROP FUNCTION public.qa_reject_account_delete()');
  const evidence={...capabilityEvidence,gate:'2.3D',disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',httpSocketTestsPassed:true,accountTransactionRollbackVerified:true,intermediateQueueRollbackVerified:true,committedCleanupJobVerified:true};
  process.stdout.write(JSON.stringify(evidence)+'\n');
  return evidence;
}
module.exports={verifyGate23d};
