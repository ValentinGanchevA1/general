'use strict';

/** GitHub-hosted disposable role experiment only; never use a remote database. */
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { Client } = require('pg');
const { assertDisposableTarget } = require('./qa-empty-db-bootstrap.cjs');
const { run } = require('./migrate.js');

const assert = require('node:assert/strict');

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
             ('nexus_staging_migrator','nexus_staging_runtime','anon','authenticated','service_role')) AS roles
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
    CREATE EXTENSION IF NOT EXISTS postgis;
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    CREATE EXTENSION IF NOT EXISTS citext;
    CREATE ROLE nexus_staging_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    CREATE ROLE nexus_staging_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE, CREATE ON SCHEMA public TO nexus_staging_migrator;
    GRANT USAGE ON SCHEMA public TO nexus_staging_runtime, anon, authenticated, service_role;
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
    SET ROLE nexus_staging_migrator;
    SET search_path TO public, pg_catalog;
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

async function verifyRestrictedRuntime(client) {
  // A deliberately narrow SELECT grant is a capability experiment, not the
  // backend's complete privilege matrix.
  await client.query('GRANT SELECT ON public.users TO nexus_staging_runtime');
  await client.query('RESET ROLE; SET ROLE nexus_staging_runtime');
  const { rows: [row] } = await client.query(`
    SELECT current_user = 'nexus_staging_runtime' AS role_ok,
           NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls) AS restricted
    FROM pg_roles WHERE rolname=current_user
  `);
  assert.equal(row.role_ok, true);
  assert.equal(row.restricted, true);
  await client.query('SELECT id FROM public.users LIMIT 0');
  await assert.rejects(client.query('UPDATE public.schema_migrations SET filename=filename WHERE false'), { code: '42501' });
  await assert.rejects(client.query('CREATE TABLE public.qa_forbidden_probe(id integer)'), { code: '42501' });
  await client.query('RESET ROLE; SET ROLE anon');
  await assert.rejects(client.query('SELECT id FROM public.users LIMIT 0'), { code: '42501' });
  await client.query('RESET ROLE');
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1') {
    throw new Error('Disposable role rehearsal requires explicit CI opt-in');
  }
  const databaseUrl = process.env.NEXUS_DISPOSABLE_DATABASE_URL;
  assertDisposableTarget(databaseUrl);
  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 8000, query_timeout: 30000 });
  try {
    await client.connect();
    await verifyFresh(client);
    await prepareRoles(client);
    await run(client);
    const count = await verifySchema(client);
    await verifyRestrictedRuntime(client);
    process.stdout.write(JSON.stringify({
      migrationCount: count, migrationNamesMatch: true, ownerChecksPassed: true,
      noUnexpectedApiRoleGrants: true, runtimeSelectAllowed: true,
      trackerWriteAndDdlDenied: true, anonSelectDenied: true,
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
