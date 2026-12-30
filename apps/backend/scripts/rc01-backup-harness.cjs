'use strict';

// Source-only RC01 recovery primitives. No database client, pg_dump,
// provider connection, restore or credential discovery in this module.
const { createCipheriv, createHash, randomBytes } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { lstat, realpath, mkdtemp, link, rm } = require('node:fs/promises');
const { isAbsolute, join, resolve } = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const reference = require('./rc01-backup-source-manifest.json');
const catalog = require('./inf-09b-managed-baseline.json');

const PROJECT = 'dvpgvchvackudnjyosag';
const COMMIT = '49caa8c7a188337ea856a996b35a791226dedb5c';
const DIGEST = '8186a79ef55123ee5c7fa32a9f0a0ab4ffc62bf7bee04832298013a8a10ea9fb';
const PENDING = Object.freeze([
  '0077_account_cleanup_outbox.sql',
  '0079_user_ugc_terms_acceptances.sql',
  '0080_function_search_path_hardening.sql',
]);
const MIGRATOR = 'nexus_staging_migrator';
const TRACKER = 'schema_migrations';
const ARCHIVE_NAME = 'application-public.nexus-aesgcm';
const HEADER = Buffer.from('NEXUS-RC01-AES256GCM-V1\n' + COMMIT + '\n' + DIGEST + '\n', 'ascii');
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const acceptedPlans = new WeakSet();

function requireCheck(condition, message) {
  // Fixed messages only: no URL, credentials, row data or raw inventory.
  if (!condition) throw new Error(message);
}

// Preserve the original UTF-16 code-unit ordering; do not use locale-dependent collation.
function compareNames(left, right) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function sameNames(actual, expected) {
  return Array.isArray(actual) && actual.every((value) => typeof value === 'string') &&
    actual.length === expected.length && new Set(actual).size === actual.length &&
    [...actual].sort(compareNames).every((value, index) => value === expected[index]);
}

function validateManifest(manifest) {
  requireCheck(manifest?.commit === COMMIT && manifest.directory === 'apps/backend/migrations' &&
    manifest.migrationCount === 74 && manifest.manifestSha256 === DIGEST &&
    Array.isArray(manifest.files) && manifest.files.length === 74, 'RC01 manifest identity mismatch');
  requireCheck(reference.commit === COMMIT && reference.manifestSha256 === DIGEST &&
    reference.files.length === 74, 'Pinned manifest fixture mismatch');
  for (let i = 0; i < reference.files.length; i++) {
    const given = manifest.files[i];
    const expected = reference.files[i];
    requireCheck(given?.filename === expected.filename && given.gitBlob === expected.gitBlob &&
      given.sha256 === expected.sha256 && given.bytes === expected.bytes &&
      /^\d{4}_[a-zA-Z0-9_.-]+\.sql$/.test(given.filename) &&
      /^[a-f0-9]{40}$/.test(given.gitBlob) && /^[a-f0-9]{64}$/.test(given.sha256) &&
      Number.isSafeInteger(given.bytes) && given.bytes > 0, 'RC01 migration entry mismatch');
  }
  const names = manifest.files.map((file) => file.filename);
  requireCheck(new Set(names).size === 74 && names.every((name, i) => i === 0 || names[i - 1] < name),
    'RC01 manifest ordering or uniqueness mismatch');
  const digest = createHash('sha256')
    .update(manifest.files.map((file) => file.sha256 + '  ' + file.filename + '\n').join('')).digest('hex');
  requireCheck(digest === DIGEST && sameNames(names.filter((name) => PENDING.includes(name)), PENDING),
    'RC01 manifest digest or pending migration mismatch');
  return names.filter((name) => !PENDING.includes(name));
}

