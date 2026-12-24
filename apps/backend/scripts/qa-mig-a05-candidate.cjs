'use strict';

// Invoked only by the existing loopback disposable rehearsal, after 0081 has
// been staged and the original capability and migration evidence has passed.
const assert = require('node:assert/strict');
const { DataSource } = require('typeorm');
const { deletionCapabilityMetadataSql } = require('../.mig-a05-build/config/deletion-capability-metadata');
const { executeDeletionCapability } = require('../.mig-a05-build/modules/users/account-deletion-capability');

async function verifyCandidate(admin, worker, workerUrl) {
  // Synthetic ACL provisioning only. The baseline image installs extensions
  // in public: default PUBLIC EXECUTE must not be mistaken for an app grant.
  await admin.query('REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC');
  await admin.query('CREATE ROLE nexus_qa_mig_a05_probe NOLOGIN NOINHERIT');
  const metadata = async () => (await worker.query(deletionCapabilityMetadataSql())).rows;
  assert.deepEqual(await metadata(), [{ok:true}], 'candidate exact ACL');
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
  for (const [apply, revert] of drifts) {
    await admin.query(apply);
    try { assert.deepEqual(await metadata(), [{ok:false}], 'drift must fail closed'); }
    finally { await admin.query(revert); }
    assert.deepEqual(await metadata(), [{ok:true}], 'restored candidate exact ACL');
  }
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
  return {gate:'MIG-A05-candidate',exactMetadata:true,driftDenials:drifts.length,restorations:drifts.length,
    realPoolExecution:true,credentialMismatchPreserved:true,atomicDeletionAndOutboxVerified:true,
    disposition:'DISPOSABLE_ONLY_RUNTIME_WIRING_PENDING'};
}
module.exports = { verifyCandidate };
