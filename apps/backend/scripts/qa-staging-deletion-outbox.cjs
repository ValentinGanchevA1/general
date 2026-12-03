'use strict';

/** Disposable queue protocol experiment, not the application deletion implementation. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function prepareFixture(admin, owner) {
  await admin.query('CREATE SCHEMA qa_deletion AUTHORIZATION nexus_staging_migrator');
  await owner.query(`
    CREATE TABLE qa_deletion.subjects (
      id uuid PRIMARY KEY,
      pending boolean NOT NULL DEFAULT false
    );
    CREATE TABLE qa_deletion.outbox (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      subject_id uuid NOT NULL UNIQUE,
      status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','leased','completed','failed')),
      attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
      next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      lease_token uuid,
      lease_until timestamptz,
      completed_at timestamptz,
      CHECK ((status = 'leased') = (lease_token IS NOT NULL AND lease_until IS NOT NULL)),
      CHECK ((status = 'completed') = (completed_at IS NOT NULL))
    );
    GRANT USAGE ON SCHEMA qa_deletion TO nexus_staging_runtime, nexus_qa_deletion_worker;
    GRANT SELECT (id, pending), UPDATE (pending) ON qa_deletion.subjects TO nexus_staging_runtime;
    GRANT INSERT (subject_id) ON qa_deletion.outbox TO nexus_staging_runtime;
    -- Fixed, schema-qualified SQL; no caller-supplied SQL or search path.
    CREATE FUNCTION qa_deletion.claim_job()
    RETURNS TABLE(id uuid, subject_id uuid, attempts integer, lease_token uuid)
    LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
    AS $body$
      WITH candidate AS (
        SELECT o.id FROM qa_deletion.outbox o
        WHERE o.attempts < 3 AND ((o.status='queued' AND o.next_attempt_at <= clock_timestamp())
          OR (o.status='leased' AND o.lease_until <= clock_timestamp()))
        ORDER BY o.next_attempt_at, o.id LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      UPDATE qa_deletion.outbox o SET status='leased', attempts=o.attempts+1,
        lease_token=gen_random_uuid(), lease_until=clock_timestamp()+interval '60 seconds'
      FROM candidate c WHERE o.id=c.id
      RETURNING o.id, o.subject_id, o.attempts, o.lease_token
    $body$;

    CREATE FUNCTION qa_deletion.finish_job(job_id uuid, token uuid)
    RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
    AS $body$
      WITH changed AS (
        UPDATE qa_deletion.outbox o SET status='completed', completed_at=clock_timestamp(),
          lease_token=NULL, lease_until=NULL
        WHERE o.id=job_id AND o.status='leased' AND o.lease_token=token
          AND o.lease_until > clock_timestamp()
        RETURNING 1
      ) SELECT count(*)::integer FROM changed
    $body$;

    CREATE FUNCTION qa_deletion.retry_job(job_id uuid, token uuid)
    RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
    AS $body$
      WITH changed AS (
        UPDATE qa_deletion.outbox o
        SET status=CASE WHEN o.attempts >= 3 THEN 'failed' ELSE 'queued' END,
          next_attempt_at=clock_timestamp()+interval '30 seconds', lease_token=NULL, lease_until=NULL
        WHERE o.id=job_id AND o.status='leased' AND o.lease_token=token
          AND o.lease_until > clock_timestamp()
        RETURNING 1
      ) SELECT count(*)::integer FROM changed
    $body$;

    CREATE FUNCTION qa_deletion.reap_expired_jobs()
    RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
    AS $body$
      WITH expired AS (
        SELECT o.id FROM qa_deletion.outbox o
        WHERE o.status='leased' AND o.attempts=3 AND o.lease_until <= clock_timestamp()
        ORDER BY o.lease_until, o.id LIMIT 10 FOR UPDATE SKIP LOCKED
      ), changed AS (
        UPDATE qa_deletion.outbox o SET status='failed', lease_token=NULL, lease_until=NULL
        FROM expired e WHERE o.id=e.id RETURNING 1
      ) SELECT count(*)::integer FROM changed
    $body$;

    REVOKE ALL ON FUNCTION qa_deletion.claim_job(), qa_deletion.finish_job(uuid,uuid),
      qa_deletion.retry_job(uuid,uuid), qa_deletion.reap_expired_jobs()
      FROM PUBLIC, anon, authenticated, service_role, nexus_staging_runtime;
    GRANT EXECUTE ON FUNCTION qa_deletion.claim_job(), qa_deletion.finish_job(uuid,uuid),
      qa_deletion.retry_job(uuid,uuid), qa_deletion.reap_expired_jobs() TO nexus_qa_deletion_worker;
  `);
}

async function enqueue(runtime, subjectId, commit) {
  await runtime.query('BEGIN');
  try {
    const changed = await runtime.query(
      'UPDATE qa_deletion.subjects SET pending=true WHERE id=$1', [subjectId],
    );
    assert.equal(changed.rowCount, 1);
    await runtime.query(
      'INSERT INTO qa_deletion.outbox (subject_id) VALUES ($1) ON CONFLICT DO NOTHING', [subjectId],
    );
    await runtime.query(commit ? 'COMMIT' : 'ROLLBACK');
  } catch (error) {
    await runtime.query('ROLLBACK');
    throw error;
  }
}

async function verifyAtomicAcceptance(owner, runtime) {
  const subjectId = randomUUID();
  await owner.query('INSERT INTO qa_deletion.subjects (id) VALUES ($1)', [subjectId]);
  await enqueue(runtime, subjectId, false);
  const stateSql = `SELECT s.pending, (SELECT count(*)::integer FROM qa_deletion.outbox o
    WHERE o.subject_id=s.id) AS jobs FROM qa_deletion.subjects s WHERE s.id=$1`;
  assert.deepEqual((await owner.query(stateSql, [subjectId])).rows, [{ pending: false, jobs: 0 }]);
  await enqueue(runtime, subjectId, true);
  await enqueue(runtime, subjectId, true);
  assert.deepEqual((await owner.query(stateSql, [subjectId])).rows, [{ pending: true, jobs: 1 }]);
  return subjectId;
}

async function claim(worker) {
  const result = await worker.query('SELECT * FROM qa_deletion.claim_job()');
  return result.rows[0] ?? null;
}

async function finish(worker, job) {
  const { rows } = await worker.query('SELECT qa_deletion.finish_job($1,$2) AS changed', [job.id, job.lease_token]);
  return rows[0]?.changed;
}

async function retry(worker, job) {
  const { rows } = await worker.query('SELECT qa_deletion.retry_job($1,$2) AS changed', [job.id, job.lease_token]);
  return rows[0]?.changed;
}

async function reap(worker) {
  const { rows } = await worker.query('SELECT qa_deletion.reap_expired_jobs() AS changed');
  return rows[0]?.changed;
}

async function verifyLeaseProtocol(owner, first, second, subjectId) {
  const claims = await Promise.all([claim(first), claim(second)]);
  assert.equal(claims.filter(Boolean).length, 1);
  const original = claims.find(Boolean);
  assert.ok(original, 'One worker must acquire the job');
  assert.equal(original.subject_id, subjectId);
  assert.equal(original.attempts, 1);
  assert.equal(await finish(second, { ...original, lease_token: randomUUID() }), 0);
  assert.equal(await retry(second, { ...original, lease_token: randomUUID() }), 0);
  assert.equal(await reap(second), 0);
  // Advance only the disposable fixture's lease; no wall-clock sleeps.
  await owner.query("UPDATE qa_deletion.outbox SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1", [original.id]);
  const recovered = await claim(second);
  assert.ok(recovered, 'Expired lease must be recoverable');
  assert.equal(recovered.id, original.id);
  assert.equal(recovered.attempts, 2);
  assert.notEqual(recovered.lease_token, original.lease_token);
  assert.equal(await finish(first, original), 0);
  assert.equal(await retry(first, original), 0);
  assert.equal(await retry(second, recovered), 1);
  assert.equal(await claim(first), null);
  await owner.query("UPDATE qa_deletion.outbox SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [original.id]);
  const finalJob = await claim(first);
  assert.ok(finalJob, 'Retry must become available');
  assert.equal(finalJob.attempts, 3);
  assert.equal(await finish(second, recovered), 0);
  assert.equal(await finish(first, finalJob), 1);
  assert.equal(await finish(first, finalJob), 0);
  assert.equal(await claim(second), null);
  const { rows } = await owner.query(
    'SELECT status, attempts, completed_at IS NOT NULL AS completed FROM qa_deletion.outbox WHERE id=$1', [original.id],
  );
  assert.deepEqual(rows, [{ status: 'completed', attempts: 3, completed: true }]);
}

async function verifyExhaustion(owner, runtime, worker) {
  const subjectId = randomUUID();
  await owner.query('INSERT INTO qa_deletion.subjects (id) VALUES ($1)', [subjectId]);
  await enqueue(runtime, subjectId, true);
  for (let attempt=1; attempt<=3; attempt+=1) {
    const job = await claim(worker);
    assert.ok(job, 'Retryable fixture must be claimable');
    assert.equal(job.subject_id, subjectId);
    assert.equal(job.attempts, attempt);
    assert.equal(await retry(worker, job), 1);
    await owner.query("UPDATE qa_deletion.outbox SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [job.id]);
  }
  assert.equal(await claim(worker), null);
  const { rows } = await owner.query('SELECT status, attempts FROM qa_deletion.outbox WHERE subject_id=$1', [subjectId]);
  assert.deepEqual(rows, [{ status: 'failed', attempts: 3 }]);
}

async function verifyLastLeaseRecovery(owner, runtime, first, second) {
  const subjectId = randomUUID();
  await owner.query('INSERT INTO qa_deletion.subjects (id) VALUES ($1)', [subjectId]);
  await enqueue(runtime, subjectId, true);
  let last;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    last = await claim(first);
    assert.ok(last, 'Fixture must be claimable');
    assert.equal(last.subject_id, subjectId);
    assert.equal(last.attempts, attempt);
    if (attempt < 3) {
      await owner.query("UPDATE qa_deletion.outbox SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1", [last.id]);
      assert.equal(await reap(second), 0);
    }
  }
  assert.ok(last);
  assert.equal(await reap(second), 0);
  await owner.query("UPDATE qa_deletion.outbox SET lease_until=clock_timestamp()-interval '1 second' WHERE id=$1", [last.id]);
  assert.equal(await claim(second), null);
  const counts = await Promise.all([reap(first), reap(second)]);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), 1);
  assert.equal(await reap(first), 0);
  assert.equal(await finish(first, last), 0);
  assert.equal(await retry(first, last), 0);
  const { rows } = await owner.query(
    'SELECT status, attempts, lease_token, lease_until, completed_at FROM qa_deletion.outbox WHERE id=$1', [last.id],
  );
  assert.deepEqual(rows, [{ status: 'failed', attempts: 3, lease_token: null, lease_until: null, completed_at: null }]);
}

async function verifyRoutineAcl(owner) {
  const { rows } = await owner.query(`
    SELECT p.proname, p.prosecdef, p.proconfig,
      has_function_privilege('nexus_qa_deletion_worker',p.oid,'EXECUTE') AS worker_allowed,
      has_function_privilege('nexus_staging_runtime',p.oid,'EXECUTE') AS runtime_allowed,
      has_function_privilege('anon',p.oid,'EXECUTE') AS anon_allowed,
      has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_allowed,
      has_function_privilege('service_role',p.oid,'EXECUTE') AS service_allowed,
      EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f',p.proowner))) a
        WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_allowed
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='qa_deletion'
    ORDER BY p.proname
  `);
  assert.equal(rows.length, 4);
  for (const row of rows) {
    assert.equal(row.prosecdef, true);
    assert.deepEqual(row.proconfig, ['search_path=pg_catalog, pg_temp']);
    assert.equal(row.worker_allowed, true);
    assert.equal(row.runtime_allowed, false);
    assert.equal(row.anon_allowed, false);
    assert.equal(row.authenticated_allowed, false);
    assert.equal(row.service_allowed, false);
    assert.equal(row.public_allowed, false);
  }
}

async function verifyPrivileges(runtime, worker) {
  for (const sql of [
    'SELECT id FROM qa_deletion.outbox',
    "UPDATE qa_deletion.outbox SET status='completed' WHERE false",
    'DELETE FROM qa_deletion.outbox WHERE false',
    'DELETE FROM public.users WHERE false',
    'DELETE FROM public.conversations WHERE false',
    'SELECT * FROM qa_deletion.claim_job()',
    'SELECT qa_deletion.finish_job(gen_random_uuid(),gen_random_uuid())',
    'SELECT qa_deletion.retry_job(gen_random_uuid(),gen_random_uuid())',
    'SELECT qa_deletion.reap_expired_jobs()',
  ]) {
    await assert.rejects(runtime.query(sql), { code: '42501' });
  }
  for (const sql of [
    'SELECT id, lease_token FROM qa_deletion.outbox',
    "UPDATE qa_deletion.outbox SET status='completed', completed_at=clock_timestamp() WHERE false",
    'UPDATE qa_deletion.outbox SET attempts=0 WHERE false',
    'INSERT INTO qa_deletion.outbox (subject_id) VALUES (gen_random_uuid())',
    'UPDATE qa_deletion.outbox SET subject_id=gen_random_uuid() WHERE false',
    'DELETE FROM qa_deletion.outbox WHERE false',
    'SELECT id FROM qa_deletion.subjects',
    'SELECT id FROM public.users',
    'DELETE FROM public.users WHERE false',
    'DELETE FROM public.conversations WHERE false',
    'CREATE TABLE public.qa_deletion_forbidden(id integer)',
    'SET ROLE nexus_staging_migrator',
  ]) {
    await assert.rejects(worker.query(sql), { code: '42501' });
  }
}

async function verifyDeletionOutbox(admin, owner, runtime, first, second) {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1') {
    throw new Error('Deletion outbox rehearsal requires disposable CI opt-in');
  }
  await prepareFixture(admin, owner);
  await verifyPrivileges(runtime, first);
  await verifyRoutineAcl(owner);
  const subjectId = await verifyAtomicAcceptance(owner, runtime);
  await verifyLeaseProtocol(owner, first, second, subjectId);
  await verifyExhaustion(owner, runtime, first);
  await verifyLastLeaseRecovery(owner, runtime, first, second);
  process.stdout.write(JSON.stringify({
    outboxAtomicRollbackAndCommit: true, duplicateRequestCollapsed: true,
    competingWorkerClaimsExclusive: true, expiredLeaseRecovered: true,
    staleLeaseCompletionAndRetryDenied: true, delayedRetryVerified: true,
    completedJobNotReclaimed: true, retryExhaustionVerified: true,
    directWorkerQueueAccessDenied: true, routineAclAndSearchPathVerified: true,
    incorrectLeaseTokenDenied: true, finalExpiredLeaseRecoveredAsFailed: true,
    deniedOperations: 21, disposition: 'DISPOSABLE_QUEUE_PROTOCOL_ONLY_NOT_ACCOUNT_DELETION_SIGNOFF',
  }, null, 2) + '\n');
}

module.exports = { verifyDeletionOutbox };
