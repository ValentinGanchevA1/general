'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { isAbsolute, join } = require('node:path');
const { tmpdir } = require('node:os');
const { parseStagingTarget } = require('./staging-bootstrap-preflight.cjs');

const projectRef = 'dvpgvchvackudnjyosag';
const approvedDigest = '20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a';
const pendingMigration = '0077_account_cleanup_outbox.sql';

function baselineFromManifest(manifest) {
  assert.match(manifest.commit, /^[a-f0-9]{40}$/);
  assert.equal(manifest.files.length, 72);
  for (const file of manifest.files) {
    assert.match(file.filename, /^\d{4}_[a-zA-Z0-9_.-]+\.sql$/);
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
  }
  const lines = manifest.files.map(file => file.sha256 + '  ' + file.filename + '\n');
  const digest = createHash('sha256').update(lines.join('')).digest('hex');
  assert.equal(manifest.manifestSha256, approvedDigest);
  assert.equal(digest, approvedDigest);
  assert.equal(manifest.files.at(-1).filename, pendingMigration);
  return manifest.files.slice(0, -1).map(file => file.filename);
}

function pgpassField(value) {
  assert.ok(!/[\r\n\0]/.test(String(value)));
  return String(value).replace(/[\\:]/g, String.raw`\String(value).replace(/[\\:]/g, '\\$&')`);
}

async function archiveSha256(path) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}

async function inspectSnapshot(client, expectedNames) {
  const { rows: [source] } = await client.query(
    'SELECT current_database() AS database_name, session_user::text AS login_role, current_user::text AS effective_role, ' +
    "current_setting('transaction_read_only') = 'on' AS read_only, ssl AS tls, version AS tls_version " +
    'FROM pg_catalog.pg_stat_ssl WHERE pid = pg_backend_pid()',
  );
  assert.equal(source.database_name, 'postgres');
  assert.equal(source.login_role, 'postgres');
  assert.equal(source.effective_role, 'postgres');
  assert.equal(source.read_only, true);
  assert.equal(source.tls, true);
  const { rows: [inventory] } = await client.query(
    "SELECT (SELECT count(*)::int FROM public.users) AS application_users, " +
    "(SELECT count(*)::int FROM auth.users) AS auth_users, " +
    "(SELECT count(*)::int FROM storage.buckets) AS storage_buckets, " +
    "(SELECT count(*)::int FROM storage.objects) AS storage_objects, " +
    "to_regclass('public.account_cleanup_outbox') IS NOT NULL AS outbox_exists",
  );
  assert.equal(inventory.outbox_exists, false);
  for (const count of [inventory.application_users, inventory.auth_users, inventory.storage_buckets, inventory.storage_objects]) {
    assert.ok(Number.isInteger(count) && count >= 0);
  }
  const { rows: tracker } = await client.query(
    'SELECT filename, applied_at::text AS applied_at FROM public.schema_migrations ORDER BY applied_at, filename',
  );
  assert.deepEqual(tracker.map(row => row.filename), expectedNames);
  const { rows: [{ snapshot }] } = await client.query('SELECT pg_export_snapshot() AS snapshot');
  assert.match(snapshot, /^[a-fA-F0-9]+-[a-fA-F0-9]+-\d+$/);
  return { source, inventory, tracker, snapshot };
}

async function main() {
  const [manifestPath, outputParent] = process.argv.slice(2);
  assert.ok(manifestPath && outputParent && isAbsolute(outputParent));
  assert.equal(process.argv.length, 4);
  const target = parseStagingTarget(process.env.NEXUS_STAGING_DATABASE_URL);
  const caFile = process.env.NEXUS_STAGING_TLS_CA_FILE;
  assert.ok(caFile && isAbsolute(caFile));
  const ca = readFileSync(caFile, 'utf8');
  assert.match(ca, /-----BEGIN CERTIFICATE-----/);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const expectedNames = baselineFromManifest(manifest);
  const { Client } = require('pg');
  const client = new Client({ ...target, ssl: { ...target.ssl, ca } });
  process.umask(0o077);
  let directory;
  let completed = false;
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { source, inventory, tracker, snapshot } = await inspectSnapshot(client, expectedNames);
    directory = mkdtempSync(join(outputParent, 'nexus-staging-'));
    const archive = join(directory, 'application-public.dump');
    const privateCredentials = mkdtempSync(join(tmpdir(), 'nexus-staging-auth-'));
    const passwordFile = join(privateCredentials, 'pgpass');
    try {
      const entry = [target.host, target.port, target.database, target.user, target.password].map(pgpassField);
      writeFileSync(passwordFile, entry.join(':') + '\n', { mode: 0o600, flag: 'wx' });
      execFileSync('/usr/bin/pg_dump', [
        '--no-password', '--format=custom', '--schema=public', '--strict-names',
        '--lock-wait-timeout=5s', '--snapshot=' + snapshot, '--file=' + archive,
      ], {
        env: {
          PATH: '/usr/bin:/bin', LANG: 'C', PGHOST: target.host, PGPORT: String(target.port),
          PGDATABASE: target.database, PGUSER: target.user, PGPASSFILE: passwordFile,
          PGSSLMODE: 'verify-full', PGSSLROOTCERT: caFile, PGCONNECT_TIMEOUT: '8',
          PGOPTIONS: '-c default_transaction_read_only=on',
        },
        stdio: 'ignore', timeout: 180_000,
      });
    } finally {
      rmSync(privateCredentials, { recursive: true, force: true });
    }
    await client.query('ROLLBACK');
    const contents = execFileSync('/usr/bin/pg_restore', ['--list', archive], {
      env: { PATH: '/usr/bin:/bin', LANG: 'C' }, stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8', timeout: 15_000,
    });
    assert.match(contents, /\bTABLE DATA public schema_migrations /);
    writeFileSync(join(directory, 'evidence.json'), JSON.stringify({
      projectRef, candidateCommit: manifest.commit, manifestSha256: approvedDigest,
      recordedAt: new Date().toISOString(), scope: 'public schema and data',
      source, inventory, tracker, archiveSha256: await archiveSha256(archive),
      disposition: 'ARCHIVE_CAPTURED_RESTORE_NOT_VERIFIED',
    }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    completed = true;
    process.stdout.write('Staging archive and evidence captured in ' + directory + '\n');
  } finally {
    try {
      await client.end();
    } finally {
      if (directory && !completed) rmSync(directory, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  main().catch(() => {
    process.stderr.write('Staging archive capture stopped (details redacted).\n');
    process.exitCode = 1;
  });
}

module.exports = { baselineFromManifest, pgpassField, inspectSnapshot };
