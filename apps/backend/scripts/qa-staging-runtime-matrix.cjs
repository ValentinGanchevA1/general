'use strict';

/** Scoped, disposable-only capability experiment. Not a deployment ACL script. */
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');

async function assertFixtureIdentity(client, role) {
  const { rows: [row] } = await client.query(`
    SELECT current_database() = 'nexa_qa_bootstrap' AS db_ok,
      session_user::text AS login_role, current_user::text AS effective_role,
      NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication) AS restricted
    FROM pg_roles WHERE rolname=current_user
  `);
  assert.equal(row?.db_ok, true);
  assert.equal(row.login_role, role);
  assert.equal(row.effective_role, role);
  assert.equal(row.restricted, true);
}

async function applyCandidateGrants(owner) {
  // Explicit relations only; table-level candidate derived from the reviewed
  // source subset. No blanket ALL TABLES, routine, sequence or schema grants.
  await owner.query(`
    GRANT SELECT, INSERT, UPDATE ON public.users, public.refresh_tokens,
      public.events, public.event_attendees, public.event_poll_votes,
      public.event_questions, public.conversations, public.conversation_reads,
      public.conversation_members, public.listings, public.trade_offers TO nexus_staging_runtime;
    GRANT SELECT, INSERT ON public.event_polls, public.event_poll_options,
      public.event_question_upvotes, public.messages TO nexus_staging_runtime;
    GRANT SELECT, INSERT, DELETE ON public.trade_favorites TO nexus_staging_runtime;
    GRANT SELECT ON public.user_blocks, public.friendships,
      public.v_discoverable_entity TO nexus_staging_runtime;
  `);
}

