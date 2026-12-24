'use strict';
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {join}=require('node:path');
const {verifyInf09c}=require('./qa-inf-09c-privileged.cjs');
const {verifyFinalC2Acl}=require('./qa-c2-final-acl-overlay.cjs');
const {prepareWorkerTlsFixture}=require('./qa-worker-tls-fixture.cjs');
const {transitionStaging}=require('./qa-mig-a05-staging-transition.cjs');
async function verifyGate23d(admin,owner,runtimePassword,cleanupFixturePassword) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  if(typeof cleanupFixturePassword!=='string'||!/^[0-9a-f]{64}$/.test(cleanupFixturePassword)) throw new Error('Missing disposable cleanup role credential');
  for(const [client,role] of [[admin,'nexa_qa'],[owner,'nexus_staging_migrator']]){
    const {rows:[r]}=await client.query("SELECT current_database() AS db,session_user::text AS role,current_user::text AS effective,inet_server_addr() IS NOT NULL AS tcp");
    assert.deepEqual(r,{db:'nexa_qa_bootstrap',role,effective:role,tcp:true});
  }
  const pw=randomBytes(32).toString('hex');
  await admin.query("CREATE ROLE nexus_staging_deletion_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pw+"'");
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_staging_deletion_worker');
  await admin.query('GRANT USAGE ON SCHEMA public, extensions TO nexus_staging_deletion_worker');
  // FOR UPDATE needs one UPDATE column; do not grant full-table UPDATE.
  await owner.query('GRANT SELECT(id,password_hash,auth_version,deleted_at), UPDATE(updated_at), DELETE ON public.users TO nexus_staging_deletion_worker');
  await owner.query('GRANT SELECT(id,participant_ids,kind), UPDATE(last_message_at), DELETE ON public.conversations TO nexus_staging_deletion_worker');
  await owner.query('GRANT SELECT(conversation_id), UPDATE(conversation_id) ON public.waves TO nexus_staging_deletion_worker');
  await owner.query('GRANT SELECT(reviewed_by), UPDATE(reviewed_by) ON public.user_id_verifications TO nexus_staging_deletion_worker');
  await owner.query('GRANT INSERT(provider,kind,subject_hash) ON public.analytics_external_deletion_requests TO nexus_staging_deletion_worker');
  await owner.query('GRANT SELECT(conversation_id,user_id,role,joined_at,left_at), UPDATE(role) ON public.conversation_members TO nexus_staging_deletion_worker');
  await owner.query('GRANT INSERT(user_id) ON public.account_cleanup_outbox TO nexus_staging_deletion_worker');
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

  `);
  const finalC2=await verifyFinalC2Acl(owner);
  process.stdout.write(JSON.stringify(finalC2)+'\n');
  const analyticsPassword=randomBytes(32).toString('hex');
  const inf09c=await verifyInf09c(admin,owner,pw,moderationPassword,runtimePassword,analyticsPassword);
  process.stdout.write(JSON.stringify(inf09c)+'\n');
  const db=(user,password)=>'postgresql://'+user+':'+password+'@127.0.0.1:5432/nexa_qa_bootstrap';
  const tls=await prepareWorkerTlsFixture(admin);
  await transitionStaging(admin,owner,db('nexus_staging_runtime',runtimePassword),db('nexus_staging_deletion_worker',pw),tls);
  // Whitelist environment: no inherited provider/production secrets or endpoints.
  const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',GITHUB_ACTIONS:'true',NODE_ENV:'test',
    MODERATION_DATABASE_URL:db('nexus_qa_moderation',moderationPassword),
    ANALYTICS_PRIVACY_DATABASE_URL:db('nexus_qa_analytics_privacy',analyticsPassword),
    QA_CLEANUP_OBSERVER_URL:db('nexus_qa_cleanup_observer',observerPassword),
    NEXUS_GATE_23D_DISPOSABLE:'1',NEXUS_MIG_A05_STAGING_CANDIDATE:'1',DATABASE_SSL_CA_PEM:tls.trusted,DATABASE_URL:db('nexus_staging_runtime',runtimePassword),
    ACCOUNT_DELETION_DATABASE_URL:db('nexus_staging_deletion_worker',pw),ACCOUNT_DELETION_REQUIRE_WORKER:'true',
    REDIS_URL:'redis://127.0.0.1:6379/15',JWT_SECRET:randomBytes(48).toString('hex'),
    ANALYTICS_HMAC_KEY:randomBytes(32).toString('hex'),NEXUS_REQUIRE_ADULT_AGE:'true',
    PASSWORD_RESET_SECRET:randomBytes(32).toString('hex'),
    SENDGRID_API_KEY:'disposable-mail-transport-disabled',SENDGRID_FROM_EMAIL:'qa-recovery@example.invalid',
    POSTHOG_ENABLED:'false',POSTHOG_PRIVACY_ENABLED:'false',SOCKET_IO_REDIS_ADAPTER:'false'};
  const result=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--detectOpenHandles','--runTestsByPath','src/qa-gate-2-3d.integration.spec.ts','src/modules/stories/stories-cleanup.service.spec.ts','src/common/privileged-db-connections.spec.ts','src/modules/analytics/posthog-privacy.service.spec.ts','src/modules/events/event-reviews.service.spec.ts','src/modules/id-verification/id-verification.service.spec.ts','src/modules/id-verification/trust-ops.service.spec.ts','src/modules/content-reports/content-reports.service.spec.ts','src/modules/content-reports/content-reports.controller.spec.ts'],{cwd:join(__dirname,'..'),env,stdio:'inherit',timeout:240000});
  if(result.error||result.status!==0) {
    process.stderr.write('Gate 2.3D child exit: '+JSON.stringify({status:result.status,signal:result.signal,errorCode:result.error?.code??null})+'\n');
    throw new Error('Gate 2.3D HTTP/socket rehearsal failed');
  }
  const jobs=await owner.query("SELECT o.user_id FROM public.account_cleanup_outbox o JOIN public.users u ON u.id=o.user_id");
  assert.equal(jobs.rowCount,0,'No surviving user may have an account cleanup job');
  const committed=await owner.query("SELECT count(*)::int AS n FROM public.account_cleanup_outbox WHERE status='queued'");
  assert.equal(committed.rows[0].n,4,'Two HTTP deletions and two concurrent deletion scenarios must each persist one cleanup job');
  await owner.query('DROP TRIGGER qa_reject_account_delete ON public.users; DROP FUNCTION public.qa_reject_account_delete()');
  process.stdout.write(JSON.stringify({gate:'2.3D',migrationCount:75,capabilityCandidate:true,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',httpSocketTestsPassed:true,accountTransactionRollbackVerified:true,intermediateQueueRollbackVerified:true,committedCleanupJobVerified:true,linkedWaveRollbackAndDeletionVerified:true})
    +'\n'+JSON.stringify({gate:'INF-09C.4-5',analyticsApplicationRoutingVerified:true,eventModerationHttpRoutingVerified:true,missingAndMismatchedCredentialsDenied:true,externalProviderNetworkCalls:0,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})
    +'\n'+JSON.stringify({gate:'INF-09C.6',idVerificationModerationRoutingVerified:true,contentReportModerationRoutingVerified:true,noLegacyModerationOverride:true,missingRuntimeAndCrossRoleCredentialsDenied:true,publicFlowsRemainAvailable:true,privilegedStateUnchangedOnFailure:true,idempotentRetryFailsClosed:true,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n'+JSON.stringify({gate:'INF-09C.7-candidate',migrationCount:75,independentSessionsVerified:true,bothLockOrdersVerified:true,linkedWaveOrphanChecksPassed:true,concurrentRollbackRetryVerified:true,durableOutboxVerified:true,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n');
  // Disposable-only owner separation, after original INF recovery/HTTP assertions.
  // The old 0077 migration bytes remain unchanged; 0081 has replaced the two candidate cleanup bodies.
  await admin.query(`
    CREATE ROLE nexus_account_cleanup_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO nexus_account_cleanup_owner;
    GRANT SELECT(id) ON public.users TO nexus_account_cleanup_owner;
    GRANT SELECT(user_id,status,attempts,next_attempt_at,lease_token,lease_until),
      UPDATE(status,attempts,next_attempt_at,lease_token,lease_until,completed_at)
      ON public.account_cleanup_outbox TO nexus_account_cleanup_owner;
    ALTER FUNCTION public.claim_account_cleanup() OWNER TO nexus_account_cleanup_owner;
    ALTER FUNCTION public.finish_account_cleanup(uuid,uuid,boolean) OWNER TO nexus_account_cleanup_owner;
    ALTER FUNCTION public.reap_account_cleanup() OWNER TO nexus_account_cleanup_owner;
  `);
  // Separate child preserves the original 99-test gate and its outbox assertions.
  // Only the already-created disposable roles are used; no managed credentials.
  const poolEnv={PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',GITHUB_ACTIONS:'true',NODE_ENV:'test',
    NODE_OPTIONS:'--dns-result-order=ipv4first',NEXUS_QA_TLS_CA_PEM:tls.trusted,NEXUS_QA_TLS_OTHER_CA_PEM:tls.untrusted,
    NEXUS_DISPOSABLE_WORKER_POOL_REHEARSAL:'1',NEXUS_MIG_A05_STAGING_CANDIDATE:'1',
    NEXUS_WORKER_POOL_ADMIN_URL:process.env.NEXUS_DISPOSABLE_DATABASE_URL,
    DATABASE_URL:db('nexus_staging_runtime',runtimePassword),
    ACCOUNT_DELETION_DATABASE_URL:db('nexus_staging_deletion_worker',pw),ACCOUNT_DELETION_REQUIRE_WORKER:'true',
    ACCOUNT_CLEANUP_DATABASE_URL:db('nexus_staging_cleanup_worker',cleanupFixturePassword),ACCOUNT_CLEANUP_ENABLED:'true'};
  const poolResult=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--detectOpenHandles','--runTestsByPath','src/modules/users/worker-runtime-pool.integration.spec.ts'],{cwd:join(__dirname,'..'),env:poolEnv,stdio:'inherit',timeout:120000});
  if(poolResult.error||poolResult.status!==0) throw new Error('REM-02B.2-D disposable worker pool rehearsal failed');
  process.stdout.write(JSON.stringify({gate:'REM-02B.2-D-candidate',migrationCount:75,workerPoolRehearsalPassed:true,transport:'disposable-loopback-plaintext-and-verified-tls',disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n');
  process.stdout.write(JSON.stringify({gate:'REM-02B.2-C.2-C-candidate',actualWorkerTlsPoolRehearsalPassed:true,certificateChainAndHostnameFailureDenied:true,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n');
  process.stdout.write(JSON.stringify({gate:'REM-02B.3-C1-candidate',standalonePgProbeRehearsalPassed:true,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n');
  process.stdout.write(JSON.stringify({gate:'REM-02B.3-C3-candidate',canonicalPgMetadataBindingPassed:true,disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'})+'\n');
}
module.exports={verifyGate23d};
