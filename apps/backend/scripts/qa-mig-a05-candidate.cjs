'use strict';

// Invoked only by the existing loopback disposable rehearsal, after 0081 has
// been staged and the original capability and migration evidence has passed.
const assert = require('node:assert/strict');
require('reflect-metadata');
const { DataSource } = require('typeorm');
const { AccountDeletionWorker } = require('../.mig-a05-build/modules/users/account-deletion-worker');
const { prepareWorkerTlsFixture } = require('./qa-worker-tls-fixture.cjs');
const { deletionCapabilityMetadataSql } = require('../.mig-a05-build/config/deletion-capability-metadata');
const { workerCapabilityRelationAclSql, capabilityOwnerRelationAclSql } = require('../.mig-a05-build/config/capability-owner-acl');
const { nonPublicWorkerAclSql } = require('../.mig-a05-build/config/non-public-worker-acl');
const { executeDeletionCapability } = require('../.mig-a05-build/modules/users/account-deletion-capability');

async function verifyCandidate(admin, worker, workerUrl) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_MIG_A04_DISPOSABLE,'1');
  assert.equal(admin.host,'127.0.0.1');
  assert.equal(admin.database,'nexa_qa_bootstrap');
  assert.equal(admin.user,'nexa_qa');
  assert.equal(workerUrl.hostname,'127.0.0.1');
  assert.equal(workerUrl.port,'5432');
  assert.equal(workerUrl.pathname,'/nexa_qa_bootstrap');
  assert.equal(workerUrl.username,'nexus_staging_deletion_worker');
  assert.equal(worker.host,'127.0.0.1');
  assert.equal(worker.database,'nexa_qa_bootstrap');
  // Match the existing staging-role rehearsal: only application routines
  // are in public; extensions are in their own approved namespace.
  await admin.query('REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC');
  await admin.query('CREATE ROLE nexus_qa_mig_a05_probe NOLOGIN NOINHERIT');
  const metadata = async () => (await worker.query(deletionCapabilityMetadataSql())).rows;
  const initial = await metadata();
  if (initial.length !== 1 || initial[0].ok !== true) {
    const {rows:[diagnostic]} = await worker.query(`SELECT
      (true ${workerCapabilityRelationAclSql()}) AS worker_relations,
      (true ${nonPublicWorkerAclSql()}) AS worker_nonpublic,
      (SELECT (true ${capabilityOwnerRelationAclSql('deletion')}) FROM pg_catalog.pg_roles o WHERE o.rolname='nexus_account_deletion_owner') AS owner_relations,
      (SELECT (true ${nonPublicWorkerAclSql()}) FROM pg_catalog.pg_roles o WHERE o.rolname='nexus_account_deletion_owner') AS owner_nonpublic,
      (SELECT count(*)::int FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.oid IS DISTINCT FROM pg_catalog.to_regprocedure('public.delete_account_atomic(uuid,text,integer)')
       AND pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')) AS other_public_routines,
      (SELECT count(*)::int FROM pg_catalog.pg_namespace n CROSS JOIN pg_catalog.pg_roles r
       WHERE n.nspname IN ('public','extensions') AND NOT r.rolsuper AND r.rolname<>'pg_database_owner'
       AND r.oid<>(SELECT datdba FROM pg_catalog.pg_database WHERE datname=current_database())
       AND pg_catalog.has_schema_privilege(r.oid,n.oid,'CREATE')) AS untrusted_schema_creators
      FROM pg_catalog.pg_roles o WHERE o.rolname=current_user`);
    console.log(JSON.stringify({gate:'MIG-A05',phase:'initial-metadata',...diagnostic}));
  }
  assert.deepEqual(initial, [{ok:true}], 'candidate exact ACL');
  const drifts = [
    ['GRANT SELECT(id) ON public.users TO nexus_staging_deletion_worker',
      'REVOKE SELECT(id) ON public.users FROM nexus_staging_deletion_worker'],
    ['GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO PUBLIC',
      'REVOKE EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM PUBLIC'],
    ['GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker WITH GRANT OPTION',
      'REVOKE GRANT OPTION FOR EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM nexus_staging_deletion_worker'],
    ['GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_qa_mig_a05_probe',
      'REVOKE EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM nexus_qa_mig_a05_probe'],
    ['GRANT SELECT(email) ON public.users TO nexus_account_deletion_owner',
      'REVOKE SELECT(email) ON public.users FROM nexus_account_deletion_owner'],
    ['GRANT CREATE ON SCHEMA public TO nexus_qa_mig_a05_probe',
      'REVOKE CREATE ON SCHEMA public FROM nexus_qa_mig_a05_probe'],
    ['ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) SET search_path=public,pg_catalog',
      'ALTER FUNCTION public.delete_account_atomic(uuid,text,integer) SET search_path=pg_catalog,public,extensions,pg_temp'],
    ['GRANT nexus_qa_mig_a05_probe TO nexus_staging_deletion_worker',
      'REVOKE nexus_qa_mig_a05_probe FROM nexus_staging_deletion_worker'],
    ['GRANT EXECUTE ON FUNCTION public.g88_slugify(text) TO nexus_staging_deletion_worker',
      'REVOKE EXECUTE ON FUNCTION public.g88_slugify(text) FROM nexus_staging_deletion_worker'],
  ];
  let driftIndex = 0;
  for (const [apply, revert] of drifts) {
    driftIndex += 1;
    console.log(JSON.stringify({gate:'MIG-A05',phase:'drift',index:driftIndex}));
    await admin.query(apply);
    try { assert.deepEqual(await metadata(), [{ok:false}], 'drift must fail closed'); }
    finally { await admin.query(revert); }
    assert.deepEqual(await metadata(), [{ok:true}], 'restored candidate exact ACL');
  }
  console.log(JSON.stringify({gate:'MIG-A05',phase:'pool-runtime'}));
  const db = new DataSource({ type:'postgres', url:workerUrl.href, ssl:false, entities:[], synchronize:false,
    extra:{max:1,connectionTimeoutMillis:5000,query_timeout:30000} });
  await db.initialize();
  try {
    const {rows:[subject]} = await admin.query("INSERT INTO public.users(email,display_name,visibility,date_of_birth) VALUES('qa-mig-a05@example.invalid','QA runtime capability','private','1990-01-01') RETURNING id,auth_version");
    const verify = async runner => {
      const rows = await runner.query("SELECT current_database() AS db, session_user::text AS login, current_user::text AS effective, inet_server_addr()::text AS addr");
      assert.equal(rows.length,1);
      assert.equal(rows[0].db,'nexa_qa_bootstrap');
      assert.equal(rows[0].login,'nexus_staging_deletion_worker');
      assert.equal(rows[0].effective,'nexus_staging_deletion_worker');
      assert.ok(rows[0].addr); // targetUrl already pins the runner-local container port
    };
    const snapshot = {password_hash:null,auth_version:subject.auth_version};
    const invoke = s => executeDeletionCapability(db,subject.id,s,verify);
    const code = expected => e => e.getResponse?.().code === expected;
    await assert.rejects(invoke({...snapshot,auth_version:subject.auth_version+1}),code('account.credentials_changed'));
    await admin.query(drifts[0][0]);
    try { await assert.rejects(invoke(snapshot),code('account.deletion_unavailable')); }
    finally { await admin.query(drifts[0][1]); }
    assert.equal((await admin.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).rowCount,1);
    assert.equal((await admin.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[subject.id])).rowCount,0);
    await invoke(snapshot);
    assert.equal((await admin.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).rowCount,0);
    assert.equal((await admin.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[subject.id])).rowCount,1);
    await assert.rejects(invoke(snapshot),code('account.not_found'));
  } finally { await db.destroy(); }
  // Exercise the real AccountDeletionWorker with the existing isolated TLS
  // fixture. No runtime database fallback and no persistent TLS changes.
  console.log(JSON.stringify({gate:'MIG-A05',phase:'real-worker-tls'}));
  const certificates = await prepareWorkerTlsFixture(admin);
  const {Client} = require('pg');
  const {checkServerIdentity} = require('node:tls');
  const {capabilityWorkerReadonlyMetadataSql} = require('../.mig-a05-build/config/capability-worker-readonly-metadata');
  const readonlyClient = new Client({connectionString:workerUrl.href,ssl:{ca:certificates.trusted,rejectUnauthorized:true,
    checkServerIdentity:(_host,cert)=>checkServerIdentity('127.0.0.1',cert)},connectionTimeoutMillis:5000,query_timeout:30000});
  await readonlyClient.connect();
  try {
    const sql = capabilityWorkerReadonlyMetadataSql('deletion','disposable-ci');
    assert.deepEqual((await readonlyClient.query(sql)).rows,[{ok:false}]);
    await readonlyClient.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      assert.deepEqual((await readonlyClient.query(sql)).rows,[{ok:true}]);
      assert.deepEqual((await readonlyClient.query(capabilityWorkerReadonlyMetadataSql('deletion','managed-staging'))).rows,[{ok:false}]);
    } finally { await readonlyClient.query('ROLLBACK'); }
  } finally {await readonlyClient.end();}
  console.log(JSON.stringify({gate:'MIG-A05.4-B-readonly',worker:'deletion',verifiedTls:true,readOnly:true,wrongScopeDenied:true,rollbackAndClose:true}));
  const originalEnv = process.env;
  const runtimeUrl = new URL(process.env.NEXUS_MIG_A04_URL);
  const secureWorkerUrl = new URL(workerUrl);
  secureWorkerUrl.searchParams.set('sslmode','require');
  let fallbackCalls = 0;
  const legacy = {createQueryRunner(){ fallbackCalls += 1; throw new Error('Legacy fallback forbidden'); }};
  const {rows:[subject]} = await admin.query("INSERT INTO public.users(email,display_name,visibility,date_of_birth) VALUES('qa-mig-a05-worker@example.invalid','QA real worker','private','1990-01-01') RETURNING id,auth_version");
  const snapshot = {password_hash:null,auth_version:subject.auth_version};
  const code = expected => e => e.getResponse?.().code === expected;
  let rejectedWorker;
  let actualWorker;
  try {
    process.env = {...originalEnv,NODE_ENV:'production',DATABASE_URL:runtimeUrl.href,
      ACCOUNT_DELETION_DATABASE_URL:secureWorkerUrl.href,ACCOUNT_DELETION_REQUIRE_WORKER:'true',
      DATABASE_SSL_CA_PEM:certificates.untrusted};
    delete process.env.RENDER_SERVICE_ID;
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    rejectedWorker = new AccountDeletionWorker(legacy);
    await assert.rejects(rejectedWorker.delete(subject.id,snapshot),code('account.deletion_unavailable'));
    assert.equal((await admin.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).rowCount,1);
    process.env.DATABASE_SSL_CA_PEM = certificates.trusted;
    actualWorker = new AccountDeletionWorker(legacy);
    await assert.rejects(actualWorker.delete(subject.id,{...snapshot,auth_version:snapshot.auth_version+1}),code('account.credentials_changed'));
    await admin.query(drifts[0][0]);
    try { await assert.rejects(actualWorker.delete(subject.id,snapshot),code('account.deletion_unavailable')); }
    finally { await admin.query(drifts[0][1]); }
    assert.equal((await admin.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).rowCount,1);
    await actualWorker.delete(subject.id,snapshot);
    assert.equal((await admin.query('SELECT id FROM public.users WHERE id=$1',[subject.id])).rowCount,0);
    assert.equal((await admin.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1',[subject.id])).rowCount,1);
    await assert.rejects(actualWorker.delete(subject.id,snapshot),code('account.not_found'));
    delete process.env.ACCOUNT_DELETION_DATABASE_URL;
    await assert.rejects(actualWorker.delete(subject.id,snapshot),code('account.deletion_unavailable'));
    assert.equal(fallbackCalls,0);
  } finally {
    try { await actualWorker?.onModuleDestroy(); await rejectedWorker?.onModuleDestroy(); }
    finally { process.env = originalEnv; }
  }
  console.log(JSON.stringify({gate:'MIG-A05.2',realWorker:true,verifiedTls:true,untrustedCaDenied:true,
    metadataDriftDenied:true,stickyBinding:true,noLegacyFallback:true,atomicDeletionAndOutboxVerified:true,
    disposition:'DISPOSABLE_ONLY_NO_MANAGED_AUTHORIZATION'}));
  const {verifyCleanupParity} = require('./qa-mig-a05-cleanup.cjs');
  await verifyCleanupParity(admin,certificates);
  const {verifyConcurrency} = require('./qa-mig-a05-concurrency.cjs');
  await verifyConcurrency(admin,workerUrl,certificates);
  const {verifyHttp}=require('./qa-mig-a05-http.cjs');
  await verifyHttp(admin,workerUrl,certificates);
  return {gate:'MIG-A05-candidate',exactMetadata:true,driftDenials:drifts.length,restorations:drifts.length,
    realPoolExecution:true,credentialMismatchPreserved:true,atomicDeletionAndOutboxVerified:true,
    disposition:'DISPOSABLE_ONLY_MANAGED_AND_RELEASE_GATES_PENDING'};
}
module.exports = { verifyCandidate };
