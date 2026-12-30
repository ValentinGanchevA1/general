'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomBytes, createDecipheriv, createHash } = require('node:crypto');
const { mkdtemp, chmod, readFile, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { captureCandidate, buildDumpArgs, escapePgpass } = require('./rc01-backup-capture-adapter.cjs');
const manifest = require('./rc01-backup-source-manifest.json');
const catalog = require('./inf-09b-managed-baseline.json');

const SNAP = '00000003-0000008D-1';
const SYNTHETIC_CA = '-----BEGIN CERTIFICATE-----\nSYNTHETIC-FIXTURE-NOT-A-CERT\n-----END CERTIFICATE-----';
const TARGET = {
  projectRef: 'dvpgvchvackudnjyosag', host: 'db.dvpgvchvackudnjyosag.supabase.co',
  port: 5432, database: 'postgres', user: 'nexus_staging_migrator',
  password: randomBytes(24).toString('hex'), caPem: SYNTHETIC_CA,
};
const SCHEMA = Buffer.from('PGDMP synthetic schema-only fixture');
const LEDGER = Buffer.from('PGDMP synthetic ledger-only fixture');
const FRAME = Buffer.from('NEXUS-RC01-PGDUMP-BUNDLE-V1\n');
const HEADER = Buffer.from('NEXUS-RC01-AES256GCM-V1\n' + manifest.commit + '\n' +
  manifest.manifestSha256 + '\n');

function fake({ identity, relations, ledger, counts, managed, snapshot, failSection, badMagic, failRollback, failClose } = {}) {
  const events = [];
  const dumpArgs = [];
  let active = false;
  const rows = {
    identity: { database: 'postgres', login_role: TARGET.user, effective_role: TARGET.user,
      server_version: 170012, read_only: true, default_read_only: true, repeatable_read: true,
      row_security_off: true, restricted: true, tls: true, tls_version: 'TLSv1.3', ...identity },
    relations: relations ?? catalog.relations.map((r) =>
      ({ relation: r.relation, kind: r.kind, columns: r.columns, owner: TARGET.user })),
    ledger: ledger ?? manifest.files.slice(0, 71).map((f) => ({ filename: f.filename })),
    counts: counts ?? catalog.relations.filter((r) => r.kind === 'r').map((r) =>
      ({ relation: r.relation, count: r.relation === 'schema_migrations' ? '71' : '0' })),
    managed: { auth_users: '0', storage_buckets: '0', storage_objects: '0', ...managed },
  };
  return {
    events, dumpArgs,
    async open(target) {
      events.push('open');
      assert.deepEqual(target, TARGET);
      return {
        client: {
          async query(sql) {
            if (sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY') {
              assert.equal(active, false); active = true; events.push('begin'); return { rows: [] };
            }
            if (sql === 'ROLLBACK') {
              assert.equal(active, true); active = false; events.push('rollback');
              if (failRollback) throw new Error('synthetic rollback error');
              return { rows: [] };
            }
            assert.equal(active, true);
            assert.match(sql, /^SELECT /);
            if (sql.includes('current_database()')) { events.push('identity'); return { rows: [rows.identity] }; }
            if (sql.includes('FROM pg_catalog.pg_class')) { events.push('catalog'); return { rows: rows.relations }; }
            if (sql.includes('SELECT filename FROM')) { events.push('ledger'); return { rows: rows.ledger }; }
            if (sql.includes('UNION ALL')) { events.push('counts'); return { rows: rows.counts }; }
            if (sql.includes('FROM auth.users')) { events.push('managed'); return { rows: [rows.managed] }; }
            if (sql.includes('pg_export_snapshot')) { events.push('snapshot'); return { rows: [{ snapshot: snapshot ?? SNAP }] }; }
            throw new Error('unexpected synthetic query');
          },
        },
        async *dump(args) {
          assert.equal(active, true);
          const section = args.includes('--schema-only') ? 'schema' : 'ledger';
          events.push('dump-' + section);
          dumpArgs.push(args);
          const bytes = badMagic === section ? Buffer.from('BAD') : section === 'schema' ? SCHEMA : LEDGER;
          yield bytes.subarray(0, 2);
          yield bytes.subarray(2);
          if (failSection === section) throw new Error('synthetic pg_dump failed after stdout');
          events.push('done-' + section);
        },
        async close() {
          events.push('close');
          if (failClose) throw new Error('synthetic close error');
        },
      };
    },
  };
}

async function setup(t, overrides = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'nexus-capture-test-'));
  await chmod(directory, 0o700);
  const key = randomBytes(32);
  t.after(async () => { key.fill(0); await rm(directory, { recursive: true, force: true }); });
  return { manifest, target: TARGET, directory, key, ...overrides };
}

