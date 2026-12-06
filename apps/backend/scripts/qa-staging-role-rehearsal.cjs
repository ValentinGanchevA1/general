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
const { verifyMigrationBytes, verifyGate23c } = require('./qa-gate-2-3c-runtime.cjs');
const { verifyRuntimeAclExpansion } = require('./qa-staging-runtime-acl-expansion.cjs');
const { verifyGate23d } = require('./qa-gate-2-3d-http.cjs');
const { reconcileDeletionEvidence } = require('./qa-account-deletion-evidence.cjs');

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
             ('nexus_staging_migrator','nexus_staging_runtime','nexus_qa_deletion_worker','anon','authenticated','service_role')) AS roles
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
    const runtimeEvidence = await verifyRuntimeExtension(migrator, runtime);
    await rehearseDeletionQueue(admin, migrator, runtime);
    // Exercise baseline ACL candidates before Gate 2.3C replaces them with its narrower manifest.
    const evidence = new Map();
    for (const [label, verify] of [
      ['runtime ACL expansion', () => verifyRuntimeAclExpansion(migrator, runtime)],
      ['Gate 2.3C restricted SQL', () => verifyGate23c(admin, migrator, runtime, fixtureConnection)],
      ['Application cleanup recovery', () => verifyAccountCleanup(admin, migrator, runtime)],
      ['Gate 2.3D restricted HTTP and Socket.IO', () => verifyGate23d(admin, migrator, runtimePassword)],
    ]) {
      try {
        evidence.set(label, await verify());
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
    const deletionEvidence = reconcileDeletionEvidence(runtimeEvidence,
      evidence.get('Application cleanup recovery'),
      evidence.get('Gate 2.3D restricted HTTP and Socket.IO'));
    process.stdout.write(JSON.stringify(deletionEvidence) + '\n');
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
      migrationCount: count, migrationNamesMatch: true, ownerChecksPassed: true,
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
