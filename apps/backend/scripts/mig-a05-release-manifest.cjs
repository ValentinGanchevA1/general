'use strict';
// Byte inventory only. No database access, no migration authorization.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const manifest=require('./mig-a05-release-manifest.json');
const historicalPath=path.join(__dirname,'qa-gate-2-3c-manifest.json');
const fixturePath=path.join(__dirname,'fixtures','mig-a04',manifest.candidate.filename);
const directory=path.join(__dirname,'..','migrations');
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const gitBlob=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');

function verifyReleaseManifest({phase,historicalBytes,fixtureBytes,files,readMigration}) {
  assert.ok(phase==='held'||phase==='active','Explicit held or active phase required');
  assert.equal(sha256(historicalBytes),manifest.historicalManifestSha256,'Historical manifest bytes changed');
  const historic=JSON.parse(historicalBytes).migrations;
  assert.equal(historic.length,74);
  assert.equal(manifest.historicalCount,74);
  assert.equal(manifest.candidateCount,75);
  assert.equal(manifest.migrations.length,75);
  assert.deepEqual(manifest.migrations.slice(0,74),historic);
  const c=manifest.candidate;
  assert.deepEqual(manifest.migrations[74],{filename:c.filename,gitBlob:c.gitBlob});
  assert.equal(c.filename,'0081_account_deletion_capability.sql');
  assert.equal(c.gitBlob,'3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0');
  assert.equal(fixtureBytes.length,c.bytes);
  assert.equal(gitBlob(fixtureBytes),c.gitBlob);
  assert.equal(sha256(fixtureBytes),c.sha256);
  const expected=phase==='held'?historic:manifest.migrations;
  assert.deepEqual([...files].sort(),expected.map(m=>m.filename).sort(),'Migration inventory differs from explicit phase');
  const prefixes=new Set();
  for(const entry of expected){
    assert.match(entry.filename,/^\d{4}_[a-z0-9_]+\.sql$/);
    const prefix=entry.filename.slice(0,4);
    assert.ok(!prefixes.has(prefix),'Duplicate migration prefix');
    prefixes.add(prefix);
    const bytes=readMigration(entry.filename);
    assert.equal(gitBlob(bytes),entry.gitBlob,'Migration blob differs: '+entry.filename);
    if(entry.filename===c.filename) assert.equal(sha256(bytes),c.sha256);
  }
  return {gate:'MIG-A05.4-manifest',phase,historicalCount:74,candidateCount:75,executableCount:expected.length,
    candidateGitBlob:c.gitBlob,candidateSha256:c.sha256,disposition:manifest.disposition};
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
