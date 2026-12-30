'use strict';
// Local-only transport/capture/restore fixture. The real managed dependency
// factory is deliberately never called; psql supplies a TLS local session.
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { createHash, createDecipheriv, randomBytes } = require('node:crypto');
const { readFileSync, writeFileSync, lstatSync, realpathSync, mkdirSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { createEvidence, trackedSession, assertEvidence } = require('./probes.cjs');
const { captureCandidate, consumeDumpChild } = require('./rc01-backup-capture-adapter.cjs');
const { compareNames } = require('./rc01-backup-harness.cjs');
const manifest = require('./rc01-backup-source-manifest.json');
const catalog = require('./inf-09b-managed-baseline.json');
const root = process.env.NEXUS_LOCAL_ROOT;
const bin = process.env.NEXUS_LOCAL_BIN;
assert.match(root, /^\/tmp\/tmp\.[a-zA-Z0-9]+$/);
assert.match(bin, /^\/usr\/lib\/postgresql\/17\/bin$/);
assert.equal(realpathSync(root), root);
assert.equal(lstatSync(root).mode & 0o077, 0);
const psql = join(bin, 'psql');
const dump = join(bin, 'pg_dump');
const restore = join(bin, 'pg_restore');
const PORT = '55432';
const ROLE = 'nexus_staging_migrator';
const DEST = 'nexus_restore_fixture';
const clean = { PATH: '/usr/bin:/bin', LANG: 'C' };
const localAdmin = ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', join(root, 'socket'), '-p', PORT, '-U', 'postgres'];
const sql = (db, text) => execFileSync(psql, [...localAdmin, '-d', db],
  { input: text + '\n', env: clean, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000 }).trim();
const name = (s) => { assert.match(s, /^[a-z][a-z0-9_]*$/); return '"' + s + '"'; };
const ledgerNames = manifest.files.slice(0, 71).map((f) => f.filename);
const password = randomBytes(24).toString('hex'); // local, synthetic only
const ca = readFileSync(join(root, 'ca.pem'), 'utf8');
const passfile = join(root, 'fixture.pgpass');
writeFileSync(passfile, '127.0.0.1:' + PORT + ':postgres:' + ROLE + ':' + password + '\n', { mode: 0o600, flag: 'wx' });
const tlsEnv = { ...clean, HOME: root, PGHOST: '127.0.0.1', PGPORT: PORT, PGDATABASE: 'postgres',
  PGUSER: ROLE, PGPASSFILE: passfile, PGSSLMODE: 'verify-full', PGSSLROOTCERT: join(root, 'ca.pem'),
  PGCONNECT_TIMEOUT: '5', PGOPTIONS: '-c default_transaction_read_only=on -c row_security=off -c statement_timeout=30000 -c lock_timeout=5000' };

function fixtureSql() {
  const commands = [
    'CREATE EXTENSION postgis;', 'CREATE EXTENSION citext;', 'CREATE EXTENSION pgcrypto;',
    "CREATE ROLE " + ROLE + " LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION PASSWORD '" + password + "';",
    'GRANT USAGE, CREATE ON SCHEMA public TO ' + ROLE + ';',
    'CREATE SCHEMA auth; CREATE SCHEMA storage;',
    'CREATE TABLE auth.users(id text); CREATE TABLE storage.buckets(id text); CREATE TABLE storage.objects(id text);',
    'GRANT USAGE ON SCHEMA auth,storage TO ' + ROLE + ';',
    'GRANT SELECT ON auth.users,storage.buckets,storage.objects TO ' + ROLE + ';',
    'SET ROLE ' + ROLE + ';',
  ];
  for (const r of catalog.relations) {
    const relation = 'public.' + name(r.relation);
    if (r.kind === 'r') {
      const cols = r.columns.map((c) => {
        let type = ' text';
        if (r.relation === 'schema_migrations' && c === 'applied_at') type = ' timestamptz NOT NULL';
        else if (r.relation === 'schema_migrations' && c === 'filename') type = ' text PRIMARY KEY';
        return name(c) + type;
      });
      commands.push('CREATE TABLE ' + relation + '(' + cols.join(',') + ');');
    } else if (r.kind === 'S') commands.push('CREATE SEQUENCE ' + relation + ';');
    else if (r.kind === 'v') commands.push('CREATE VIEW ' + relation + ' AS SELECT ' +
      r.columns.map((c) => 'NULL::text AS ' + name(c)).join(',') + ' WHERE false;');
    else throw new Error('Unsupported fixture relation kind');
  }
  for (const f of ledgerNames) {
    assert.match(f, /^\d{4}_[a-zA-Z0-9_.-]+\.sql$/);
    commands.push("INSERT INTO public.schema_migrations(filename, applied_at) VALUES ('" + f + "','2026-01-01T00:00:00Z');");
  }
  commands.push('RESET ROLE;');
  return commands.join('\n');
}

// psql JSON adapter is local fixture-only. All queries are produced by the
// reviewed capture code. No driver claim: managed node-postgres is untested.
function localSession() {
  const proc = spawn(psql, ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    env: tlsEnv, stdio: ['pipe','pipe','ignore'], shell: false,
  });
  const reader = createInterface({ input: proc.stdout, crlfDelay: Infinity });
  let active;
  let closed = false;
  const ended = new Promise((resolve) => {
    proc.once('error', () => { if (active) { active.reject(new Error('local psql error')); active = null; } });
    proc.once('close', (code) => {
      closed = true;
      if (active) { active.reject(new Error('local psql exited')); active = null; }
      resolve(code);
    });
  });
  reader.on('line', (line) => {
    if (!active) return;
    if (line === active.marker) {
      const current = active; active = null;
      try { current.resolve({ rows: current.select ? JSON.parse(current.lines.join('\n')) : [] }); }
      catch { current.reject(new Error('invalid local query response')); }
    } else active.lines.push(line);
  });
  return {
    client: { query(query) {
      assert.equal(closed, false); assert.equal(active, undefined);
      const select = query.startsWith('SELECT ');
      assert.ok(select || ['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY','ROLLBACK'].includes(query));
      const marker = 'NEXUS_END_' + randomBytes(12).toString('hex');
      return new Promise((resolve, reject) => {
        active = { marker, select, lines: [], resolve, reject };
        // Query is reviewed source SQL only; fixture wrapper returns JSON rows.
        const statement = select ? "SELECT COALESCE(json_agg(q),'[]'::json) FROM (" + query + ") q;" : query + ';';
        proc.stdin.write(statement + '\n\\echo ' + marker + '\n');
      }).finally(() => { if (active === null) active = undefined; });
    }},
    dump(args) {
      const child = spawn(dump, args, { env: tlsEnv, stdio: ['ignore','pipe','ignore'],
        shell: false, timeout: 180000, killSignal: 'SIGKILL' });
      return consumeDumpChild(child);
    },
    async close() {
      if (!closed) proc.stdin.end('\\q\n');
      assert.equal(await ended, 0, 'local psql session did not close cleanly');
    },
  };
}

