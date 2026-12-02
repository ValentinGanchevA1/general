'use strict';
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');

const {verifyFixture,fixtureUser,assertDenied,assertApiIsolation,withRollback}=require('./qa-staging-acl-fixtures.cjs');

async function verifyReset(runtime, user) {
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  const allowance = `WITH pruned AS (
    DELETE FROM public.password_reset_rate_limits WHERE updated_at < NOW() - INTERVAL '2 hours' RETURNING 1
  ), allowance AS (
    INSERT INTO public.password_reset_rate_limits
      (subject_hash,window_started_at,request_count,cooldown_until,updated_at)
    VALUES ($1,NOW(),1,NOW()+INTERVAL '60 seconds',NOW())
    ON CONFLICT(subject_hash) DO UPDATE SET
      window_started_at=CASE WHEN password_reset_rate_limits.window_started_at <= NOW()-INTERVAL '1 hour' THEN NOW() ELSE password_reset_rate_limits.window_started_at END,
      request_count=CASE WHEN password_reset_rate_limits.window_started_at <= NOW()-INTERVAL '1 hour' THEN 1 ELSE password_reset_rate_limits.request_count+1 END,
      cooldown_until=NOW()+INTERVAL '60 seconds',updated_at=NOW()
    WHERE password_reset_rate_limits.window_started_at <= NOW()-INTERVAL '1 hour'
       OR (password_reset_rate_limits.cooldown_until <= NOW() AND password_reset_rate_limits.request_count < 5)
    RETURNING 1
  ) SELECT EXISTS(SELECT 1 FROM allowance) AS allowed`;
  assert.equal((await runtime.query(allowance,[hash])).rows[0].allowed,true);
  assert.equal((await runtime.query(allowance,[hash])).rows[0].allowed,false);
  const id = randomUUID();
  await runtime.query(`INSERT INTO public.password_reset_requests(user_id,id,code_hash,expires_at,delivery_ciphertext)
    SELECT id,$2,'qa-hash',NOW()+INTERVAL '15 minutes','qa-fixture' FROM public.users
    WHERE email=$1 AND deleted_at IS NULL AND password_hash IS NOT NULL
    ON CONFLICT(user_id) DO UPDATE SET id=EXCLUDED.id,code_hash=EXCLUDED.code_hash,
    expires_at=EXCLUDED.expires_at,delivery_ciphertext=EXCLUDED.delivery_ciphertext,attempts=0`,[user.email,id]);
  const claim=randomUUID();
  const result=await runtime.query(`WITH candidate AS (
    SELECT r.user_id FROM public.password_reset_requests r JOIN public.users u ON u.id=r.user_id
    WHERE r.delivery_ciphertext IS NOT NULL ORDER BY r.next_delivery_at FOR UPDATE OF r SKIP LOCKED LIMIT 1
  ) UPDATE public.password_reset_requests r SET delivery_claim=$1,delivery_lease_until=NOW()+INTERVAL '1 minute'
    FROM candidate c WHERE r.user_id=c.user_id RETURNING r.id`,[claim]);
  assert.deepEqual(result.rows,[{id}]);
  assert.equal((await runtime.query('UPDATE public.password_reset_requests SET attempts=attempts+1 WHERE id=$1',[id])).rowCount,1);
  assert.equal((await runtime.query('DELETE FROM public.password_reset_requests WHERE id=$1',[id])).rowCount,1);
  assert.equal((await runtime.query('DELETE FROM public.password_reset_rate_limits WHERE subject_hash=$1',[hash])).rowCount,1);
}

async function verifyReport(runtime, reporter, target) {
  const {rows:[row]}=await runtime.query(`INSERT INTO public.content_abuse_reports(reporter_id,target_type,target_id,reason)
    VALUES ($1,'user',$2,'spam') ON CONFLICT(reporter_id,target_type,target_id)
    DO UPDATE SET reason=EXCLUDED.reason RETURNING id`,[reporter.id,target.id]);
  assert.equal((await runtime.query("SELECT id FROM public.content_abuse_reports WHERE id=$1 FOR UPDATE",[row.id])).rowCount,1);
  assert.equal((await runtime.query("UPDATE public.content_abuse_reports SET status='reviewed',reviewed_by=$2,reviewed_at=clock_timestamp() WHERE id=$1",[row.id,reporter.id])).rowCount,1);
}

async function verifyRuntimeGapAudit(owner,runtime) {
  await verifyFixture(owner,'nexus_staging_migrator');
  await verifyFixture(runtime,'nexus_staging_runtime');
  await assertDenied(runtime, [
    'SELECT id FROM public.password_reset_requests LIMIT 0',
    'SELECT subject_hash FROM public.password_reset_rate_limits LIMIT 0',
    'SELECT id FROM public.content_abuse_reports LIMIT 0',
  ]);
  await owner.query(`
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.password_reset_requests, public.password_reset_rate_limits TO nexus_staging_runtime;
    GRANT SELECT, INSERT, UPDATE ON public.content_abuse_reports TO nexus_staging_runtime;
  `);
  await withRollback(runtime, async () => {
    const a=await fixtureUser(runtime);
    const b=await fixtureUser(runtime);
    await verifyReset(runtime,a);
    await verifyReport(runtime,a,b);
  });
  await assertDenied(runtime, [
    'DELETE FROM public.content_abuse_reports WHERE false',
    'TRUNCATE public.password_reset_requests',
    'DELETE FROM public.users WHERE false',
    'DELETE FROM public.conversations WHERE false',
    'SELECT filename FROM public.schema_migrations',
    'SET ROLE nexus_staging_migrator',
  ]);
  await assertApiIsolation(owner, ['password_reset_requests','password_reset_rate_limits','content_abuse_reports']);
  process.stdout.write(JSON.stringify({passwordResetLedger:true,passwordResetClaim:true,contentReportLifecycle:true,
    deniedBeforeGrant:3,negativeRuntimeChecks:6,apiRoleGrantsDenied:true,
    disposition:'SCOPED_AUTH_SAFETY_CANDIDATE_NOT_FULL_RUNTIME_SIGNOFF'})+'\n');
}
module.exports={verifyRuntimeGapAudit};
