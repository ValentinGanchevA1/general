'use strict';

/**
 * Read-only fresh-schema evidence for NEXUS-STAGING only.
 * Never imports the migration runner or reads the production DATABASE_URL.
 * A successful inspection is not permission to migrate or deploy.
 */
const STAGING_REF = 'dvpgvchvackudnjyosag';
const STAGING_HOST = 'db.' + STAGING_REF + '.supabase.co';

function parseStagingTarget(raw) {
  try {
    if (typeof raw !== 'string' || raw.trim() !== raw || !raw) throw new Error('Missing or malformed connection input');
    const url = new URL(raw);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
        url.search || url.hash || url.pathname !== '/postgres' ||
        (url.port || '5432') !== '5432') throw new Error('Unsupported connection parameters');
    const host = url.hostname.toLowerCase();
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    // Reject decoded whitespace and NUL independently; never log credentials.
    if (!password || !user || /\s/.test(user + password) ||
        user.includes(String.fromCharCode(0)) || password.includes(String.fromCharCode(0))) {
      throw new Error('Invalid connection credentials');
    }
    const direct = host === STAGING_HOST && user === 'postgres';
    const sessionPooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) &&
      user === 'postgres.' + STAGING_REF;
    if (!direct && !sessionPooler) throw new Error('Destination is not allowlisted');
    // Construct the client configuration explicitly. Do not let URI options
    // override host, port, user, TLS or the default read-only transaction.
    return {
      host, port: 5432, database: 'postgres', user, password,
      ssl: { rejectUnauthorized: true },
      options: '-c default_transaction_read_only=on',
      connectionTimeoutMillis: 8000, query_timeout: 10000,
    };
  } catch {
    throw new Error('Rejected staging destination (details redacted)');
  }
}

const INVENTORY_SQL = `
SELECT current_setting('server_version_num')::integer AS version_num,
       current_setting('transaction_read_only') = 'on' AS read_only,
       current_setting('default_transaction_read_only') = 'on' AS default_read_only,
       current_database() = 'postgres' AS expected_database,
       (SELECT count(*)::integer FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S','f')
          AND NOT EXISTS (SELECT 1 FROM pg_depend d
            WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
       ) AS public_relations,
       (SELECT count(*)::integer FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND NOT EXISTS (SELECT 1 FROM pg_depend d
            WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
       ) AS public_routines,
       (SELECT count(*)::integer FROM pg_default_acl d
        JOIN pg_namespace n ON n.oid = d.defaclnamespace
        CROSS JOIN LATERAL aclexplode(d.defaclacl) a
        WHERE n.nspname = 'public'
          AND pg_get_userbyid(d.defaclrole) = current_user
          AND (a.grantee = 0 OR pg_get_userbyid(a.grantee) IN ('anon', 'authenticated', 'service_role'))
       ) AS owner_public_default_grants,
       (SELECT count(*)::integer FROM auth.users) AS auth_users,
       (SELECT count(*)::integer FROM storage.buckets) AS storage_buckets,
       (SELECT count(*)::integer FROM storage.objects) AS storage_objects,
       (SELECT count(*)::integer FROM pg_publication_tables
        WHERE schemaname = 'public' AND pubname = 'supabase_realtime'
       ) AS realtime_public_tables,
       to_regclass('public.schema_migrations') IS NOT NULL AS tracker_exists,
       EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AS postgis,
       EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') AS pgcrypto,
       EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'citext') AS citext
`;

async function inspectReadOnly(client) {
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const { rows } = await client.query(INVENTORY_SQL);
    const row = rows[0];
    if (row?.read_only !== true || row.default_read_only !== true ||
        row.expected_database !== true ||
        !Number.isInteger(row.version_num) || !Number.isInteger(row.public_relations) ||
        !Number.isInteger(row.public_routines) || row.public_relations < 0 ||
        row.public_routines < 0 || typeof row.tracker_exists !== 'boolean' ||
        typeof row.postgis !== 'boolean' || typeof row.pgcrypto !== 'boolean' ||
        typeof row.citext !== 'boolean') throw new Error('Invalid read-only inventory');
    const securityCounts = [
      row.owner_public_default_grants, row.auth_users, row.storage_buckets,
      row.storage_objects, row.realtime_public_tables,
    ];
    if (!securityCounts.every((value) => Number.isInteger(value) && value >= 0)) {
      throw new Error('Invalid read-only security inventory');
    }
    const empty = row.public_relations === 0 && row.public_routines === 0 &&
      row.tracker_exists === false;
    return {
      projectRef: STAGING_REF,
      postgresMajor: Math.floor(row.version_num / 10000),
      readOnly: true,
      nonExtensionPublicRelations: row.public_relations,
      nonExtensionPublicRoutines: row.public_routines,
      migrationTrackerExists: row.tracker_exists,
      extensions: { postgis: row.postgis, pgcrypto: row.pgcrypto, citext: row.citext },
      emptyPublicInventory: empty,
      securityInventory: {
        ownerPublicDefaultGrantEntries: row.owner_public_default_grants,
        authUsers: row.auth_users,
        storageBuckets: row.storage_buckets,
        storageObjects: row.storage_objects,
        realtimePublicTables: row.realtime_public_tables,
        dataApiConfiguration: 'EXTERNAL_ATTESTATION_REQUIRED',
        implicitGlobalFunctionExecute: 'REVIEW_REQUIRED',
      },
      candidateForReviewedBootstrap: empty && Math.floor(row.version_num / 10000) === 17 &&
        row.postgis && row.pgcrypto && securityCounts.every((value) => value === 0),
      disposition: 'EVIDENCE_ONLY_NOT_MIGRATION_OR_DEPLOY_AUTHORIZATION',
    };
  } finally {
    await client.query('ROLLBACK');
  }
}

async function main() {
  let client;
  try {
    const config = parseStagingTarget(process.env.NEXUS_STAGING_DATABASE_URL);
    const { Client } = require('pg');
    client = new Client(config);
    await client.connect();
    process.stdout.write(JSON.stringify(await inspectReadOnly(client), null, 2) + '\n');
  } catch {
    process.stderr.write('Staging bootstrap inventory unavailable (details redacted).\n');
  } finally {
    if (client) await client.end().catch(() => undefined);
    process.exitCode = 2;
  }
}

if (require.main === module) void main();
module.exports = { parseStagingTarget, inspectReadOnly };