// Future adapters must attest a verified TLS connection and the SAME exported
// read-only snapshot used by the dump. This offline function cannot verify an
// adapter's claims or establish that a database is safe by itself.
function reviewSnapshot(manifest, snapshot) {
  const expectedLedger = validateManifest(manifest);
  requireCheck(snapshot?.projectRef === PROJECT && snapshot.database === 'postgres' &&
    snapshot.loginRole === MIGRATOR && snapshot.effectiveRole === MIGRATOR &&
    snapshot.restrictedRole === true, 'Staging identity or restricted migrator mismatch');
  requireCheck(snapshot.tlsCertificateVerified === true && snapshot.readOnly === true &&
    snapshot.sameSnapshot === true && snapshot.postgresMajor === 17, 'Staging TLS or snapshot guard failed');
  requireCheck(sameNames(snapshot.ledger, expectedLedger), 'Staging migration ledger mismatch');
  requireCheck(catalog.sourceMigrationCount === 71 && catalog.relations.length === 62,
    'Historical catalog fixture mismatch');
  const expectedRelations = catalog.relations.map((entry) => entry.relation).sort(compareNames);
  requireCheck(sameNames(snapshot.relations, expectedRelations), 'Staging relation scope mismatch');
  const expectedTables = catalog.relations.filter((entry) => entry.kind === 'r')
    .map((entry) => entry.relation).sort(compareNames);
  const counts = snapshot.applicationTableCounts;
  requireCheck(counts && typeof counts === 'object' && !Array.isArray(counts) &&
    sameNames(Object.keys(counts), expectedTables), 'Application inventory incomplete');
  // Conservative first capture: only schema + migration ledger, no app rows.
  // Reference/seed rows also stop the gate until separately reviewed.
  for (const name of expectedTables) {
    requireCheck(Number.isSafeInteger(counts[name]) && counts[name] === (name === TRACKER ? 71 : 0),
      'Nonempty or invalid application inventory; separate data review required');
  }
  requireCheck(snapshot.authUsers === 0 && snapshot.storageBuckets === 0 && snapshot.storageObjects === 0,
    'Nonempty or unknown managed data inventory; separate data review required');
  const plan = Object.freeze({
    disposition: 'OFFLINE_CANDIDATE_ONLY_NOT_CAPTURE_AUTHORIZATION',
    projectRef: PROJECT, candidateCommit: COMMIT, manifestSha256: DIGEST,
    migrationCount: 71, pendingMigrations: PENDING,
  });
  acceptedPlans.add(plan);
  return plan;
}

async function digestFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// Encrypt a supplied byte stream without any intermediate plaintext file.
// The caller owns the key; never put it in argv, logs, the archive or evidence.
async function sealStream(plan, source, directory, key, disposition) {
  requireCheck(acceptedPlans.has(plan), 'Unreviewed offline plan');
  requireCheck(source instanceof Readable && Buffer.isBuffer(key) && key.length === 32,
    'Invalid stream or encryption key');
  requireCheck(typeof directory === 'string' && isAbsolute(directory) && resolve(directory) === directory,
    'Expected canonical private output directory');
  const info = await lstat(directory);
  requireCheck(info.isDirectory() && !info.isSymbolicLink() && await realpath(directory) === directory &&
    (info.mode & 0o077) === 0 && (typeof process.getuid !== 'function' || info.uid === process.getuid()),
    'Output directory must be private, owned and non-symlinked');
  const temporary = await mkdtemp(join(directory, '.rc01-seal-'));
  const tempFile = join(temporary, ARCHIVE_NAME);
  const target = join(directory, ARCHIVE_NAME);
  const nonce = randomBytes(NONCE_BYTES);
  const ownedKey = Buffer.from(key);
  try {
    const cipher = createCipheriv('aes-256-gcm', ownedKey, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(HEADER);
    await pipeline(source, async function* (chunks) {
      yield HEADER;
      yield nonce;
      for await (const chunk of chunks) {
        requireCheck(Buffer.isBuffer(chunk) || chunk instanceof Uint8Array, 'Expected binary archive stream');
        yield cipher.update(chunk);
      }
      yield cipher.final();
      yield cipher.getAuthTag();
    }, createWriteStream(tempFile, { flags: 'wx', mode: 0o600 }));
    const archiveSha256 = await digestFile(tempFile);
    const { size } = await lstat(tempFile);
    // Atomic no-overwrite publication; no rename over an existing file.
    await link(tempFile, target);
    return Object.freeze({ archiveName: ARCHIVE_NAME, archiveSha256, encryptedBytes: size,
      disposition });
  } finally {
    ownedKey.fill(0);
    await rm(temporary, { recursive: true, force: true });
  }
}

function sealSyntheticStream(plan, source, directory, key) {
  return sealStream(plan, source, directory, key, 'SYNTHETIC_SEAL_ONLY_NOT_RESTORE_VERIFIED');
}

function sealReviewedArchiveStream(plan, source, directory, key) {
  return sealStream(plan, source, directory, key, 'ENCRYPTED_CANDIDATE_NOT_RESTORE_VERIFIED');
}

if (require.main === module) {
  process.stderr.write('RC01 offline candidate only; managed capture and restore are not implemented.\n');
  process.exitCode = 2;
}

module.exports = { compareNames, validateManifest, reviewSnapshot, sealSyntheticStream, sealReviewedArchiveStream };