// Stable comparison of synthetic ledger content, not only migration names.
const LEDGER_ROWS = 'SELECT filename, extract(epoch FROM applied_at)::bigint::text AS applied_epoch FROM public.schema_migrations ORDER BY filename';
const ledgerRows = (db) => JSON.parse(sql(db, "SELECT COALESCE(json_agg(q ORDER BY q.filename),'[]'::json) FROM (" + LEDGER_ROWS + ") q;"));
const initialEpoch = '1767225600';
const changedEpoch = '1767312000';
function updateFixtureEpoch(filename, epoch) {
  assert.match(filename, /^\d{4}_[a-zA-Z0-9_.-]+\.sql$/);
  assert.ok([initialEpoch, changedEpoch].includes(epoch));
  const updated = sql('postgres', "UPDATE public.schema_migrations SET applied_at=to_timestamp(" + epoch + ") WHERE filename='" + filename + "' RETURNING filename;");
  assert.equal(updated, filename);
}

// All observations use a distinct local admin session over the private
// Unix socket. The real restricted TLS capture connection is unchanged.
async function waitForActivity(pid, phase) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  for (let attempt = 0; attempt < 30; attempt++) {
    const row = JSON.parse(sql('postgres', "SELECT COALESCE((SELECT json_build_object('state',state,'in_transaction',xact_start IS NOT NULL) FROM pg_stat_activity WHERE pid=" + pid + " AND usename='" + ROLE + "' AND datname='postgres'),'null'::json);"));
    if (phase === 'closed' && row === null) return;
    if (phase === 'beforeRollback' && row?.state === 'idle in transaction' && row.in_transaction === true) return;
    if (phase === 'afterRollback' && row?.state === 'idle' && row.in_transaction === false) return;
    await delay(75);
  }
  assert.fail('Server activity did not reach required state: ' + phase);
}

async function assertNoCaptureSessions() {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (sql('postgres', "SELECT count(*) FROM pg_stat_activity WHERE usename='" + ROLE + "';") === '0') return;
    await delay(75);
  }
  assert.fail('Restricted capture sessions remain on server');
}