function decrypt(archive, key) {
  assert.deepEqual(archive.subarray(0, HEADER.length), HEADER);
  const d = createDecipheriv('aes-256-gcm', key, archive.subarray(HEADER.length, HEADER.length + 12));
  d.setAAD(HEADER);
  d.setAuthTag(archive.subarray(-16));
  return Buffer.concat([d.update(archive.subarray(HEADER.length + 12, -16)), d.final()]);
}

function unframe(plain) {
  assert.deepEqual(plain.subarray(0, FRAME.length), FRAME);
  let p = FRAME.length;
  const sections = [];
  for (let i = 0; i < 2; i++) {
    const chunks = [];
    while (true) {
      assert.ok(p + 4 <= plain.length);
      const n = plain.readUInt32BE(p); p += 4;
      if (n === 0) break;
      assert.ok(p + n <= plain.length);
      chunks.push(plain.subarray(p, p + n)); p += n;
    }
    sections.push(Buffer.concat(chunks));
  }
  assert.equal(p, plain.length);
  return sections;
}

test('pgpass escaping preserves literal backslashes and colons and rejects control characters', () => {
  assert.equal(escapePgpass('synthetic:field\\tail'), String.raw`synthetic\:field\\tail`);
  assert.equal(escapePgpass('plain'), 'plain');
  for (const field of ['bad\nfield', 'bad\rfield', 'bad\0field']) {
    assert.throws(() => escapePgpass(field), /Invalid credential field/);
  }
});

test('two positive-scope dump arguments bind the same exported snapshot', () => {
  const schema = buildDumpArgs(SNAP, 'schema');
  const ledger = buildDumpArgs(SNAP, 'ledger');
  assert.deepEqual(schema, ['--no-password', '--format=custom', '--strict-names', '--no-large-objects',
    '--lock-wait-timeout=5s', '--snapshot=' + SNAP, '--schema-only', '--schema=public']);
  assert.deepEqual(ledger, ['--no-password', '--format=custom', '--strict-names', '--no-large-objects',
    '--lock-wait-timeout=5s', '--snapshot=' + SNAP, '--data-only', '--table=public.schema_migrations']);
  assert.throws(() => buildDumpArgs(SNAP + ' --dbname=production', 'schema'));
  assert.throws(() => buildDumpArgs(SNAP, 'all-data'));
});

test('same snapshot and two successful synthetic streams produce one authenticated bundle', async (t) => {
  const options = await setup(t);
  const deps = fake();
  const result = await captureCandidate(options, deps);
  assert.deepEqual(deps.events, ['open','begin','identity','catalog','ledger','counts','managed','snapshot',
    'dump-schema','done-schema','dump-ledger','done-ledger','rollback','close']);
  assert.deepEqual(deps.dumpArgs, [buildDumpArgs(SNAP, 'schema'), buildDumpArgs(SNAP, 'ledger')]);
  const archive = await readFile(join(options.directory, result.archiveName));
  assert.deepEqual(unframe(decrypt(archive, options.key)), [SCHEMA, LEDGER]);
  assert.equal(result.archiveSha256, createHash('sha256').update(archive).digest('hex'));
  assert.equal(result.disposition, 'ENCRYPTED_CANDIDATE_NOT_RESTORE_VERIFIED');
  assert.deepEqual(await readdir(options.directory), [result.archiveName]);
});

