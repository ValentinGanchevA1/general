'use strict';

/** Actual migrated-schema ACL regression; disposable CI only. */
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { latLngToCell } = require('h3-js');

async function verifyIdentity(client, role) {
  // Docker port forwarding can expose a container address to PostgreSQL.
  // Check the configured client endpoint, not the server-side bind address.
  assert.equal(client.connectionParameters.host, '127.0.0.1');
  assert.equal(client.connectionParameters.port, 5432);
  const { rows: [row] } = await client.query(`
    SELECT current_database() = 'nexa_qa_bootstrap' AS db_ok,
      session_user::text AS login_role, current_user::text AS effective_role,
      inet_server_addr() IS NOT NULL AS tcp_connected,
      NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication) AS restricted
    FROM pg_roles WHERE rolname=current_user
  `);
  assert.deepEqual(row, { db_ok: true, login_role: role, effective_role: role, tcp_connected: true, restricted: true });
}

async function fixtureUser(runtime) {
  const { rows: [row] } = await runtime.query(
    "INSERT INTO public.users (email,password_hash,display_name,visibility,date_of_birth) VALUES ($1,'qa-fixture','QA','private','1990-01-01') RETURNING id",
    ['qa-' + randomUUID() + '@example.invalid'],
  );
  return row.id;
}

async function verifyLocation(runtime, conversationId, sharerId) {
  const create = `INSERT INTO public.chat_location_sessions
    (conversation_id,sharer_id,duration,ends_at,last_lat,last_lng)
    VALUES ($1,$2,'15m',$3,0,0) RETURNING id`;
  const stopped = (await runtime.query(create, [conversationId, sharerId, new Date(Date.now()+900000)])).rows[0].id;
  const expired = (await runtime.query(create, [conversationId, sharerId, new Date(Date.now()-60000)])).rows[0].id;
  assert.equal((await runtime.query(
    "UPDATE public.chat_location_sessions SET last_lat=1,last_lng=2,last_updated_at=NOW() WHERE id=$1 AND status='active'", [stopped],
  )).rowCount, 1);
  assert.deepEqual((await runtime.query(
    'SELECT last_lat,last_lng FROM public.chat_location_sessions WHERE id=$1', [stopped],
  )).rows, [{ last_lat: 1, last_lng: 2 }]);
  assert.equal((await runtime.query(
    "UPDATE public.chat_location_sessions SET status='ended',ended_at=NOW(),end_reason='stopped' WHERE id=$1 AND status='active'", [stopped],
  )).rowCount, 1);
  const sweep = `WITH candidates AS (
    SELECT id FROM public.chat_location_sessions WHERE status='active'
      AND ends_at IS NOT NULL AND ends_at <= NOW()
    ORDER BY ends_at,id LIMIT 10 FOR UPDATE SKIP LOCKED
  ) UPDATE public.chat_location_sessions s SET status='ended',ended_at=NOW(),end_reason='expired'
    FROM candidates c WHERE s.id=c.id AND s.status='active' RETURNING s.id,s.end_reason`;
  assert.deepEqual((await runtime.query(sweep)).rows, [{ id: expired, end_reason: 'expired' }]);
  assert.equal((await runtime.query(sweep)).rowCount, 0);
  assert.equal((await runtime.query(
    "UPDATE public.chat_location_sessions SET last_lat=3 WHERE id=$1 AND status='active'", [stopped],
  )).rowCount, 0);
}

async function verifyDm(runtime, a, b) {
  // Canonical UUID strings use ASCII order, matching PostgreSQL UUID ordering.
  const ids = [a, b].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  const { rows: [conversation] } = await runtime.query(
    "INSERT INTO public.conversations (participant_ids,kind) VALUES ($1::uuid[],'dm') RETURNING id", [ids],
  );
  const members = await runtime.query(
    'SELECT user_id FROM public.conversation_members WHERE conversation_id=$1 AND left_at IS NULL ORDER BY user_id',
    [conversation.id],
  );
  assert.deepEqual(members.rows.map(row => row.user_id), ids);
  const c = await fixtureUser(runtime);
  const replacement = [a,c].sort((left,right) => left < right ? -1 : left > right ? 1 : 0);
  await runtime.query('UPDATE public.conversation_members SET muted=true WHERE conversation_id=$1 AND user_id=$2',[conversation.id,b]);
  await runtime.query('UPDATE public.conversations SET participant_ids=$2::uuid[] WHERE id=$1',[conversation.id,replacement]);
  const active = async () => (await runtime.query('SELECT user_id FROM public.conversation_members WHERE conversation_id=$1 AND left_at IS NULL ORDER BY user_id',[conversation.id])).rows.map(row=>row.user_id);
  assert.deepEqual(await active(),replacement);
  assert.equal((await runtime.query('SELECT left_at IS NOT NULL AS departed FROM public.conversation_members WHERE conversation_id=$1 AND user_id=$2',[conversation.id,b])).rows[0].departed,true);
  await runtime.query('UPDATE public.conversations SET participant_ids=$2::uuid[] WHERE id=$1',[conversation.id,ids]);
  assert.deepEqual(await active(),ids);
  assert.equal((await runtime.query('SELECT muted FROM public.conversation_members WHERE conversation_id=$1 AND user_id=$2',[conversation.id,b])).rows[0].muted,true);
  return conversation.id;
}