function dependencies(evidence, onSecondDump) {
  return {
    async open() {
      const session = localSession();
      try {
        const { rows } = await session.client.query('SELECT pg_backend_pid() AS pid');
        assert.equal(rows.length, 1);
        const pid = rows[0].pid;
        assert.ok(Number.isInteger(pid) && pid > 0);
        return trackedSession(session, evidence, phase => waitForActivity(pid, phase), onSecondDump);
      } catch (error) {
        await session.close();
        throw error;
      }
    },
  };
}

function snapshotWriter(before, changed) {
  return async (client) => {
    assert.deepEqual((await client.query(LEDGER_ROWS)).rows, before);
    updateFixtureEpoch(before[0].filename, changedEpoch);
    assert.deepEqual(ledgerRows('postgres'), changed, 'committed writer not visible outside snapshot');
    assert.deepEqual((await client.query(LEDGER_ROWS)).rows, before, 'writer leaked into exported source snapshot');
  };
}

function captureOptions(directory, key) {
  return {
    manifest, directory, key,
    // Marker only: injected dependencies use local 127.0.0.1:55432.
    target: { projectRef:'dvpgvchvackudnjyosag', host:'db.dvpgvchvackudnjyosag.supabase.co',
      port:5432, database:'postgres', user:ROLE, password, caPem:ca },
  };
}

// A source-shape fingerprint: ordered normalized metadata, never user rows.
// Compare names/owners, column types/defaults/nullability, view definitions,
// constraint/index definitions and effective relation ACLs in this fixture.
function relationMetadata(db) {
  return JSON.parse(sql(db, `SELECT json_agg(q ORDER BY q.relation) FROM (
    SELECT c.relname AS relation,c.relkind AS kind,c.relowner::regrole::text AS owner,
      COALESCE((SELECT json_agg(json_build_object(
        'name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'notnull',a.attnotnull,
        'identity',a.attidentity,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid))
        ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
        WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND c.relkind<>'S'),'[]'::json) AS columns,
      COALESCE((SELECT json_agg(json_build_object('name',k.conname,'definition',pg_get_constraintdef(k.oid,true))
        ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid),'[]'::json) AS constraints,
      COALESCE((SELECT json_agg(pg_get_indexdef(i.indexrelid) ORDER BY ic.relname)
        FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid WHERE i.indrelid=c.oid),'[]'::json) AS indexes,
      CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) ELSE NULL END AS view_definition,
      COALESCE((SELECT json_agg(x ORDER BY x.grantor,x.grantee,x.privilege_type,x.is_grantable)
        FROM (SELECT a.grantor::regrole::text AS grantor,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END AS grantee,
          a.privilege_type,a.is_grantable FROM aclexplode(COALESCE(c.relacl,
            acldefault(CASE WHEN c.relkind='S' THEN 's'::"char" ELSE 'r'::"char" END,c.relowner))) a) x),'[]'::json) AS acl
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p','v','S','m','f')
      AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass
        AND d.objid=c.oid AND d.deptype='e')
  ) q;`));
}

async function qualifyInjectedFailure(before, key) {
  const directory = join(root, 'failure-out');
  mkdirSync(directory, { mode: 0o700 });
  const evidence = createEvidence('failure');
  await assert.rejects(captureCandidate(captureOptions(directory, key), dependencies(evidence, async () => {
    assert.fail('Failure test must not execute a concurrent writer');
  })), { message: 'Staging capture stopped (details redacted)' });
  assertEvidence(evidence);
  await assertNoCaptureSessions();
  assert.deepEqual(readdirSync(directory), []);
  assert.deepEqual(ledgerRows('postgres'), before);
  console.log('RC14_P13_INJECTED_FAILURE_ROLLBACK PASS server_idle_then_closed');
  console.log('RC14_P13_FAILURE_NO_ARTIFACT PASS empty_output_unchanged_ledger');
}

