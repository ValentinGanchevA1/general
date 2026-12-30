'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDecipheriv, createHash, randomBytes } = require('node:crypto');
const { mkdtemp, chmod, readdir, readFile, lstat, rm, symlink } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Readable } = require('node:stream');
const { execFileSync } = require('node:child_process');
const { compareNames, validateManifest, reviewSnapshot, sealSyntheticStream } = require('./rc01-backup-harness.cjs');
const manifest = require('./rc01-backup-source-manifest.json');
const catalog = require('./inf-09b-managed-baseline.json');

function snapshot() {
  return {
    projectRef: 'dvpgvchvackudnjyosag', database: 'postgres',
    loginRole: 'nexus_staging_migrator', effectiveRole: 'nexus_staging_migrator',
    restrictedRole: true, tlsCertificateVerified: true, readOnly: true, sameSnapshot: true,
    postgresMajor: 17, ledger: manifest.files.slice(0, 71).map((file) => file.filename),
    relations: catalog.relations.map((entry) => entry.relation),
    applicationTableCounts: Object.fromEntries(catalog.relations.filter((entry) => entry.kind === 'r')
      .map((entry) => [entry.relation, entry.relation === 'schema_migrations' ? 71 : 0])),
    authUsers: 0, storageBuckets: 0, storageObjects: 0,
  };
}
const plan = () => reviewSnapshot(manifest, snapshot());
const bytes = Buffer.from('synthetic-only fixture: no database, no credentials');
const stream = () => Readable.from([bytes.subarray(0, 17), bytes.subarray(17)]);
const header = Buffer.from('NEXUS-RC01-AES256GCM-V1\n' + manifest.commit + '\n' +
  manifest.manifestSha256 + '\n', 'ascii');

async function privateDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'nexus-rc01-test-'));
  await chmod(dir, 0o700);
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function decryptForTest(archive, key) {
  assert.deepEqual(archive.subarray(0, header.length), header);
  const nonce = archive.subarray(header.length, header.length + 12);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  decipher.setAAD(header);
  decipher.setAuthTag(archive.subarray(-16));
  return Buffer.concat([decipher.update(archive.subarray(header.length + 12, -16)), decipher.final()]);
}

test('explicit name comparator preserves code-unit ordering without locale dependence', () => {
  const values = ['a_', 'a-', 'a', 'A', '0079_z.sql', '0079_A.sql', '0079_a.sql', 'a.', 'a0'];
  assert.deepEqual([...values].sort(compareNames),
    ['0079_A.sql', '0079_a.sql', '0079_z.sql', 'A', 'a', 'a-', 'a.', 'a0', 'a_']);
  assert.equal(compareNames('same', 'same'), 0);
});

test('exact manifest binds 74 entries and the 71-name baseline', () => {
  assert.equal(validateManifest(manifest).length, 71);
  assert.deepEqual(plan().pendingMigrations, [
    '0077_account_cleanup_outbox.sql', '0079_user_ugc_terms_acceptances.sql',
    '0080_function_search_path_hardening.sql',
  ]);
});

test('rejects historical manifest, changed hashes, blob, byte length, ordering and commit', () => {
  for (const change of [
    (m) => { m.files.pop(); m.migrationCount = 73; },
    (m) => { m.files[0].sha256 = '0'.repeat(64); },
    (m) => { m.files[0].gitBlob = '0'.repeat(40); },
    (m) => { m.files[0].bytes += 1; },
    (m) => { [m.files[0], m.files[1]] = [m.files[1], m.files[0]]; },
    (m) => { m.commit = '1'.repeat(40); },
    (m) => { m.manifestSha256 = '2'.repeat(64); },
  ]) {
    const candidate = structuredClone(manifest);
    change(candidate);
    assert.throws(() => validateManifest(candidate));
  }
});

test('fails closed on production ref, admin role, TLS, read-only and snapshot mismatch', () => {
  for (const bad of [
    { projectRef: 'hmtwlkplyjbskljntdkl' }, { loginRole: 'postgres' },
    { effectiveRole: 'postgres' }, { restrictedRole: false }, { tlsCertificateVerified: false },
    { readOnly: false }, { sameSnapshot: false }, { postgresMajor: 16 }, { database: 'other' },
  ]) assert.throws(() => reviewSnapshot(manifest, { ...snapshot(), ...bad }));
});

test('rejects missing, duplicate or unreviewed migration rows and extra schema objects', () => {
  const base = snapshot();
  for (const ledger of [
    base.ledger.slice(1), [...base.ledger, base.ledger[0]],
    [...base.ledger.slice(1), 'unreviewed.sql'],
    [...base.ledger, ...plan().pendingMigrations],
  ]) assert.throws(() => reviewSnapshot(manifest, { ...snapshot(), ledger }));
  assert.throws(() => reviewSnapshot(manifest, { ...base, relations: [...base.relations, 'unknown'] }));
});

