'use strict';
// Byte inventory only. No database access, no migration authorization.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const manifest=require('./mig-a05-release-manifest.json');
const historicalPath=path.join(__dirname,'qa-gate-2-3c-manifest.json');
const fixturePath=path.join(__dirname,'fixtures','mig-a04',manifest.candidate.filename);
const directory=path.join(__dirname,'..','migrations');
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
// Git object IDs are provenance identifiers, not security digests. The SHA-256
// and byte length checks below are authoritative for integrity.
const gitBlob=bytes=>execFileSync('/usr/bin/git',['hash-object','--stdin'],{
  input:bytes,encoding:'utf8',timeout:5000,stdio:['pipe','pipe','pipe'],
  env:{PATH:'/usr/bin:/bin',LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}
}).trim();
const byFilename=(a,b)=>a.localeCompare(b,'en');

function verifyReleaseManifest({phase,historicalBytes,fixtureBytes,files,readMigration}) {
  assert.ok(phase==='held'||phase==='active','Explicit held or active phase required');
  assert.equal(sha256(historicalBytes),manifest.historicalManifestSha256,'Historical manifest bytes changed');
  const historic=JSON.parse(historicalBytes).migrations;
  assert.equal(historic.length,74);
  assert.equal(manifest.schemaVersion,2);
  assert.equal(manifest.historicalCount,74);
  assert.equal(manifest.candidateCount,75);
  assert.equal(manifest.migrations.length,75);
  assert.equal(manifest.migrationIntegrity.length,75);
  assert.deepEqual(manifest.migrationIntegrity.map(e=>e.filename),manifest.migrations.map(e=>e.filename));
  for(const entry of manifest.migrationIntegrity){
    assert.match(entry.sha256,/^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(entry.bytes)&&entry.bytes>0);
  }
  const integrity=new Map(manifest.migrationIntegrity.map(e=>[e.filename,e]));
  assert.equal(integrity.size,75);
  assert.deepEqual(manifest.migrations.slice(0,74),historic);
  const c=manifest.candidate;
  assert.deepEqual(manifest.migrations[74],{filename:c.filename,gitBlob:c.gitBlob});
  assert.equal(c.filename,'0081_account_deletion_capability.sql');
  assert.equal(c.gitBlob,'3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0');
  assert.equal(fixtureBytes.length,c.bytes);
  assert.equal(sha256(fixtureBytes),c.sha256);
  assert.deepEqual(integrity.get(c.filename),{filename:c.filename,sha256:c.sha256,bytes:c.bytes});
  assert.equal(gitBlob(fixtureBytes),c.gitBlob);
  const expected=phase==='held'?historic:manifest.migrations;
  assert.deepEqual([...files].sort(byFilename),expected.map(m=>m.filename).sort(byFilename),'Migration inventory differs from explicit phase');
  const prefixes=new Set();
  for(const entry of expected){
    assert.match(entry.filename,/^\d{4}_[a-z0-9_]+\.sql$/);
    const prefix=entry.filename.slice(0,4);
    assert.ok(!prefixes.has(prefix),'Duplicate migration prefix');
    prefixes.add(prefix);
    const bytes=readMigration(entry.filename);
    const pinned=integrity.get(entry.filename);
    assert.ok(pinned,'Missing SHA-256 inventory: '+entry.filename);
    assert.equal(bytes.length,pinned.bytes,'Migration byte length differs: '+entry.filename);
    assert.equal(sha256(bytes),pinned.sha256,'Migration SHA-256 differs: '+entry.filename);
    assert.equal(gitBlob(bytes),entry.gitBlob,'Migration Git object differs: '+entry.filename);
  }
  return {gate:'MIG-A05.4-manifest',phase,historicalCount:74,candidateCount:75,executableCount:expected.length,
    sha256VerifiedCount:expected.length,candidateGitBlob:c.gitBlob,candidateSha256:c.sha256,disposition:manifest.disposition};
}
function verifyCheckout(phase) {
  return verifyReleaseManifest({phase,historicalBytes:fs.readFileSync(historicalPath),fixtureBytes:fs.readFileSync(fixturePath),
    files:fs.readdirSync(directory).filter(f=>f.endsWith('.sql')),readMigration:name=>fs.readFileSync(path.join(directory,name))});
}
if(require.main===module){
  try{console.log(JSON.stringify(verifyCheckout(process.argv[2])));}
  catch(error){console.error('Release migration manifest rejected:',error.message);process.exitCode=1;}
}
module.exports={verifyReleaseManifest,verifyCheckout};