function decryptAndSplit(archive, key) {
  const header = Buffer.from('NEXUS-RC01-AES256GCM-V1\n' + manifest.commit + '\n' + manifest.manifestSha256 + '\n');
  assert.deepEqual(archive.subarray(0,header.length),header);
  const decipher = createDecipheriv('aes-256-gcm', key, archive.subarray(header.length,header.length+12));
  decipher.setAAD(header); decipher.setAuthTag(archive.subarray(-16));
  // Complete authentication before making even synthetic plaintext available.
  const plain = Buffer.concat([decipher.update(archive.subarray(header.length+12,-16)),decipher.final()]);
  const magic = Buffer.from('NEXUS-RC01-PGDUMP-BUNDLE-V1\n');
  assert.deepEqual(plain.subarray(0,magic.length),magic);
  let p = magic.length;
  const sections = [];
  for (let i=0;i<2;i++) {
    const chunks=[];
    for (;;) {
      assert.ok(p+4<=plain.length);
      const n=plain.readUInt32BE(p); p+=4;
      if (!n) break;
      assert.ok(n<=1048576 && p+n<=plain.length);
      chunks.push(plain.subarray(p,p+n)); p+=n;
    }
    const section=Buffer.concat(chunks);
    assert.equal(section.subarray(0,5).toString('ascii'),'PGDMP');
    sections.push(section);
  }
  assert.equal(p,plain.length);
  return sections;
}

