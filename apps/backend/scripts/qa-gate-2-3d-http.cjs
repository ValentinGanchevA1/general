'use strict';
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {join}=require('node:path');
const {prepareGate24a1}=require('./qa-gate-2-4a1-security.cjs');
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
  // FOR UPDATE needs one UPDATE column; do not grant full-table UPDATE.
  await owner.query('GRANT SELECT(id,password_hash,auth_version,deleted_at), UPDATE(updated_at), DELETE ON public.users TO nexus_staging_deletion_worker');
  await owner.query('GRANT SELECT(id,participant_ids), UPDATE(last_message_at), DELETE ON public.conversations TO nexus_staging_deletion_worker');
  await owner.query('GRANT SELECT(conversation_id), UPDATE(conversation_id) ON public.waves TO nexus_staging_deletion_worker');
  await owner.query('GRANT SELECT(reviewed_by), UPDATE(reviewed_by) ON public.user_id_verifications TO nexus_staging_deletion_worker');
  await owner.query('GRANT INSERT(provider,kind,subject_hash) ON public.analytics_external_deletion_requests TO nexus_staging_deletion_worker');
  const securityEnv=await prepareGate24a1(admin,owner,runtimePassword,pw);
  const db=(user,password)=>'postgresql://'+user+':'+password+'@127.0.0.1:5432/nexa_qa_bootstrap';
  // Whitelist environment: no inherited provider/production secrets or endpoints.
  const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',GITHUB_ACTIONS:'true',NODE_ENV:'test',
    NEXUS_GATE_23D_DISPOSABLE:'1',...securityEnv,DATABASE_URL:db('nexus_staging_runtime',runtimePassword),
    ACCOUNT_DELETION_DATABASE_URL:db('nexus_staging_deletion_worker',pw),ACCOUNT_DELETION_REQUIRE_WORKER:'true',
    REDIS_URL:'redis://127.0.0.1:6379/15',JWT_SECRET:randomBytes(48).toString('hex'),
    ANALYTICS_HMAC_KEY:randomBytes(32).toString('hex'),NEXUS_REQUIRE_ADULT_AGE:'true',
    POSTHOG_ENABLED:'false',POSTHOG_PRIVACY_ENABLED:'false',SOCKET_IO_REDIS_ADAPTER:'false'};
  const result=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--detectOpenHandles','--runTestsByPath','src/qa-gate-2-3d.integration.spec.ts','src/modules/stories/stories-cleanup.service.spec.ts','src/config/security-data-sources.spec.ts'],{cwd:join(__dirname,'..'),env,stdio:'inherit',timeout:240000});
  if(result.error||result.status!==0) {
    process.stderr.write('Gate 2.3D child exit: '+JSON.stringify({status:result.status,signal:result.signal,errorCode:result.error?.code??null})+'\n');
    throw new Error('Gate 2.3D HTTP/socket rehearsal failed');
  }
  // Unit mocks must not inherit scoped DB URLs or require live connections.
  const unitEnv={PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',NODE_ENV:'test'};
  const unit=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--detectOpenHandles','--runTestsByPath','src/modules/id-verification/id-verification.service.spec.ts','src/modules/id-verification/admin.guard.spec.ts','src/modules/id-verification/gateways/id-verification.gateway.spec.ts'],{cwd:join(__dirname,'..'),env:unitEnv,stdio:'inherit',timeout:120000});
  if(unit.error||unit.status!==0)throw new Error('Gate 2.4A.2 authorization unit regression failed');
  process.stdout.write(JSON.stringify({gate:'2.4A.2',disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',authorizationRegressionPassed:true})+'\n');
  process.stdout.write(JSON.stringify({gate:'2.4A.1',disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',hardenedHttpSocketTestsPassed:true})+'\n');
  process.stdout.write(JSON.stringify({gate:'2.3D',disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',httpSocketTestsPassed:true})+'\n');
}
module.exports={verifyGate23d};