test('wrong project, host, user, port or secret syntax stops before any dependency opens', async (t) => {
  const options = await setup(t);
  for (const change of [{ projectRef: 'hmtwlkplyjbskljntdkl' }, { host: 'db.hmtwlkplyjbskljntdkl.supabase.co' },
    { user: 'postgres' }, { port: 6543 }, { password: 'bad\npass' }, { caPem: 'bad' }]) {
    const deps = fake();
    await assert.rejects(captureCandidate({ ...options, target: { ...TARGET, ...change } }, deps));
    assert.deepEqual(deps.events, []);
  }
});

test('manifest tamper and insecure output stop before opening a session', async (t) => {
  const options = await setup(t);
  const candidate = structuredClone(manifest);
  candidate.files[0].sha256 = 'f'.repeat(64);
  const deps = fake();
  await assert.rejects(captureCandidate({ ...options, manifest: candidate }, deps));
  await chmod(options.directory, 0o755);
  await assert.rejects(captureCandidate(options, deps));
  assert.deepEqual(deps.events, []);
});

test('read-only, role, TLS, isolation and RLS guard failures rollback without any dump', async (t) => {
  const options = await setup(t);
  for (const identity of [{ read_only: false }, { default_read_only: false }, { repeatable_read: false },
    { row_security_off: false }, { restricted: false }, { tls: false }, { tls_version: 'TLSv1' },
    { effective_role: 'postgres' }, { server_version: 160012 }]) {
    const deps = fake({ identity });
    await assert.rejects(captureCandidate(options, deps));
    assert.deepEqual(deps.events, ['open','begin','identity','rollback','close']);
  }
  assert.deepEqual(await readdir(options.directory), []);
});

test('catalog drift, ledger drift or nonempty/unknown data refuses before snapshot export', async (t) => {
  const options = await setup(t);
  const badRelations = catalog.relations.map((r) => ({ ...r, owner: TARGET.user }));
  badRelations[0].owner = 'postgres';
  const nonempty = catalog.relations.filter((r) => r.kind === 'r').map((r) =>
    ({ relation: r.relation, count: r.relation === 'schema_migrations' ? '71' : r.relation === 'users' ? '1' : '0' }));
  for (const fixture of [{ relations: badRelations }, { ledger: [] }, { counts: nonempty },
    { managed: { auth_users: '1' } }, { managed: { storage_objects: null } }]) {
    const deps = fake(fixture);
    await assert.rejects(captureCandidate(options, deps));
    assert.equal(deps.events.includes('snapshot'), false);
    assert.deepEqual(deps.events.slice(-2), ['rollback','close']);
    assert.deepEqual(deps.dumpArgs, []);
  }
  assert.deepEqual(await readdir(options.directory), []);
});

test('catalog accepts reordered string columns but rejects non-string column metadata', async (t) => {
  const valid = catalog.relations.map((r) =>
    ({ ...r, owner: TARGET.user, columns: [...r.columns].reverse() }));
  const options = await setup(t);
  const invalid = structuredClone(valid);
  invalid.find((r) => r.columns.length > 0).columns[0] = 123;
  const rejected = fake({ relations: invalid });
  await assert.rejects(captureCandidate(options, rejected), /redacted/);
  assert.deepEqual(rejected.events, ['open','begin','identity','catalog','rollback','close']);
  assert.deepEqual(await readdir(options.directory), []);
  const accepted = fake({ relations: valid });
  const result = await captureCandidate(options, accepted);
  assert.equal(result.disposition, 'ENCRYPTED_CANDIDATE_NOT_RESTORE_VERIFIED');
  assert.deepEqual(accepted.events.slice(-2), ['rollback','close']);
});

