'use strict';

/** GitHub-hosted disposable role experiment only; never use a remote database. */
const { readdirSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const { join } = require('node:path');
const { Client } = require('pg');
const { assertDisposableTarget } = require('./qa-empty-db-bootstrap.cjs');
const { verifyOutboxUpgrade } = require('./qa-staging-outbox-upgrade.cjs');
const { verifyRuntimeMatrix } = require('./qa-staging-runtime-matrix.cjs');
const { verifyRuntimeExtension } = require('./qa-staging-runtime-extension.cjs');
const { verifyDeletionOutbox } = require('./qa-staging-deletion-outbox.cjs');

const assert = require('node:assert/strict');
const { verifyAccountCleanup } = require('./qa-account-cleanup-recovery.cjs');
const { verifyMigrationBytes, verifyGate23c, exerciseDomain, exerciseAnalytics } = require('./qa-gate-2-3c-runtime.cjs');
const { verifyRuntimeAclExpansion } = require('./qa-staging-runtime-acl-expansion.cjs');
const { verifyGate23d } = require('./qa-gate-2-3d-http.cjs');
const { verifyInf09b } = require('./qa-inf-09b-acl.cjs');

// The only credentials created here are ephemeral random hex fixture passwords.
// The fixed role names and restricted alphabet keep DDL literal inputs safe.
function fixturePassword() {
  return randomBytes(32).toString('hex');
}

function fixtureConnection(user, password, database = 'nexa_qa_bootstrap') {
  return new Client({
    host: '127.0.0.1', port: 5432, database,
    user, password, ssl: false, connectionTimeoutMillis: 8000, query_timeout: 30000,
  });
}

async function verifyLogin(client, role) {
  const { rows: [row] } = await client.query(`
    SELECT current_database() = 'nexa_qa_bootstrap' AS db_ok,
      current_user::text AS effective_role, session_user::text AS login_role,
      NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication) AS restricted,
      NOT pg_has_role(current_user, 'nexa_qa', 'MEMBER') AS no_admin_membership,
      rolcanlogin AS can_login
    FROM pg_roles WHERE rolname=current_user
  `);
  assert.equal(row?.db_ok, true);
  assert.equal(row.effective_role, role);
  assert.equal(row.login_role, role);
  assert.equal(row.restricted, true);
  assert.equal(row.can_login, true);
  assert.equal(row.no_admin_membership, true);
  await assert.rejects(client.query('SET ROLE nexa_qa'), { code: '42501' });
  await assert.rejects(client.query('SET SESSION AUTHORIZATION nexa_qa'), { code: '42501' });
  await client.query('RESET ROLE');
  const { rows: [reset] } = await client.query('SELECT current_user::text AS effective_role, session_user::text AS login_role');
  assert.equal(reset?.effective_role, role);
  assert.equal(reset.login_role, role);
}

async function verifyFresh(client) {
  const { rows: [row] } = await client.query(`
    SELECT current_database() = 'nexa_qa_bootstrap' AS db_ok,
           session_user = 'nexa_qa' AND current_user = 'nexa_qa' AS role_ok,
           inet_server_addr() IS NOT NULL AS tcp_ok,
           current_setting('server_version_num')::integer / 10000 = 17 AS version_ok,
           (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')
               AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
                 AND d.objid=c.oid AND d.deptype='e')) AS relations,
           (SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='public' AND NOT EXISTS (SELECT 1 FROM pg_depend d
               WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')) AS routines,
           (SELECT count(*)::integer FROM pg_roles WHERE rolname IN
             ('nexus_staging_migrator','nexus_staging_runtime','nexus_qa_deletion_worker','anon','authenticated','service_role','nexus_staging_api_login')) AS roles
  `);
  assert.equal(row?.db_ok, true);
  assert.equal(row.role_ok, true);
  assert.equal(row.tcp_ok, true);
  assert.equal(row.version_ok, true);
  assert.equal(row.relations, 0);
  assert.equal(row.routines, 0);
  assert.equal(row.roles, 0);
}

async function prepareRoles(client) {
  await client.query(`
    -- This is a verified empty CI database, never a provider database.
    DROP EXTENSION IF EXISTS postgis_tiger_geocoder;
    DROP EXTENSION IF EXISTS postgis_topology;
    DROP EXTENSION IF EXISTS postgis_raster;
    DROP EXTENSION IF EXISTS postgis;
    DROP EXTENSION IF EXISTS pgcrypto;
    DROP EXTENSION IF EXISTS citext;
    CREATE SCHEMA extensions;
    CREATE EXTENSION postgis WITH SCHEMA extensions;
    CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
    CREATE EXTENSION citext WITH SCHEMA extensions;
    CREATE ROLE nexus_staging_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    CREATE ROLE nexus_staging_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE ROLE nexus_staging_api_login NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE, CREATE ON SCHEMA public TO nexus_staging_migrator;
    GRANT USAGE ON SCHEMA public TO nexus_staging_runtime, anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA extensions TO nexus_staging_migrator, nexus_staging_runtime;
    ALTER ROLE nexus_staging_runtime IN DATABASE nexa_qa_bootstrap SET search_path = pg_catalog, public, extensions;
    -- Simulate provider-style explicit defaults, then apply the proposed policy.
    ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
      GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
      GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
      GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
      REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
      REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
      REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator
      REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
  `);
}

async function verifySchema(client) {
  const expected = readdirSync(join(__dirname, '..', 'migrations'))
    .filter((name) => name.endsWith('.sql')).sort();
  const actual = await client.query('SELECT filename FROM public.schema_migrations ORDER BY filename');
  assert.deepEqual(actual.rows.map((row) => row.filename), expected);
  const { rows: [row] } = await client.query(`
    SELECT current_user = 'nexus_staging_migrator' AS owner_ok,
      (SELECT count(*)::integer FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')
          AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
            AND d.objid=c.oid AND d.deptype='e')
          AND c.relowner <> 'nexus_staging_migrator'::regrole) AS unexpected_relation_owners,
      (SELECT count(*)::integer FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND NOT EXISTS (SELECT 1 FROM pg_depend d
          WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
          AND p.proowner <> 'nexus_staging_migrator'::regrole) AS unexpected_routine_owners,
      (SELECT count(*)::integer FROM pg_class c CROSS JOIN pg_roles r
        WHERE c.relowner='nexus_staging_migrator'::regrole
          AND r.rolname IN ('anon','authenticated','service_role','nexus_staging_runtime')
          AND c.relkind IN ('r','p','v','m','f')
          AND has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) AS table_grants,
      (SELECT count(*)::integer FROM pg_class c CROSS JOIN pg_roles r
        WHERE c.relowner='nexus_staging_migrator'::regrole
          AND r.rolname IN ('anon','authenticated','service_role','nexus_staging_runtime')
          AND c.relkind='S' AND has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')) AS sequence_grants,
      (SELECT count(*)::integer FROM pg_proc p CROSS JOIN pg_roles r
        WHERE p.proowner='nexus_staging_migrator'::regrole
          AND r.rolname IN ('anon','authenticated','service_role','nexus_staging_runtime')
          AND has_function_privilege(r.oid,p.oid,'EXECUTE')) AS routine_grants
  `);
  assert.equal(row.owner_ok, true);
  assert.equal(row.unexpected_relation_owners, 0);
  assert.equal(row.unexpected_routine_owners, 0);
  assert.equal(row.table_grants, 0);
  assert.equal(row.sequence_grants, 0);
  assert.equal(row.routine_grants, 0);
  return expected.length;
}

async function verifyWrongPasswordRejected() {
  const rejected = fixtureConnection('nexus_staging_runtime', fixturePassword());
  try {
    await assert.rejects(rejected.connect(), { code: '28P01' });
  } finally {
    await rejected.end().catch(() => undefined);
  }
}

async function rehearseDeletionQueue(admin, migrator, runtime) {
  const password = fixturePassword();
  await admin.query(`CREATE ROLE nexus_qa_deletion_worker LOGIN NOINHERIT NOSUPERUSER
    NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION PASSWORD '${password}'`);
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_qa_deletion_worker');
  const first = fixtureConnection('nexus_qa_deletion_worker', password);
  const second = fixtureConnection('nexus_qa_deletion_worker', password);
  try {
    await first.connect();
    await second.connect();
    await verifyLogin(first, 'nexus_qa_deletion_worker');
    await verifyLogin(second, 'nexus_qa_deletion_worker');
    await verifyDeletionOutbox(admin, migrator, runtime, first, second);
  } finally {
    await second.end().catch(() => undefined);
    await first.end().catch(() => undefined);
  }
}


// INF-09A.5: reproduce the audited managed baseline on the real migrated CI schema.
// Never consumes a provider URL or password. The caller has already verified the
// empty runner-local PostgreSQL service, migration bytes and independent TCP logins.
async function verifyInf09aAclRoundTrip(owner, runtime) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL, '1');
  const policy = require('./qa-gate-2-3c-manifest.json');
  assert.equal(policy.status, 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION');
  assert.equal(policy.migrations.length, 74);
  await verifyLogin(owner, 'nexus_staging_migrator');
  await verifyLogin(runtime, 'nexus_staging_runtime');
  const targets = ['refresh_tokens', 'user_id_verifications', 'users'];
  const columnCounts = { refresh_tokens: 8, user_id_verifications: 19, users: 51 };
  const ops = ['SELECT', 'INSERT', 'UPDATE'];
  const sequence = 'analytics_events_id_seq';
  const role = 'nexus_staging_runtime';
  const apiRoles = ['anon', 'authenticated', 'service_role', 'nexus_staging_api_login'];
  const quote = (s) => {
    assert.match(s, /^[a-z][a-z0-9_]*$/);
    return '"' + s + '"';
  };
  const relation = (s) => 'public.' + quote(s);
  const scope = [...targets, sequence];
  const actors = [role, ...apiRoles];

  async function snapshot() {
    const { rows: objects } = await owner.query(
      "SELECT c.relname AS name, c.relkind AS kind, c.relowner::regrole::text AS owner, " +
      "COALESCE((SELECT array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND c.relkind='r'),ARRAY[]::text[]) AS columns " +
      "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname", [scope]);
    assert.equal(objects.length, 4);
    for (const o of objects) {
      assert.equal(o.owner, 'nexus_staging_migrator');
      if (o.name === sequence) assert.equal(o.kind, 'S');
      else {
        assert.equal(o.kind, 'r');
        assert.equal(o.columns.length, columnCounts[o.name]);
        for (const op of ops) {
          const cols = policy.columnOverrides[o.name][op];
          assert.equal(new Set(cols).size, cols.length);
          for (const col of cols) assert.ok(o.columns.includes(col), o.name + '.' + col);
        }
      }
    }
    const { rows: roles } = await owner.query(
      "SELECT rolname::text AS name FROM pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname", [actors]);
    assert.equal(roles.length, actors.length);
    const { rows: columns } = await owner.query(
      "SELECT r.rolname::text AS role,c.relname AS name,a.attname AS col,p.op,has_column_privilege(r.oid,c.oid,a.attnum,p.op) AS allowed " +
      "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid " +
      "CROSS JOIN pg_roles r CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(op) " +
      "WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped AND r.rolname=ANY($2::text[]) ORDER BY 1,2,3,4", [targets,actors]);
    const { rows: tables } = await owner.query(
      "SELECT r.rolname::text AS role,c.relname AS name,p.op,has_table_privilege(r.oid,c.oid,p.op) AS allowed " +
      "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r " +
      "CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(op) " +
      "WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND r.rolname=ANY($2::text[]) ORDER BY 1,2,3", [targets,actors]);
    const { rows: sequences } = await owner.query(
      "SELECT r.rolname::text AS role,p.op,has_sequence_privilege(r.oid,'public.analytics_events_id_seq',p.op) AS allowed " +
      "FROM pg_roles r CROSS JOIN unnest(ARRAY['USAGE','SELECT','UPDATE']) p(op) WHERE r.rolname=ANY($1::text[]) ORDER BY 1,2", [actors]);
    // Normalize NULL/default sequence ACLs; compare grantors, grant options and
    // all grantees, not raw array ordering or owner-default serialization.
    const { rows: grants } = await owner.query(
      "WITH objects AS (SELECT c.* FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])), " +
      "acl AS (SELECT c.relname AS name,NULL::text AS col,x.grantor,x.grantee,x.privilege_type,x.is_grantable FROM objects c CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 's'::\"char\" ELSE 'r'::\"char\" END,c.relowner))) x " +
      "UNION ALL SELECT c.relname,a.attname::text,x.grantor,x.grantee,x.privilege_type,x.is_grantable FROM objects c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped CROSS JOIN LATERAL aclexplode(a.attacl) x) " +
      "SELECT name,col,grantor::regrole::text AS grantor,CASE WHEN grantee=0 THEN 'PUBLIC' ELSE grantee::regrole::text END AS grantee,privilege_type AS op,is_grantable AS grantable FROM acl ORDER BY name,col NULLS FIRST,grantor,grantee,op,grantable", [scope]);
    const { rows: [isolation] } = await owner.query(
      "SELECT NOT has_schema_privilege($1,'public','CREATE') AS no_create, NOT EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=ANY($2::text[])) AS no_parent_memberships", [role,actors]);
    assert.deepEqual(isolation, { no_create: true, no_parent_memberships: true });
    return { objects, columns, tables, sequences, grants };
  }

  function assertState(state, restricted) {
    assert.equal(state.columns.length, 312 * actors.length);
    assert.equal(state.tables.length, 24 * actors.length);
    assert.equal(state.sequences.length, 3 * actors.length);
    for (const row of state.columns) {
      const expected = row.role === role && ops.includes(row.op) &&
        (!restricted || policy.columnOverrides[row.name][row.op].includes(row.col));
      assert.equal(row.allowed, expected, row.role + ':' + row.name + '.' + row.col + ':' + row.op);
    }
    for (const row of state.tables) {
      assert.equal(row.allowed, row.role === role && !restricted && ops.includes(row.op), row.role + ':' + row.name + ':' + row.op);
    }
    for (const row of state.sequences) {
      assert.equal(row.allowed, row.role === role && restricted && row.op === 'USAGE', row.role + ':' + row.op);
    }
    const direct = state.grants.filter((row) => row.grantee === role);
    const expected = [];
    for (const name of targets) {
      for (const op of ops) {
        for (const col of restricted ? policy.columnOverrides[name][op] : [null]) {
          expected.push({ name, col, grantor: 'nexus_staging_migrator', grantee: role, op, grantable: false });
        }
      }
    }
    if (restricted) expected.push({ name: sequence, col: null, grantor: 'nexus_staging_migrator', grantee: role, op: 'USAGE', grantable: false });
    const keys = (rows) => rows.map((r) => JSON.stringify([r.name,r.col,r.grantor,r.grantee,r.op,r.grantable])).sort();
    assert.deepEqual(keys(direct), keys(expected));
    assert.equal(state.columns.filter((r) => r.role === role && r.allowed).length, restricted ? 154 : 234);
  }

  async function changeState(restricted, current) {
    await owner.query('BEGIN');
    try {
      await owner.query("SET LOCAL lock_timeout='5s'");
      await owner.query("SET LOCAL statement_timeout='30s'");
      for (const name of targets) {
        const rel = relation(name);
        const cols = current.objects.find((o) => o.name === name).columns;
        await owner.query('REVOKE ALL ON TABLE ' + rel + ' FROM ' + role + ' RESTRICT');
        await owner.query('REVOKE ALL (' + cols.map(quote).join(', ') + ') ON TABLE ' + rel + ' FROM ' + role + ' RESTRICT');
        for (const op of ops) {
          const privilege = restricted ? op + ' (' + policy.columnOverrides[name][op].map(quote).join(', ') + ')' : op;
          await owner.query('GRANT ' + privilege + ' ON TABLE ' + rel + ' TO ' + role);
        }
      }
      await owner.query('REVOKE ALL ON SEQUENCE ' + relation(sequence) + ' FROM ' + role + ' RESTRICT');
      if (restricted) await owner.query('GRANT USAGE ON SEQUENCE ' + relation(sequence) + ' TO ' + role);
      const state = await snapshot();
      assertState(state, restricted);
      await owner.query('COMMIT');
      return state;
    } catch (error) {
      await owner.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  async function runtimeChecks() {
    await runtime.query('BEGIN');
    try {
      const email = 'inf09a-' + randomBytes(16).toString('hex') + '@example.invalid';
      const { rows: [u] } = await runtime.query("INSERT INTO public.users(email,password_hash,display_name,visibility,date_of_birth) VALUES($1,'disposable-fixture','INF09A','private','1990-01-01') RETURNING id,auth_version", [email]);
      assert.ok(u.id);
      const { rows: [t] } = await runtime.query("INSERT INTO public.refresh_tokens(user_id,token_hash,family,expires_at,auth_version) VALUES($1,$2,gen_random_uuid(),now()+interval '1 hour',$3) RETURNING id", [u.id,randomBytes(32).toString('hex'),u.auth_version]);
      assert.equal((await runtime.query('UPDATE public.refresh_tokens SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL RETURNING id',[t.id])).rowCount,1);
      assert.equal((await runtime.query("UPDATE public.users SET display_name='INF09A changed' WHERE id=$1 RETURNING id",[u.id])).rowCount,1);
      const { rows: [v] } = await runtime.query("INSERT INTO public.user_id_verifications(user_id,selfie_url,id_front_url,status) VALUES($1,'fixture-selfie','fixture-id','pending') RETURNING id",[u.id]);
      assert.equal((await runtime.query("UPDATE public.user_id_verifications SET status='verified',reviewed_by=$1,reviewed_at=now(),rejection_reason=NULL WHERE id=$2 RETURNING id",[u.id,v.id])).rowCount,1);
      const { rows: [seq] } = await runtime.query("SELECT nextval('public.analytics_events_id_seq') AS id");
      assert.ok(Number(seq.id)>0);
      const negatives = [
        'UPDATE public.refresh_tokens SET token_hash=NULL WHERE false',
        'UPDATE public.refresh_tokens SET user_id=NULL WHERE false',
        'UPDATE public.users SET email=NULL WHERE false',
        'UPDATE public.users SET id=NULL WHERE false',
        'UPDATE public.users SET deleted_at=NULL WHERE false',
        'UPDATE public.user_id_verifications SET face_similarity=NULL WHERE false',
        'UPDATE public.user_id_verifications SET id_front_url=NULL WHERE false',
        'DELETE FROM public.users WHERE false',
        'SELECT stripe_subscription_id FROM public.users WHERE false',
        'INSERT INTO public.refresh_tokens(revoked_at) VALUES(NULL)',
        "SELECT setval('public.analytics_events_id_seq',1)",
        'SELECT last_value FROM public.analytics_events_id_seq',
        'CREATE TABLE public.qa_inf09a_forbidden(id integer)',
        'SET ROLE nexus_staging_migrator',
      ];
      for (const sql of negatives) {
        await runtime.query('SAVEPOINT inf09a_negative');
        try {
          await assert.rejects(runtime.query(sql), { code: '42501' });
        } finally {
          await runtime.query('ROLLBACK TO SAVEPOINT inf09a_negative');
          await runtime.query('RELEASE SAVEPOINT inf09a_negative');
        }
      }
      return negatives.length;
    } finally {
      await runtime.query('ROLLBACK');
    }
  }

  // Existing Gate 2.3C has already applied the candidate policy. First prove
  // it is the expected restricted state, then construct the audited A baseline.
  const original = await snapshot();
  assertState(original, true);
  const a = await changeState(false, original);
  const b = await changeState(true, a);
  assert.deepEqual(b, original);
  const firstNegativeCount = await runtimeChecks();
  const c = await changeState(false, b);
  assert.deepEqual(c, a);
  const d = await changeState(true, c);
  assert.deepEqual(d, b);
  const secondNegativeCount = await runtimeChecks();
  assert.deepEqual(await snapshot(), b);
  process.stdout.write(JSON.stringify({
    gate: 'INF-09A.5',
    migrationCount: 74,
    source: 'managed ACL baseline simulation on actual migrated disposable schema',
    effectiveRuntimeColumnGrants: [234,154,234,154],
    runtimeTableGrantCounts: [9,0,9,0],
    columnChecksPerSnapshot: 312 * actors.length,
    tableChecksPerSnapshot: 24 * actors.length,
    sequenceChecksPerSnapshot: 3 * actors.length,
    apiRolesDenied: apiRoles,
    negativeRuntimeSqlChecks: firstNegativeCount + secondNegativeCount,
    normalizedAclRollbackEqual: true,
    normalizedAclReapplyEqual: true,
    rawAclSerializationEqualityClaimed: false,
    disposition: 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',
  }, null, 2) + '\n');
}

async function verifyIndependentLogins(admin) {
  const migratorPassword = fixturePassword();
  const runtimePassword = fixturePassword();
  // Only random hex strings generated within this process enter the fixed DDL.
  // Never take role names, password literals or endpoints from user input.
  await admin.query(`ALTER ROLE nexus_staging_migrator LOGIN NOINHERIT PASSWORD '${migratorPassword}'`);
  await admin.query(`ALTER ROLE nexus_staging_runtime LOGIN NOINHERIT PASSWORD '${runtimePassword}'`);
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_staging_migrator, nexus_staging_runtime');
  await verifyWrongPasswordRejected();
  const migrator = fixtureConnection('nexus_staging_migrator', migratorPassword);
  const runtime = fixtureConnection('nexus_staging_runtime', runtimePassword);
  try {
    await migrator.connect();
    await verifyLogin(migrator, 'nexus_staging_migrator');
    await migrator.query('SET search_path TO public, extensions, pg_catalog');
    try {
      await verifyOutboxUpgrade(migrator, () =>
        fixtureConnection('nexus_staging_migrator', migratorPassword, 'nexa_qa_recovery'));
    } catch (error) {
      const code = error?.code;
      const safeCode = code === 'ERR_ASSERTION' || (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code));
      process.stderr.write('Disposable verification failed: staging outbox upgrade' + (safeCode ? ' (' + code + ')' : '') + '\n');
      throw error;
    }
    const count = await verifySchema(migrator);
    // Explicit representative grant only; no blanket application privileges.
    await migrator.query('GRANT SELECT ON public.users TO nexus_staging_runtime');
    await runtime.connect();
    await verifyLogin(runtime, 'nexus_staging_runtime');
    await assert.rejects(runtime.query('SET ROLE nexus_staging_migrator'), { code: '42501' });
    await runtime.query('SELECT id FROM public.users LIMIT 0');
    await assert.rejects(runtime.query('UPDATE public.schema_migrations SET filename=filename WHERE false'), { code: '42501' });
    await assert.rejects(runtime.query('CREATE TABLE public.qa_forbidden_probe(id integer)'), { code: '42501' });
    await assert.rejects(runtime.query('SELECT filename FROM public.schema_migrations'), { code: '42501' });
    await assert.rejects(runtime.query('SELECT id FROM public.events LIMIT 0'), { code: '42501' });
    await assert.rejects(runtime.query('DELETE FROM public.users WHERE false'), { code: '42501' });
    await admin.query('SET ROLE anon');
    try {
      await assert.rejects(admin.query('SELECT id FROM public.users LIMIT 0'), { code: '42501' });
    } finally {
      await admin.query('RESET ROLE');
    }
    await verifyRuntimeMatrix(migrator, runtime);
    await verifyRuntimeExtension(migrator, runtime);
    await rehearseDeletionQueue(admin, migrator, runtime);
    let cleanupFixturePassword;
    // Exercise baseline ACL candidates before Gate 2.3C replaces them with its narrower manifest.
    for (const [label, verify] of [
      ['runtime ACL expansion', () => verifyRuntimeAclExpansion(migrator, runtime)],
      ['Gate 2.3C restricted SQL', () => verifyGate23c(admin, migrator, runtime, fixtureConnection)],
      ['INF-09A.5 managed ACL baseline apply/rollback/reapply', () => verifyInf09aAclRoundTrip(migrator, runtime)],
      ['INF-09B full manifest ACL round-trip', async () => {
        await verifyInf09b(migrator, runtime);
        const domain=await exerciseDomain(runtime);
        await exerciseAnalytics(migrator,runtime);
        process.stdout.write(JSON.stringify({
          gate:'INF-09B-functional-regression',
          domainFixtureCoverage:domain,analyticsQueueCascade:true,
          disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',
        })+'\n');
      }],
      ['Application cleanup recovery', async () => { cleanupFixturePassword = await verifyAccountCleanup(admin, migrator, runtime); }],
      ['Gate 2.3D restricted HTTP and Socket.IO', () => verifyGate23d(admin, migrator, runtimePassword, cleanupFixturePassword)],
    ]) {
      try {
        await verify();
      } catch (error) {
        const code = error?.code;
        const safeCode = code === 'ERR_ASSERTION' || (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code));
        process.stderr.write('Disposable verification failed: ' + label + (safeCode ? ' (' + code + ')' : '') + '\n');
        throw error;
      }
    }
    // The mock API role must remain denied after adding runtime-only grants.
    await admin.query('SET ROLE anon');
    try {
      await assert.rejects(admin.query('SELECT id FROM public.users LIMIT 0'), { code: '42501' });
    } finally {
      await admin.query('RESET ROLE');
    }
    const {rows:[candidate]}=await migrator.query('SELECT count(*)::int AS n FROM public.schema_migrations');
    assert.equal(candidate.n,75);
    return count;
  } finally {
    await runtime.end().catch(() => undefined);
    await migrator.end().catch(() => undefined);
  }
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1') {
    throw new Error('Disposable role rehearsal requires explicit CI opt-in');
  }
  verifyMigrationBytes();
  const databaseUrl = process.env.NEXUS_DISPOSABLE_DATABASE_URL;
  assertDisposableTarget(databaseUrl);
  const url = new URL(databaseUrl);
  if (url.hostname !== '127.0.0.1') throw new Error('Only the CI IPv4 loopback service is allowed');
  const client = fixtureConnection('nexa_qa', decodeURIComponent(url.password));
  try {
    await client.connect();
    await verifyFresh(client);
    await prepareRoles(client);
    const count = await verifyIndependentLogins(client);
    process.stdout.write(JSON.stringify({
      migrationCount: count, historicalMigrationCount: count, disposableCandidateMigrationCount:75, migrationNamesMatch: true, ownerChecksPassed: true,
      noUnexpectedApiRoleGrants: true, distinctRestrictedLogins: true,
      wrongPasswordRejected: true, resetRoleRetainsLoginIdentity: true,
      adminSessionAuthorizationDenied: true,
      runtimeSelectAllowed: true, trackerReadWriteAndDdlDenied: true,
      unrelatedRelationAndDeleteDenied: true, adminAndOwnerRoleEscalationDenied: true,
      anonSelectDenied: true,
      disposition: 'DISPOSABLE_ROLE_EXPERIMENT_ONLY_NOT_REMOTE_BOOTSTRAP_AUTHORIZATION',
    }, null, 2) + '\n');
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (require.main === module) {
  main().catch(() => {
    process.stderr.write('Disposable role rehearsal failed; inspect last migration or step (details redacted).\n');
    process.exitCode = 1;
  });
}