let stage='initialization';
async function main() {
  const start = Date.now();
  // Fresh local container has no external data, only synthetic schema shapes.
  const version = sql('postgres','SHOW server_version_num;');
  assert.ok(Number(version)>=170012 && Number(version)<180000);
  sql('postgres', fixtureSql());
  console.log('LOCAL_PG_POSTGIS_FIXTURE PASS', version, sql('postgres',"SELECT extversion FROM pg_extension WHERE extname='postgis';"));
  const key = randomBytes(32);
  try {
    stage = 'capture-concurrent-snapshot';
    const before = ledgerRows('postgres');
    assert.deepEqual(before.map(row => row.filename), ledgerNames);
    assert.ok(before.every(row => row.applied_epoch === initialEpoch));
    const changed = before.map((row,index) => index === 0 ? { ...row, applied_epoch: changedEpoch } : row);
    const sourceMetadata = relationMetadata('postgres');
    assert.equal(sourceMetadata.length, catalog.relations.length);
    const evidence = createEvidence('snapshot');
    const result = await captureCandidate(captureOptions(join(root,'out'), key),
      dependencies(evidence, snapshotWriter(before, changed)));
    assertEvidence(evidence);
    await assertNoCaptureSessions();
    assert.deepEqual(ledgerRows('postgres'), changed);
    console.log('RC14_P13_EXPORT_SNAPSHOT_WRITER PASS same_snapshot_two_streams');
    console.log('RC14_P13_SUCCESS_ROLLBACK PASS server_idle_then_closed');
    const archive=readFileSync(join(root,'out',result.archiveName));
    assert.equal(createHash('sha256').update(archive).digest('hex'),result.archiveSha256);
    const [schema,ledger]=decryptAndSplit(archive,key);
    console.log('LOCAL_CAPTURE_AUTHENTICATED PASS', result.encryptedBytes);
    stage = 'archive-list';
    for (const [file,bytes] of [['schema.dump',schema],['ledger.dump',ledger]]) {
      writeFileSync(join(root,file),bytes,{mode:0o600,flag:'wx'});
      execFileSync(restore,['--list',join(root,file)],{env:clean,stdio:['ignore','ignore','pipe'],timeout:15000});
    }
    stage = 'create-restore-database';
    sql('postgres','CREATE DATABASE ' + DEST + ' TEMPLATE template0;');
    // Extensions are provider dependencies, preinstalled in the separate local target.
    stage = 'restore-extensions';
    sql(DEST,'CREATE EXTENSION postgis; CREATE EXTENSION citext; CREATE EXTENSION pgcrypto;');
    stage = 'prepare-public-toc';
    const publicSchemaState = (db) => JSON.parse(sql(db, "SELECT json_build_object('owner',n.nspowner::regrole::text,'acl',(SELECT COALESCE(json_agg(x ORDER BY x.grantor,x.grantee,x.privilege_type,x.is_grantable),'[]'::json) FROM (SELECT a.grantor::regrole::text AS grantor,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END AS grantee,a.privilege_type,a.is_grantable FROM aclexplode(COALESCE(n.nspacl,acldefault('n',n.nspowner))) a) x)) FROM pg_namespace n WHERE n.nspname='public';"));
    const sourcePublic = publicSchemaState('postgres');
    const targetPublic = publicSchemaState(DEST);
    assert.equal(targetPublic.owner,sourcePublic.owner,'public schema owner mismatch');
    const toc = execFileSync(restore,['--list',join(root,'schema.dump')],
      {env:clean,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:15000});
    const lines = toc.split(/\r?\n/);
    const entries = lines.map((line,index)=>({index,match:line.match(/^\d+;\s+\d+\s+\d+\s+SCHEMA\s+-\s+public\s+(\S+)\s*$/)})).filter(x=>x.match);
    assert.equal(entries.length,1,'expected exactly one public SCHEMA TOC entry');
    assert.equal(entries[0].match[1],sourcePublic.owner,'TOC owner differs');
    lines[entries[0].index] = ';' + lines[entries[0].index];
    const tocPath = join(root,'schema-restore.list');
    writeFileSync(tocPath,lines.join('\n'),{mode:0o600,flag:'wx'});
    console.log('LOCAL_PUBLIC_SCHEMA_TOC PASS owner='+sourcePublic.owner+' skipped=1');
    for (const file of ['schema.dump','ledger.dump']) {
      stage = 'restore-' + file;
      execFileSync(restore,['--exit-on-error','--no-password','-h',join(root,'socket'),'-p',PORT,
        '-U','postgres','-d',DEST,...(file==='schema.dump'?['--use-list='+tocPath]:[]),join(root,file)],{env:clean,stdio:['ignore','ignore','pipe'],timeout:60000});
    }
    stage = 'verify-public-acl';
    assert.deepEqual(publicSchemaState(DEST),sourcePublic,'restored public schema owner/ACL mismatch');
    console.log('LOCAL_PUBLIC_SCHEMA_ACL PASS');
    stage = 'verify-ledger';
    const restored=sql(DEST,'SELECT filename FROM public.schema_migrations ORDER BY filename;').split('\n');
    assert.deepEqual(restored,ledgerNames);
    stage = 'verify-catalog';
    const restoredCatalog=JSON.parse(sql(DEST,`SELECT json_agg(q ORDER BY q.relation) FROM (
      SELECT c.relname AS relation,c.relkind AS kind,c.relowner::regrole::text AS owner,
        COALESCE((SELECT array_agg(a.attname::text ORDER BY a.attname::text)
          FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND c.relkind<>'S'),ARRAY[]::text[]) AS columns
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','S','m','f')
        AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
    ) q;`));
    const expected=catalog.relations.map(r=>({relation:r.relation,kind:r.kind,owner:ROLE,columns:[...r.columns].sort(compareNames)}))
      .sort((a,b)=>compareNames(a.relation,b.relation));
    assert.deepEqual(restoredCatalog,expected);
    stage = 'verify-empty-tables';
    for (const r of catalog.relations.filter(r=>r.kind==='r' && r.relation!=='schema_migrations')) {
      assert.equal(sql(DEST,'SELECT count(*) FROM public.'+name(r.relation)+';'),'0');
    }
    console.log('LOCAL_RESTORE_SCHEMA_LEDGER PASS 62/62 relations; 71/71 ledger; 59/59 empty app tables');
    stage = 'verify-ledger-timestamps';
    assert.deepEqual(ledgerRows(DEST), before, 'restored ledger differs from pre-writer snapshot');
    assert.deepEqual(ledgerRows('postgres'), changed, 'writer result no longer visible in source');
    console.log('RC14_P13_LEDGER_TIMESTAMP_PARITY PASS 71/71 pre_writer_rows');
    stage = 'verify-relation-metadata';
    assert.deepEqual(relationMetadata(DEST), sourceMetadata, 'synthetic relation metadata differs');
    console.log('RC14_P13_RELATION_METADATA_PARITY PASS 62/62');
    stage = 'reset-synthetic-writer';
    updateFixtureEpoch(before[0].filename, initialEpoch);
    assert.deepEqual(ledgerRows('postgres'), before);
    stage = 'injected-second-stream-failure';
    const failureKey = randomBytes(32);
    try { await qualifyInjectedFailure(before, failureKey); } finally { failureKey.fill(0); }
    console.log(JSON.stringify({status:'SYNTHETIC_LOCAL_P13_PASS',network:'none',managedConnection:false,
      productionData:false,source:manifest.commit,restoredRelations:62,restoredLedger:71,
      concurrentWriter:true,serverObservedRollback:true,partialArchive:false,
      elapsedMs:Date.now()-start,scope:'synthetic schema and ledger snapshot/rollback, not application migrations, managed driver or actual user data'}));
  } finally { key.fill(0); }
}
main().catch((e)=>{
  console.error('LOCAL_QUALIFICATION_FAIL stage=' + stage + ' type=' + e.name + ' status=' + (e.status ?? 'n/a'));
  if (stage.startsWith('restore-') || stage === 'archive-list' || stage === 'create-restore-database' || stage === 'prepare-public-toc') {
    const lines = String(e.stderr ?? '').split(/\r?\n/).filter(x=>/^(pg_restore: error:|psql: error:|ERROR:)/.test(x));
    for (const line of lines.slice(0,3)) console.error(line.slice(0,300));
  }
  process.exitCode=1;
});