test('early guard failure plus cleanup failure closes once and redacts both errors', async (t) => {
  const options = await setup(t);
  for (const fixture of [{ failRollback: true }, { failClose: true }, { failRollback: true, failClose: true }]) {
    const deps = fake({ identity: { read_only: false }, ...fixture });
    await assert.rejects(captureCandidate(options, deps),
      (error) => error.message === 'Staging capture cleanup failed (details redacted)');
    assert.deepEqual(deps.events, ['open','begin','identity','rollback','close']);
    assert.deepEqual(deps.dumpArgs, []);
    assert.deepEqual(await readdir(options.directory), []);
  }
});

test('malformed exported snapshot never reaches dump', async (t) => {
  const options = await setup(t);
  const deps = fake({ snapshot: 'x --other-target' });
  await assert.rejects(captureCandidate(options, deps));
  assert.deepEqual(deps.dumpArgs, []);
  assert.deepEqual(deps.events.slice(-2), ['rollback','close']);
});

test('partial stdout, malformed custom archive, rollback or connection close failure publishes nothing', async (t) => {
  const options = await setup(t);
  for (const fixture of [{ failSection: 'schema' }, { failSection: 'ledger' }, { badMagic: 'ledger' },
    { failRollback: true }, { failClose: true }]) {
    const deps = fake(fixture);
    await assert.rejects(captureCandidate(options, deps), /redacted/);
    assert.equal(deps.events.filter((e) => e === 'close').length, 1);
    assert.deepEqual(await readdir(options.directory), []);
  }
});

test('adapter error redacts underlying connection details', async (t) => {
  const options = await setup(t);
  await assert.rejects(captureCandidate(options, { async open() {
    throw new Error('postgres://synthetic-secret@example.invalid');
  }}), (e) => e.message === 'Staging capture stopped (details redacted)');
});

test('module CLI cannot start capture', () => {
  assert.throws(() => execFileSync(process.execPath, [require.resolve('./rc01-backup-capture-adapter.cjs')],
    { env: {}, stdio: 'pipe' }), (e) => e.status === 2);
});

test('existing output is rejected before opening any session', async (t) => {
  const options = await setup(t);
  await require('node:fs/promises').writeFile(join(options.directory, 'application-public.nexus-aesgcm'),
    Buffer.from('synthetic existing cipher'));
  const deps = fake();
  await assert.rejects(captureCandidate(options, deps));
  assert.deepEqual(deps.events, []);
});

test('child lifecycle waits for close, rejects nonzero exit and kills on cancelled iteration', async () => {
  const { EventEmitter } = require('node:events');
  const { Readable } = require('node:stream');
  const { consumeDumpChild } = require('./rc01-backup-capture-adapter.cjs');
  function child(code, signal) {
    const proc = new EventEmitter();
    proc.kills = [];
    proc.stdout = Readable.from([SCHEMA]);
    proc.kill = (value) => { proc.kills.push(value); proc.emit('close', null, value); };
    if (code !== undefined) proc.stdout.once('end', () => setImmediate(() => proc.emit('close', code, signal)));
    return proc;
  }
  const collect = async (iter) => {
    const list = [];
    for await (const chunk of iter) list.push(chunk);
    return Buffer.concat(list);
  };
  assert.deepEqual(await collect(consumeDumpChild(child(0, null))), SCHEMA);
  await assert.rejects(collect(consumeDumpChild(child(1, null))), /failed/);
  await assert.rejects(collect(consumeDumpChild(child(null, 'SIGKILL'))), /failed/);
  const pending = child(undefined, null);
  const iterator = consumeDumpChild(pending);
  assert.deepEqual((await iterator.next()).value, SCHEMA);
  await iterator.return();
  assert.deepEqual(pending.kills, ['SIGKILL']);
  const failed = child(undefined, null);
  const failedIterator = consumeDumpChild(failed);
  failed.emit('error', new Error('synthetic spawn error'));
  failed.emit('close', -2, null);
  await assert.rejects(collect(failedIterator), /failed/);
});
