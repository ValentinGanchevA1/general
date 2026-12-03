'use strict';
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {join}=require('node:path');
const {readFileSync}=require('node:fs');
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
  const rolePasswords = {};
  for (const role of ['nexus_staging_moderation', 'nexus_staging_account_cleanup', 'nexus_staging_billing', 'nexus_staging_story_operations', 'nexus_staging_analytics_privacy']) {
    const password = randomBytes(32).toString('hex');
    await admin.query(`CREATE ROLE ${role} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${password}'`);
    await admin.query(`GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO ${role}`);
    rolePasswords[role] = password;
  }
  await admin.query('GRANT CREATE ON DATABASE nexa_qa_bootstrap TO nexus_staging_migrator');
  try {
    await owner.query(readFileSync(join(__dirname, '../proposed-migrations/gate-2-3e-account-cleanup.sql'), 'utf8'));
  } finally {
    await admin.query('REVOKE CREATE ON DATABASE nexa_qa_bootstrap FROM nexus_staging_migrator');
  }
  await owner.query(readFileSync(join(__dirname, '../proposed-migrations/gate-2-3e-story-moderation.sql'), 'utf8'));
  await owner.query(readFileSync(join(__dirname, '../proposed-migrations/gate-2-3e-runtime-acl.sql'), 'utf8'));
  await owner.query(readFileSync(join(__dirname, '../proposed-migrations/gate-2-3f-privileges.sql'), 'utf8'));
  // Explicit column grants can survive a table-level REVOKE.
  await owner.query('GRANT SELECT (location, meta) ON public.v_discoverable_entity TO authenticated');
  await owner.query(readFileSync(join(__dirname, '../proposed-migrations/nexus-final-security.sql'), 'utf8'));
  const { rows: [view] } = await owner.query(`
    SELECT 'security_invoker=true' = ANY(reloptions) AS invoker,
      relowner = 'nexus_staging_migrator'::regrole AS expected_owner
    FROM pg_catalog.pg_class WHERE oid = 'public.v_discoverable_entity'::regclass
  `);
  assert.deepEqual(view, {invoker:true, expected_owner:true});
  // A grant on the view must not bypass the underlying billing column ACLs.
  await admin.query('BEGIN');
  try {
    await admin.query('GRANT SELECT ON public.v_discoverable_entity TO nexus_staging_billing');
    await admin.query('SET LOCAL ROLE nexus_staging_billing');
    await assert.rejects(admin.query('SELECT id FROM public.v_discoverable_entity LIMIT 1'), {code:'42501'});
  } finally {
    await admin.query('ROLLBACK');
  }

  const { rows: routines } = await owner.query(`
    SELECT p.proname, p.prosecdef, p.proconfig,
      p.proowner = 'nexus_staging_migrator'::regrole AS expected_owner
    FROM pg_catalog.pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN ('nexus_remove_owned_story', 'nexus_expire_stories')
    ORDER BY p.proname
  `);
  assert.deepEqual(routines, ['nexus_expire_stories', 'nexus_remove_owned_story'].map(proname => ({
    proname, prosecdef:true, proconfig:['search_path=pg_catalog'], expected_owner:true,
  })));
  const attestSql=readFileSync(join(__dirname, 'nexus-data-api-acl-attestation.sql'), 'utf8');
  const attest=async()=> (await admin.query(attestSql)).rows;
  assert.deepEqual(await attest(), []);
  // Probe future objects and poison only this transaction with direct,
  // inherited, SET-only, and default grants. All changes roll back.
  await admin.query('BEGIN');
  try {
    await admin.query(`
      CREATE ROLE nexus_qa_api_inherited NOLOGIN;
      CREATE ROLE nexus_qa_api_set_only NOLOGIN;
      GRANT nexus_qa_api_inherited TO anon WITH INHERIT TRUE, SET FALSE;
      GRANT nexus_qa_api_set_only TO authenticated WITH INHERIT FALSE, SET TRUE;
      SET LOCAL ROLE nexus_staging_migrator;
      CREATE TABLE public.qa_api_acl_probe(id integer);
      CREATE VIEW public.qa_api_acl_probe_view AS SELECT id FROM public.qa_api_acl_probe;
      CREATE SEQUENCE public.qa_api_acl_probe_seq;
      CREATE FUNCTION public.qa_api_acl_probe_function() RETURNS integer
        LANGUAGE sql AS 'SELECT 1';
      RESET ROLE;
    `);
    assert.deepEqual(await attest(), []);
    await admin.query(`
      GRANT SELECT (id) ON public.qa_api_acl_probe TO nexus_qa_api_inherited;
      GRANT SELECT ON public.qa_api_acl_probe_view TO nexus_qa_api_set_only;
      GRANT USAGE ON SEQUENCE public.qa_api_acl_probe_seq TO anon;
      GRANT EXECUTE ON FUNCTION public.qa_api_acl_probe_function() TO PUBLIC;
      GRANT USAGE ON SCHEMA account_cleanup TO service_role;
      ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
        GRANT SELECT ON TABLES TO authenticated;
    `);
    const findings = await attest();
    const found = (api_role, principal, surface, object) =>
      assert.ok(findings.some(row =>
        row.api_role===api_role && row.principal===principal && row.surface===surface && row.object===object
      ), 'Expected ACL attestation to diagnose simulated drift');
    found('anon','anon','relation','public.qa_api_acl_probe');
    found('authenticated','nexus_qa_api_set_only','relation','public.qa_api_acl_probe_view');
    found('anon','anon','sequence','public.qa_api_acl_probe_seq');
    found('service_role','service_role','routine','public.qa_api_acl_probe_function()');
    found('service_role','service_role','schema','account_cleanup');
    found('authenticated','authenticated','default_acl','nexus_staging_migrator:public:r');
  } finally {
    await admin.query('ROLLBACK');
  }
  assert.deepEqual(await attest(), []);
  // Check restrictive inbound edges across the full deletion cascade, not just
  // direct references to users and conversations.
  const { rows: restrictiveFks } = await owner.query(`
    WITH RECURSIVE targets(oid) AS (
      SELECT unnest(ARRAY['public.users'::regclass, 'public.conversations'::regclass])::oid
      UNION
      SELECT fk.conrelid FROM pg_catalog.pg_constraint AS fk
      JOIN targets ON targets.oid = fk.confrelid
      WHERE fk.contype = 'f' AND fk.confdeltype = 'c'
    )
    SELECT fk.conname AS name, fk.confdeltype AS action, fk.convalidated AS validated
    FROM pg_catalog.pg_constraint AS fk
    JOIN targets ON targets.oid = fk.confrelid
    WHERE fk.contype = 'f' AND fk.confdeltype NOT IN ('c', 'n')
    ORDER BY fk.conname
  `);
  assert.deepEqual(restrictiveFks, [
    {name:'user_id_verifications_reviewed_by_fkey', action:'a', validated:true},
    {name:'waves_conversation_id_fkey', action:'a', validated:true},
  ]);
  const { rows: triggers } = await owner.query(`
    SELECT t.tgname AS name, t.tgenabled = 'O' AS enabled,
      NOT p.prosecdef AS invoker, p.proowner = 'nexus_staging_migrator'::regrole AS expected_owner
    FROM pg_catalog.pg_trigger AS t
    JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_proc AS p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
    ORDER BY t.tgname
  `);
  assert.deepEqual(triggers, [
    'analytics_subjects_queue_posthog_delete',
    'event_attendees_clear_pulse_share',
    'event_review_write',
    'gate23e_protect_verification_level',
    'mark_story_deleted_on_moderation',
    'trg_sync_dm_conversation_members',
  ].map(name => ({name, enabled:true, invoker:true, expected_owner:true})));
  // Sequence increments survive rollback, so the first real enqueue fails exactly once.
  await owner.query(`
    CREATE SEQUENCE account_cleanup.qa_enqueue_attempt;
    GRANT USAGE ON SEQUENCE account_cleanup.qa_enqueue_attempt TO nexus_staging_deletion_worker;
    CREATE FUNCTION account_cleanup.qa_fail_first_enqueue() RETURNS trigger
    LANGUAGE plpgsql SET search_path = pg_catalog AS $$
    BEGIN
      IF nextval('account_cleanup.qa_enqueue_attempt') = 1 THEN
        RAISE EXCEPTION 'Disposable enqueue failure';
      END IF;
      RETURN NEW;
    END;
    $$;
    CREATE TRIGGER qa_fail_first_enqueue BEFORE INSERT ON account_cleanup.jobs
      FOR EACH ROW EXECUTE FUNCTION account_cleanup.qa_fail_first_enqueue();
  `);
  const db=(user,password)=>'postgresql://'+user+':'+password+'@127.0.0.1:5432/nexa_qa_bootstrap';
  // Whitelist environment: no inherited provider/production secrets or endpoints.
  const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:'true',GITHUB_ACTIONS:'true',NODE_ENV:'test',
    NEXUS_GATE_23D_DISPOSABLE:'1',DATABASE_URL:db('nexus_staging_runtime',runtimePassword),
    ACCOUNT_DELETION_DATABASE_URL:db('nexus_staging_deletion_worker',pw),ACCOUNT_DELETION_REQUIRE_WORKER:'true',
    MODERATION_DATABASE_URL:db('nexus_staging_moderation',rolePasswords.nexus_staging_moderation),
    ACCOUNT_CLEANUP_DATABASE_URL:db('nexus_staging_account_cleanup',rolePasswords.nexus_staging_account_cleanup),
    BILLING_DATABASE_URL:db('nexus_staging_billing',rolePasswords.nexus_staging_billing),
    STORY_OPERATIONS_DATABASE_URL:db('nexus_staging_story_operations',rolePasswords.nexus_staging_story_operations),
    ANALYTICS_PRIVACY_DATABASE_URL:db('nexus_staging_analytics_privacy',rolePasswords.nexus_staging_analytics_privacy),
    ANALYTICS_PRIVACY_REQUIRE_RESTRICTED_ROLE:'true',
    REDIS_URL:'redis://127.0.0.1:6379/15',JWT_SECRET:randomBytes(48).toString('hex'),
    ANALYTICS_HMAC_KEY:randomBytes(32).toString('hex'),NEXUS_REQUIRE_ADULT_AGE:'true',
    SENDGRID_API_KEY:'synthetic-fixture',SENDGRID_FROM_EMAIL:'nexus@example.invalid',
    PASSWORD_RESET_SECRET:randomBytes(32).toString('hex'),
    POSTHOG_ENABLED:'false',POSTHOG_PRIVACY_ENABLED:'false',SOCKET_IO_REDIS_ADAPTER:'false'};
  const result=spawnSync(process.execPath,[require.resolve('jest/bin/jest'),'--runInBand','--detectOpenHandles','--runTestsByPath','src/qa-gate-2-3d.integration.spec.ts','src/modules/stories/stories-cleanup.service.spec.ts','src/modules/presence/presence.service.spec.ts','src/common/s3.service.spec.ts','src/config/postgres-ssl.spec.ts','src/modules/auth/auth.service.spec.ts','src/modules/content-reports/content-reports.service.spec.ts','src/config/account-cleanup-target.spec.ts','src/modules/subscriptions/subscriptions.service.spec.ts'],{cwd:join(__dirname,'..'),env,stdio:'inherit',timeout:240000});
  if(result.error||result.status!==0) {
    process.stderr.write('Gate 2.3D child exit: '+JSON.stringify({status:result.status,signal:result.signal,errorCode:result.error?.code??null})+'\n');
    throw new Error('Gate 2.3D HTTP/socket rehearsal failed');
  }
  process.stdout.write(JSON.stringify({gate:'2.3F',disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',httpSocketTestsPassed:true})+'\n');
}
module.exports={verifyGate23d};