async function verifyAuthSql(runtime) {
  // Same statement shapes as AuthService.register, issueTokens, refresh and
  // login. This exercises SQL, not password hashing, JWT or NestJS endpoints.
  const email = 'qa-' + randomUUID() + '@example.invalid';
  const family = randomUUID();
  const tokenHash = createHash('sha256').update(randomUUID()).digest('hex');
  await runtime.query('BEGIN');
  try {
    const { rows: [user] } = await runtime.query(
      `INSERT INTO users (email, password_hash, display_name, visibility, date_of_birth)
       VALUES ($1, $2, $3, 'private', $4)
       RETURNING id, email, password_hash, display_name, avatar_url, verification_level, auth_version`,
      [email, 'disposable-fixture-not-a-login-hash', 'QA fixture', '1990-01-01'],
    );
    assert.ok(user?.id);
    const { rows: [loggedIn] } = await runtime.query(
      `SELECT id, email, password_hash, display_name, avatar_url, verification_level, auth_version
       FROM users WHERE email = $1 AND deleted_at IS NULL LIMIT 1`,
      [email],
    );
    assert.equal(loggedIn?.id, user.id);
    const { rows: [token] } = await runtime.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, family, expires_at, auth_version)
       SELECT id, $2, $3, $4, auth_version FROM users
       WHERE id = $1 AND auth_version = $5 AND deleted_at IS NULL FOR SHARE
       RETURNING id`,
      [user.id, tokenHash, family, new Date(Date.now() + 3600000).toISOString(), user.auth_version],
    );
    assert.ok(token?.id);
    const claimSql = `UPDATE refresh_tokens SET revoked_at = NOW()
       WHERE token_hash = $1 AND expires_at > NOW() AND revoked_at IS NULL
       RETURNING id, user_id, family, revoked_at, auth_version`;
    const claim = await runtime.query(claimSql, [tokenHash]);
    assert.equal(claim.rows[0]?.user_id, user.id);
    assert.equal(claim.rows[0]?.family, family);
    assert.equal((await runtime.query(claimSql, [tokenHash])).rowCount, 0);
  } finally {
    await runtime.query('ROLLBACK');
  }
  const check = await runtime.query('SELECT id FROM users WHERE email = $1', [email]);
  assert.equal(check.rowCount, 0);
}

async function verifyCorePlans(runtime) {
  // EXPLAIN without ANALYZE validates representative SQL planning and
  // privilege requirements, without executing the event/chat/trade mutations.
  const id = randomUUID();
  await runtime.query(`
    EXPLAIN (COSTS OFF) SELECT id FROM v_discoverable_entity
      WHERE ST_DWithin(location, ST_SetSRID(ST_MakePoint(0,0),4326)::geography,1000)
      LIMIT 1
  `);
  await runtime.query(
    `EXPLAIN (COSTS OFF) SELECT e.id FROM events e
       WHERE e.id = $1 AND NOT EXISTS (SELECT 1 FROM user_blocks ub
         WHERE ub.blocker_id = $2 AND ub.blocked_id = e.host_id) FOR UPDATE`,
    [id, id],
  );
  await runtime.query(
    `EXPLAIN (COSTS OFF) INSERT INTO event_attendees (event_id, user_id, status)
       VALUES ($1, $2, $3) ON CONFLICT (event_id, user_id)
       DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()`,
    [id, id, 'going'],
  );
  await runtime.query(
    `EXPLAIN (COSTS OFF) INSERT INTO messages (conversation_id, sender_id, body, type)
       VALUES ($1, $2, $3, 'text')
       RETURNING id, conversation_id, sender_id, body, type, location, location_session_id, created_at`,
    [id, id, 'QA fixture'],
  );
  await runtime.query(
    `EXPLAIN (COSTS OFF) INSERT INTO conversation_reads (conversation_id, user_id, last_read_at)
       VALUES ($1, $2, NOW()) ON CONFLICT (conversation_id, user_id)
       DO UPDATE SET last_read_at = EXCLUDED.last_read_at`,
    [id, id],
  );
  await runtime.query(
    `EXPLAIN (COSTS OFF) SELECT id FROM listings WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
    [id],
  );
  await runtime.query(
    `EXPLAIN (COSTS OFF) INSERT INTO trade_offers
       (listing_id, buyer_id, offer_cents, message, status, last_actor)
       VALUES ($1, $2, $3, $4, 'pending', 'buyer')
       ON CONFLICT (listing_id, buyer_id)
       DO UPDATE SET offer_cents = EXCLUDED.offer_cents, message = EXCLUDED.message,
         status = 'pending', last_actor = 'buyer', updated_at = NOW()
       WHERE trade_offers.status = 'pending' RETURNING id`,
    [id, id, 100, 'QA fixture'],
  );
  await runtime.query(
    `EXPLAIN (COSTS OFF) DELETE FROM trade_favorites WHERE listing_id = $1 AND user_id = $2`,
    [id, id],
  );
}

async function verifyDenied(runtime) {
  const statements = [
    'SELECT filename FROM public.schema_migrations',
    'UPDATE public.schema_migrations SET filename=filename WHERE false',
    'DELETE FROM public.users WHERE false',
    'UPDATE public.user_blocks SET blocker_id=blocker_id WHERE false',
    'SELECT id FROM public.device_tokens LIMIT 0',
    'CREATE TABLE public.qa_matrix_forbidden_probe(id integer)',
    'TRUNCATE public.messages',
  ];
  for (const statement of statements) {
    await assert.rejects(runtime.query(statement), { code: '42501' });
  }
}

async function verifyRuntimeMatrix(owner, runtime) {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1') {
    throw new Error('Matrix rehearsal requires explicit disposable CI opt-in');
  }
  await assertFixtureIdentity(owner, 'nexus_staging_migrator');
  await assertFixtureIdentity(runtime, 'nexus_staging_runtime');
  await applyCandidateGrants(owner);
  await verifyAuthSql(runtime);
  await verifyCorePlans(runtime);
  await verifyDenied(runtime);
  process.stdout.write(JSON.stringify({
    reviewedRelationCount: 19,
    authSqlTransactionAndRollback: true,
    coreSqlPlans: 8,
    deniedOperations: 7,
    disposition: 'SCOPED_CANDIDATE_ONLY_NOT_RUNTIME_PRIVILEGE_SIGNOFF',
  }, null, 2) + '\n');
}

module.exports = { verifyRuntimeMatrix };