test('rejects nonempty app/auth/storage and missing or unknown app inventory', () => {
  for (const change of [
    (s) => { s.applicationTableCounts.users = 1; },
    (s) => { s.applicationTableCounts.schema_migrations = 70; },
    (s) => { delete s.applicationTableCounts.users; },
    (s) => { s.applicationTableCounts.unknown = 0; },
    (s) => { s.applicationTableCounts.users = '0'; },
    (s) => { s.authUsers = 1; },
    (s) => { s.storageBuckets = 1; },
    (s) => { s.storageObjects = 1; },
    (s) => { delete s.storageObjects; },
  ]) {
    const candidate = snapshot();
    change(candidate);
    assert.throws(() => reviewSnapshot(manifest, candidate));
  }
});

test('seals synthetic bytes, verifies digest, AEAD authentication and private output', async (t) => {
  const dir = await privateDir(t);
  const key = randomBytes(32);
  try {
    const result = await sealSyntheticStream(plan(), stream(), dir, key);
    const archive = await readFile(join(dir, result.archiveName));
    assert.deepEqual(decryptForTest(archive, key), bytes);
    assert.equal(result.archiveSha256, createHash('sha256').update(archive).digest('hex'));
    assert.equal(result.encryptedBytes, archive.length);
    assert.equal(archive.includes(bytes), false);
    assert.equal((await lstat(join(dir, result.archiveName))).mode & 0o077, 0);
    assert.deepEqual(await readdir(dir), [result.archiveName]);
    assert.throws(() => decryptForTest(archive, randomBytes(32)));
    const tampered = Buffer.from(archive);
    tampered[header.length + 12] ^= 1;
    assert.throws(() => decryptForTest(tampered, key));
    assert.throws(() => decryptForTest(archive.subarray(0, -1), key));
  } finally { key.fill(0); }
});

test('fresh nonces produce different ciphertext even for the same key and payload', async (t) => {
  const one = await privateDir(t);
  const two = await privateDir(t);
  const key = randomBytes(32);
  try {
    const a = await sealSyntheticStream(plan(), stream(), one, key);
    const b = await sealSyntheticStream(plan(), stream(), two, key);
    assert.notEqual(a.archiveSha256, b.archiveSha256);
    const aa = await readFile(join(one, a.archiveName));
    const bb = await readFile(join(two, b.archiveName));
    assert.notDeepEqual(aa.subarray(header.length, header.length + 12), bb.subarray(header.length, header.length + 12));
  } finally { key.fill(0); }
});

test('never overwrites an existing archive and cleans temporary files', async (t) => {
  const dir = await privateDir(t);
  const key = randomBytes(32);
  try {
    const first = await sealSyntheticStream(plan(), stream(), dir, key);
    const original = await readFile(join(dir, first.archiveName));
    await assert.rejects(sealSyntheticStream(plan(), stream(), dir, key), { code: 'EEXIST' });
    assert.deepEqual(await readFile(join(dir, first.archiveName)), original);
    assert.deepEqual(await readdir(dir), [first.archiveName]);
  } finally { key.fill(0); }
});

test('stream failure leaves no artifact and untrusted plan or wrong key is rejected', async (t) => {
  const dir = await privateDir(t);
  const key = randomBytes(32);
  try {
    await assert.rejects(sealSyntheticStream({}, stream(), dir, key));
    await assert.rejects(sealSyntheticStream(plan(), stream(), dir, Buffer.alloc(31)));
    const broken = Readable.from((async function* () {
      yield bytes;
      throw new Error('synthetic interruption');
    })());
    await assert.rejects(sealSyntheticStream(plan(), broken, dir, key));
    assert.deepEqual(await readdir(dir), []);
  } finally { key.fill(0); }
});

test('rejects public directory and symlink output paths', async (t) => {
  const dir = await privateDir(t);
  const other = await privateDir(t);
  const key = randomBytes(32);
  try {
    await chmod(dir, 0o755);
    await assert.rejects(sealSyntheticStream(plan(), stream(), dir, key));
    const alias = join(other, 'alias');
    await symlink(dir, alias);
    await assert.rejects(sealSyntheticStream(plan(), stream(), alias, key));
    assert.deepEqual(await readdir(dir), []);
  } finally { key.fill(0); }
});

test('CLI fails closed; no capture/restore command is exposed', () => {
  assert.throws(() => execFileSync(process.execPath, [require.resolve('./rc01-backup-harness.cjs')],
    { env: {}, stdio: 'pipe' }), (error) => error.status === 2);
});
