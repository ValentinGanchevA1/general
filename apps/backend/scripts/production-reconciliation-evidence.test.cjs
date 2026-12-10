'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {test}=require('node:test');
const {loadInputs,validateEvidence,EVIDENCE}=require('./production-reconciliation-evidence.cjs');
const {assertMigrationHistoryCompatible}=require('./migration-history-guard');
const fixture=()=>JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../..',EVIDENCE),'utf8'));
const check=(mutate)=>{
  const e=fixture(),i=loadInputs();
  mutate(e,i);
  assert.throws(()=>validateEvidence(e,i));
};
test('exact 85/72/71/14/1 snapshot stays blocked',()=>{
  const report=validateEvidence(fixture(),loadInputs());
  assert.deepEqual(report.counts,{ledger:85,master:72,matching:71,ledgerOnly:14,missing:1});
  assert.equal(report.snapshotConsistent,true);
  assert.equal(report.disposition,'BLOCKED_RECONCILIATION_REVIEW_REQUIRED');
  assert.equal(report.auditReadsDatabase,false);
});
test('unknown, missing, duplicate and traversal ledger filenames fail closed',()=>{
  for (const mutate of [
    e=>e.ledgerFilenames.push('0099_unknown.sql'),
    e=>e.ledgerFilenames.pop(),
    e=>e.ledgerFilenames.push(e.ledgerFilenames[0]),
    e=>{e.ledgerFilenames[0]='../../secret.sql';},
    e=>{e.ledgerFilenames[0]='0099_same_count.sql';},
  ]) check(mutate);
});
test('checkout drift and changed SQL bytes or protected guard fail',()=>{
  check((e,i)=>i.migrationBlobs.pop());
  check((e,i)=>i.migrationBlobs.push({filename:'0099_new.sql',sha256:'0'.repeat(64)}));
  check((e,i)=>{i.migrationBlobs[0].sha256='0'.repeat(64);});
  check((e,i)=>{i.protectedFiles[0].sha256='0'.repeat(64);});
  check((e,i)=>{i.historicalSha256='0'.repeat(64);});
  check(e=>{e.masterMigrations[0].sha256='0'.repeat(64);});
  check(e=>{e.protectedFiles[0].sha256='0'.repeat(64);});
});
test('historical claims cannot become aliases or execution proofs',()=>{
  check(e=>{e.ledgerOnly[0].sourceGitBlob='0'.repeat(40);});
  check(e=>{e.ledgerOnly[0].sourceCommit='0'.repeat(40);});
  check(e=>{e.ledgerOnly[0].executedBytesVerified=true;});
  check(e=>{e.ledgerOnly[0].allowMigration=true;});
  check(e=>{e.ledgerOnly[0].postcondition.status='verified-equivalent';});
  check(e=>{e.ledgerOnly[0].appliedAt='invalid';});
  check(e=>{e.ledgerOnly.pop();});
  check(e=>{e.ledgerOnly[1]=e.ledgerOnly[0];});
});
test('0079 cannot be stamped or backfilled with invented consent',()=>{
  check(e=>{e.missing[0].ledgerRecorded=true;});
  check(e=>{e.missing[0].relationPresent=true;});
  check(e=>{e.missing[0].consentBackfillAuthorized=true;});
  check(e=>{e.missing=[];});
  check(e=>{e.restoredHistoricalSource.executedBytesVerified=true;});
});
test('no target, backup, restore or authorization escalation',()=>{
  check(e=>{e.source.renderTargetBindingVerified=true;});
  check(e=>{e.source.trackerHasSqlChecksums=true;});
  check(e=>{e.recovery.executionAuthorized=true;});
  check(e=>{e.recovery.backupVerified=true;});
  check(e=>{e.disposition='APPROVED';});
});
test('real migration guard rejects fixture after exactly two SELECTs',async()=>{
  const e=fixture(),queries=[];
  const client={async query(sql){
    queries.push(sql);
    if(sql.includes("to_regclass('public.schema_migrations')"))return {rows:[{tracker_table:'schema_migrations'}]};
    if(sql.startsWith('SELECT filename FROM public.schema_migrations'))return {rows:e.ledgerFilenames.map(filename=>({filename}))};
    throw Error('unexpected query');
  }};
  await assert.rejects(assertMigrationHistoryCompatible(client,e.masterMigrations.map(x=>x.filename),[
    '0030_profile_origin.sql','0047_personal_activity_notifications.sql','0048_personal_activity_notifications.sql',
  ]),error=>error.code==='MIGRATION_HISTORY_DRIFT'&&/14 applied/.test(error.message));
  assert.equal(queries.length,2);
  assert.ok(queries.every(sql=>sql.startsWith('SELECT ')));
});
test('offline CLI always nonzero; rejects override arguments',()=>{
  const file=path.join(__dirname,'production-reconciliation-evidence.cjs');
  const result=spawnSync(process.execPath,[file],{encoding:'utf8',env:{},timeout:5000});
  assert.equal(result.status,2);
  assert.equal(JSON.parse(result.stdout).disposition,'BLOCKED_RECONCILIATION_REVIEW_REQUIRED');
  const invalid=spawnSync(process.execPath,[file,'--approve'],{encoding:'utf8',env:{},timeout:5000});
  assert.equal(invalid.status,1);
  assert.equal(invalid.stdout,'');
});