async function verifyDeletionTrigger(owner, runtime) {
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  const rollbackHash = createHash('sha256').update(randomUUID()).digest('hex');
  const inspect = async (value) => (await owner.query(
    'SELECT provider,kind,subject_hash FROM public.analytics_external_deletion_requests WHERE subject_hash=$1', [value],
  )).rows;
  await assert.rejects(runtime.query('SELECT subject_hash FROM public.analytics_external_deletion_requests LIMIT 0'), {code:'42501'});
  for (const [value, commit] of [[rollbackHash,false],[hash,true]]) {
    await runtime.query('BEGIN');
    try {
      const user = await fixtureUser(runtime);
      await runtime.query('INSERT INTO public.analytics_subjects (user_id,subject_hash) VALUES ($1,$2)', [user,value]);
      assert.equal((await runtime.query('DELETE FROM public.analytics_subjects WHERE user_id=$1', [user])).rowCount, 1);
      assert.deepEqual(await inspect(value), []);
      await runtime.query(commit ? 'COMMIT' : 'ROLLBACK');
    } catch (error) {
      await runtime.query('ROLLBACK');
      throw error;
    }
  }
  assert.deepEqual(await inspect(rollbackHash), []);
  assert.deepEqual(await inspect(hash), [{provider:'posthog',kind:'subject',subject_hash:hash}]);
  await assert.rejects(runtime.query('SELECT subject_hash FROM public.analytics_external_deletion_requests LIMIT 0'), {code:'42501'});
  // The next rehearsal stage processes real queue rows with a controlled adapter.
  assert.equal((await owner.query(
    'DELETE FROM public.analytics_external_deletion_requests WHERE subject_hash=$1',[hash],
  )).rowCount,1);
}

async function verifyRuntimeAclExpansion(owner, runtime) {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1') {
    throw new Error('Disposable ACL expansion requires explicit CI opt-in');
  }
  await verifyIdentity(owner,'nexus_staging_migrator');
  await verifyIdentity(runtime,'nexus_staging_runtime');
  await assert.rejects(runtime.query('SELECT public.g88_slugify($1)', ['QA Topic']), {code:'42501'});
  await owner.query(`
    GRANT SELECT, INSERT, UPDATE ON public.chat_location_sessions TO nexus_staging_runtime;
    GRANT INSERT (provider,kind,subject_hash) ON public.analytics_external_deletion_requests TO nexus_staging_runtime;
    GRANT EXECUTE ON FUNCTION public.g88_slugify(text) TO nexus_staging_runtime;
  `);
  {
    assert.equal((await runtime.query('SELECT public.g88_slugify($1) AS slug',[' QA Topic! '])).rows[0].slug,'qa-topic');
    await runtime.query('BEGIN');
    try {
      const a = await fixtureUser(runtime);
      const b = await fixtureUser(runtime);
      const conversation = await verifyDm(runtime,a,b);
      await verifyLocation(runtime,conversation,a);
      // Keep the fixture within the 30-character slug input limit.
      const title = 'QA Topic ' + randomUUID().slice(0, 18);
      const h3Cells = Array.from({length:7},(_,i)=>latLngToCell(0,0,i+4));
      const {rows:[event]} = await runtime.query(
        "INSERT INTO public.events (host_id,title,starts_at,location,location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,location_h3_r8,location_h3_r9,location_h3_r10) VALUES ($1,$2,NOW()+interval '1 hour',ST_SetSRID(ST_MakePoint(0,0),4326)::geography,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
        [a,title,...h3Cells],
      );
      const slug = title.toLowerCase().replaceAll(' ','-');
      const matches = await runtime.query(
        "SELECT id,kind FROM public.v_discoverable_entity WHERE public.g88_slugify(meta->>'title')=$1",[slug],
      );
      assert.deepEqual(matches.rows,[{id:event.id,kind:'event'}]);
      await runtime.query('UPDATE public.events SET deleted_at=NOW() WHERE id=$1',[event.id]);
      assert.equal((await runtime.query(
        'SELECT id FROM public.v_discoverable_entity WHERE id=$1',[event.id],
      )).rowCount,0);
    } finally {
      await runtime.query('ROLLBACK');
    }
    await verifyDeletionTrigger(owner,runtime);
  }
  for (const sql of [
    'DELETE FROM public.chat_location_sessions WHERE false',
    'SELECT subject_hash FROM public.analytics_external_deletion_requests LIMIT 0',
    "UPDATE public.analytics_external_deletion_requests SET status='completed' WHERE false",
    'DELETE FROM public.analytics_external_deletion_requests WHERE false',
    'SELECT filename FROM public.schema_migrations',
    'UPDATE public.schema_migrations SET filename=filename WHERE false',
    'CREATE TABLE public.qa_acl_forbidden(id integer)',
    'SET ROLE nexus_staging_migrator',
  ]) await assert.rejects(runtime.query(sql), {code:'42501'});
  const {rows:[acl]} = await owner.query(`
    SELECT count(*)::int AS unexpected FROM pg_roles r
      WHERE r.rolname IN ('anon','authenticated','service_role')
      AND (has_table_privilege(r.oid,'public.chat_location_sessions','SELECT,INSERT,UPDATE,DELETE')
        OR has_any_column_privilege(r.oid,'public.analytics_external_deletion_requests','SELECT,INSERT,UPDATE')
        OR has_function_privilege(r.oid,'public.g88_slugify(text)','EXECUTE'))
  `);
  assert.equal(acl.unexpected,0);
  process.stdout.write(JSON.stringify({
    liveLocationLifecycle:true,dmMembershipTrigger:true,analyticsDeletionTriggerRollback:true,analyticsDeletionWithoutSelect:true,dmMembershipUpdateRejoin:true,
    discoveryRoutineAllowed:true,discoverySyntheticFixture:true,negativeRuntimeChecks:8,apiRoleGrantsDenied:true,
    disposition:'DISPOSABLE_ACL_EXPANSION_ONLY_NOT_REMOTE_AUTHORIZATION',
  },null,2)+'\n');
}
module.exports = { verifyRuntimeAclExpansion };
