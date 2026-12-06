'use strict';

/** Extension of the disposable restricted-login experiment; never a deployment ACL script. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function assertFixtureIdentity(client, expectedRole) {
  const { rows: [row] } = await client.query(`
    SELECT current_database() = 'nexa_qa_bootstrap' AS db_ok,
      session_user::text AS login_role, current_user::text AS effective_role,
      NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication) AS restricted
    FROM pg_roles WHERE rolname=current_user
  `);
  assert.equal(row?.db_ok, true);
  assert.equal(row.login_role, expectedRole);
  assert.equal(row.effective_role, expectedRole);
  assert.equal(row.restricted, true);
}

async function applyExtension(owner) {
  // Explicit table-level candidates from the pinned source review. No blanket
  // grants; account deletion, routine privileges and provider ACLs are separate.
  await owner.query(`
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_photos,
      public.device_tokens, public.notification_frequency_caps, public.friend_requests,
      public.analytics_subjects TO nexus_staging_runtime;
    GRANT SELECT, INSERT, UPDATE ON public.notification_preferences,
      public.user_id_verifications TO nexus_staging_runtime;
    GRANT SELECT, INSERT, DELETE ON public.follows, public.analytics_events
      TO nexus_staging_runtime;
    GRANT SELECT ON public.user_strikes, public.user_gamification,
      public.user_achievements, public.social_links, public.geofences,
      public.waves, public.gifts, public.alerts, public.pulse_check_ins,
      public.pulse_place_trends TO nexus_staging_runtime;
    GRANT INSERT, DELETE ON public.user_blocks, public.friendships TO nexus_staging_runtime;
  `);
}

async function createFixtureUser(runtime, email) {
  const { rows: [row] } = await runtime.query(
    `INSERT INTO users (email, password_hash, display_name, visibility, date_of_birth)
      VALUES ($1, $2, $3, 'private', $4) RETURNING id`,
    [email, 'disposable-fixture-not-a-login-hash', 'QA fixture', '1990-01-01'],
  );
  assert.ok(row?.id, 'Fixture user insert must return an id');
  return row.id;
}

async function verifySocialSql(runtime, a, b) {
  // UUID text is ASCII; an explicit lexical comparison matches PostgreSQL UUID ordering.
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  assert.notEqual(low, high);
  const { rows: [request] } = await runtime.query(
    `INSERT INTO friend_requests (requester_id, addressee_id, status)
       VALUES ($1, $2, 'pending') RETURNING id`, [a, b],
  );
  assert.ok(request?.id, 'Friend request insert must return an id');
  const locked = await runtime.query(
    `SELECT id, requester_id, addressee_id, status FROM friend_requests
       WHERE id = $1 FOR UPDATE`, [request.id],
  );
  assert.equal(locked.rows[0]?.addressee_id, b);
  await runtime.query(
    `INSERT INTO friendships (user_low_id, user_high_id) VALUES ($1, $2)
      ON CONFLICT (user_low_id, user_high_id) DO NOTHING`, [low, high],
  );
  assert.equal((await runtime.query('DELETE FROM friend_requests WHERE id = $1', [request.id])).rowCount, 1);
  await runtime.query(
    `INSERT INTO follows (follower_id, followee_id) VALUES ($1, $2), ($2, $1)
       ON CONFLICT DO NOTHING`, [a, b],
  );
  await runtime.query(
    `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)
       ON CONFLICT (blocker_id, blocked_id) DO NOTHING`, [a, b],
  );
  assert.equal((await runtime.query(
    `DELETE FROM follows WHERE (follower_id = $1 AND followee_id = $2)
       OR (follower_id = $2 AND followee_id = $1)`, [a, b],
  )).rowCount, 2);
  assert.equal((await runtime.query(
    'DELETE FROM friendships WHERE user_low_id = $1 AND user_high_id = $2', [low, high],
  )).rowCount, 1);
  assert.equal((await runtime.query(
    'DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [a, b],
  )).rowCount, 1);
}

async function verifyProfileSql(runtime, userId) {
  const { rows: [photo] } = await runtime.query(
    `INSERT INTO user_photos (user_id, url, position)
      VALUES ($1, $2, (SELECT COALESCE(MAX(position), 0) + 1 FROM user_photos WHERE user_id = $1))
      RETURNING id`, [userId, 'https://example.invalid/fixture.jpg'],
  );
  assert.ok(photo?.id, 'Photo insert must return an id');
  assert.equal((await runtime.query(
    'UPDATE user_photos SET position = $1 WHERE id = $2 AND user_id = $3', [2, photo.id, userId],
  )).rowCount, 1);
  assert.equal((await runtime.query(
    'DELETE FROM user_photos WHERE id = $1 AND user_id = $2', [photo.id, userId],
  )).rowCount, 1);
}

async function verifyNotificationsSql(runtime, userId) {
  const token = 'qa-fixture-' + randomUUID();
  const register = `INSERT INTO device_tokens (user_id, platform, token, last_seen_at)
     VALUES ($1, $2, $3, NOW()) ON CONFLICT (user_id, token) DO UPDATE SET last_seen_at = NOW()`;
  await runtime.query(register, [userId, 'android', token]);
  await runtime.query(register, [userId, 'android', token]);
  const { rows } = await runtime.query('SELECT token FROM device_tokens WHERE user_id = $1', [userId]);
  assert.deepEqual(rows.map((row) => row.token), [token]);
  await runtime.query(
    `INSERT INTO notification_preferences (user_id, channel, enabled, updated_at)
       VALUES ($1, $2, $3, NOW()) ON CONFLICT (user_id, channel)
       DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`, [userId, 'digest', true],
  );
  const capSql = `WITH pruned AS (
    DELETE FROM notification_frequency_caps WHERE expires_at <= NOW() RETURNING 1
  ), consumed AS (
    INSERT INTO notification_frequency_caps
      (user_id, channel, window_bucket, send_count, expires_at, updated_at)
    VALUES ($1, $2, $3, 1, NOW() + ($5 * INTERVAL '1 second'), NOW())
    ON CONFLICT (user_id, channel, window_bucket) DO UPDATE SET
      send_count = LEAST(notification_frequency_caps.send_count + 1, $4 + 1),
      expires_at = GREATEST(notification_frequency_caps.expires_at, EXCLUDED.expires_at),
      updated_at = NOW()
    RETURNING send_count
  ) SELECT send_count <= $4 AS allowed FROM consumed`;
  const parameters = [userId, 'digest', Math.floor(Date.now() / 86400000), 1, 172800];
  assert.equal((await runtime.query(capSql, parameters)).rows[0]?.allowed, true);
  assert.equal((await runtime.query(capSql, parameters)).rows[0]?.allowed, false);
  assert.equal((await runtime.query(
    'DELETE FROM device_tokens WHERE user_id = $1 AND token = $2', [userId, token],
  )).rowCount, 1);
}

async function verifyTransaction(runtime) {
  const firstEmail = 'qa-' + randomUUID() + '@example.invalid';
  const secondEmail = 'qa-' + randomUUID() + '@example.invalid';
  await runtime.query('BEGIN');
  try {
    const a = await createFixtureUser(runtime, firstEmail);
    const b = await createFixtureUser(runtime, secondEmail);
    await verifySocialSql(runtime, a, b);
    await verifyProfileSql(runtime, a);
    await verifyNotificationsSql(runtime, a);
  } finally {
    await runtime.query('ROLLBACK');
  }
  assert.equal((await runtime.query('SELECT id FROM users WHERE email IN ($1, $2)',
    [firstEmail, secondEmail])).rowCount, 0);
}

async function verifyExtendedPlans(runtime) {
  const id = randomUUID();
  await runtime.query(
    'EXPLAIN (COSTS OFF) SELECT id, status FROM user_id_verifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [id],
  );
  await runtime.query('EXPLAIN (COSTS OFF) SELECT * FROM pulse_place_trends LIMIT 0');
  await runtime.query(
    "EXPLAIN (COSTS OFF) DELETE FROM analytics_events WHERE received_at < NOW() - ($1::int * INTERVAL '1 day')", [30],
  );
  await runtime.query(
    `EXPLAIN (COSTS OFF) DELETE FROM analytics_subjects s
       WHERE s.updated_at < NOW() - ($1::int * INTERVAL '1 day')
       AND NOT EXISTS (SELECT 1 FROM analytics_events e WHERE e.subject_hash = s.subject_hash)`, [30],
  );
}

async function verifyBoundary(runtime) {
  // The common role must never directly delete accounts or conversations.
  // Dedicated capability evidence is evaluated later by the parent rehearsal.
  for (const statement of [
    'DELETE FROM public.users WHERE false',
    'DELETE FROM public.conversations WHERE false',
    'SELECT filename FROM public.schema_migrations',
    'UPDATE public.schema_migrations SET filename=filename WHERE false',
    'UPDATE public.user_blocks SET blocker_id=blocker_id WHERE false',
    'TRUNCATE public.user_id_verifications',
    'CREATE TABLE public.qa_extended_forbidden_probe(id integer)',
  ]) {
    await assert.rejects(runtime.query(statement), { code: '42501' });
  }
}

async function verifyRuntimeExtension(owner, runtime) {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1') {
    throw new Error('Extension rehearsal requires explicit disposable CI opt-in');
  }
  await assertFixtureIdentity(owner, 'nexus_staging_migrator');
  await assertFixtureIdentity(runtime, 'nexus_staging_runtime');
  await applyExtension(owner);
  await verifyTransaction(runtime);
  await verifyExtendedPlans(runtime);
  await verifyBoundary(runtime);
  process.stdout.write(JSON.stringify({
    additionalRelations: 19, widenedExistingRelations: 2,
    candidateRelationTotal: 38, socialProfileNotificationSqlRollback: true,
    extendedSqlPlans: 4, extendedDeniedOperations: 7,
    directRuntimeDeletionDenied: true,
    deletionCapabilityEvidence: 'PENDING_LATER_REHEARSAL',
    disposition: 'EXTENDED_CANDIDATE_ONLY_NOT_RUNTIME_PRIVILEGE_SIGNOFF',
  }, null, 2) + '\n');
  return { directRuntimeDeletionDenied: true };
}

module.exports = { verifyRuntimeExtension };
