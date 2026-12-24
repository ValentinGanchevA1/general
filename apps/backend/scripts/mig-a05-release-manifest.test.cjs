'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const {verifyReleaseManifest}=require('./mig-a05-release-manifest.cjs');
const manifest=require('./mig-a05-release-manifest.json');
const dir=path.join(__dirname,'..','migrations');
const name=manifest.candidate.filename;
const fixtureBytes=fs.readFileSync(path.join(__dirname,'fixtures','mig-a04',name));
const historicalBytes=fs.readFileSync(path.join(__dirname,'qa-gate-2-3c-manifest.json'));
const historical=manifest.migrations.slice(0,74).map(m=>m.filename);
const files=fs.readdirSync(dir).filter(f=>f.endsWith('.sql'));
function verify(phase,overrides={}){
  return verifyReleaseManifest({phase,historicalBytes,fixtureBytes,files:phase==='held'?historical:[...historical,name],
    readMigration:n=>n===name?fixtureBytes:fs.readFileSync(path.join(dir,n)),...overrides});
}
test('candidate is held in the checked-in 74-file tree, exact bytes preserved',()=>{
  const result=verify('held',{files});
  assert.equal(result.executableCount,74);
  assert.equal(result.sha256VerifiedCount,74);
});
test('explicit 75-file in-memory forward inventory matches original source',()=>{
  const result=verify('active');
  assert.equal(result.executableCount,75);
  assert.equal(result.sha256VerifiedCount,75);
});
test('fails closed on missing/extra migration, wrong phase, modified history or candidate',()=>{
  assert.throws(()=>verify('active',{files:historical}));
  assert.throws(()=>verify('held',{files:[...historical,name]}));
  assert.throws(()=>verify('held',{files:[...historical,'0099_unknown.sql']}));
  assert.throws(()=>verify('held',{historicalBytes:Buffer.concat([historicalBytes,Buffer.from(' ')])}));
  assert.throws(()=>verify('held',{fixtureBytes:Buffer.concat([fixtureBytes,Buffer.from(' ')])}));
  assert.throws(()=>verify('active',{readMigration:n=>n===name?Buffer.from('SELECT 1;'):fs.readFileSync(path.join(dir,n))}));
  assert.throws(()=>verify('held',{readMigration:n=>n===historical[0]?Buffer.from('SELECT 1;'):fs.readFileSync(path.join(dir,n))}));
  assert.throws(()=>verify('auto'));
});

test('SHA-256 rejects same-length drift on every historical migration and the active fixture',()=>{
  const read=n=>n===name?fixtureBytes:fs.readFileSync(path.join(dir,n));
  for(const filename of [...historical,name]){
    const mutated=Buffer.from(read(filename));
    mutated[0]^=1;
    assert.throws(()=>verify(filename===name?'active':'held',{readMigration:n=>n===filename?mutated:read(n)}),/Migration SHA-256 differs/);
  }
});

test('Git provenance verification does not inherit caller PATH or Git directory overrides',()=>{
  const previousPath=process.env.PATH;
  const previousGitDir=process.env.GIT_DIR;
  try{
    process.env.PATH='/nonexistent-nexus-test-path';
    process.env.GIT_DIR='/nonexistent-nexus-test-git-dir';
    assert.equal(verify('active').sha256VerifiedCount,75);
  }finally{
    if(previousPath===undefined)delete process.env.PATH;else process.env.PATH=previousPath;
    if(previousGitDir===undefined)delete process.env.GIT_DIR;else process.env.GIT_DIR=previousGitDir;
  }
});
