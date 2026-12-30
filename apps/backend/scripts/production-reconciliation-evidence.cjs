'use strict';

// Snapshot evidence only. No DB client, environment access, SQL execution,
// migration runner import, remote connection or runtime allowlist.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const ROOT = path.resolve(__dirname, '../../..');
const EVIDENCE = 'docs/qa/NEXUS_G88_PRODUCTION_RECONCILIATION_EVIDENCE_2026-12-06.json';
const HISTORY = 'docs/qa/NEXUS_G88_15_SQL_SOURCE_CANDIDATES_2026-11-11.json';
const FIXTURE = 'apps/backend/scripts/fixtures/migration-history-owner-20261110.txt';
const MASTER = '866b15ea736e6472f620be82ec02c174ad745e8a';
const MISSING = '0079_user_ugc_terms_acceptances.sql';
const EXPECTED = { ledger:85, master:72, matching:71, ledgerOnly:14, missing:1 };
const BLOCKED = 'BLOCKED_RECONCILIATION_REVIEW_REQUIRED';
const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
const SHA = /^[a-f0-9]{40}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const TIMESTAMP = /^2026-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}\+00:00$/;
const protectedPaths = ["apps/backend/scripts/migrate.js","apps/backend/scripts/migration-history-guard.js","apps/backend/scripts/preview-db-guard.js","apps/backend/scripts/migration-reconciliation-report.cjs","apps/backend/scripts/fixtures/migration-history-owner-20261110.txt","docs/qa/NEXUS_G88_15_SQL_SOURCE_CANDIDATES_2026-11-11.json"];
function sort(values) {
  return [...values].sort((a,b) => {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  });
}
function names(values) {
  assert.ok(Array.isArray(values));
  assert.ok(values.every(x => typeof x === 'string' && NAME.test(x)));
  assert.equal(new Set(values).size, values.length, 'duplicate migration filename');
  return sort(values);
}
function exactKeys(value, expected) {
  assert.deepEqual(sort(Object.keys(value)), sort(expected));
}
function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
function readLocal(relative) {
  return fs.readFileSync(path.join(ROOT,relative));
}
function loadInputs() {
  const historicalBytes = readLocal(HISTORY);
  const fixture = readLocal(FIXTURE).toString('utf8').split(/\r?\n/).filter(row => row && !row.startsWith('#'));
  const checkout = fs.readdirSync(path.join(ROOT,'apps/backend/migrations')).filter(n=>n.endsWith('.sql'));
  const migrationBlobs = checkout.map(filename=>({filename,sha256:digest(readLocal('apps/backend/migrations/'+filename))}));
  const protectedFiles = protectedPaths.map(relative=>({path:relative,sha256:digest(readLocal(relative))}));
  return {historical:JSON.parse(historicalBytes),historicalSha256:digest(historicalBytes),fixture,migrationBlobs,protectedFiles};
}
function byFilename(entries) {
  names(entries.map(x=>x.filename));
  return new Map(entries.map(x=>[x.filename,x]));
}
function validateEvidence(e, inputs) {
  exactKeys(e,['schemaVersion','disposition','observedOn','source','counts','ledgerFilenames','masterMigrations','ledgerOnly','missing','restoredHistoricalSource','privacy','recovery','protectedFiles']);
  assert.equal(e.schemaVersion,1);
  assert.equal(e.disposition,BLOCKED);
  assert.equal(e.observedOn,'2026-12-06');
  exactKeys(e.source,['database','projectRef','readOnly','renderTargetBindingVerified','trackerHasSqlChecksums','ledgerNamesEvidence','deployedMaster','deployId','historicalSourceManifest','historicalSourceManifestBlob','historicalSourceManifestSha256']);
  assert.equal(e.source.database,'G88');
  assert.equal(e.source.projectRef,'hmtwlkplyjbskljntdkl');
  assert.equal(e.source.readOnly,true);
  assert.equal(e.source.renderTargetBindingVerified,false);
  assert.equal(e.source.trackerHasSqlChecksums,false);
  assert.equal(e.source.deployedMaster,MASTER);
  assert.equal(e.source.deployId,'dep-dcan2q5g1s2s73bml560');
  assert.equal(e.source.historicalSourceManifest,HISTORY);
  assert.equal(e.source.historicalSourceManifestBlob,'3aa9f15181fd8fb57ad7db4fa7c66aa4d63da870');
  assert.equal(e.source.historicalSourceManifestSha256,inputs.historicalSha256);
  assert.deepEqual(e.recovery,{backupVerified:false,restoreVerified:false,executionAuthorized:false});
  assert.deepEqual(e.privacy,{visibilityDefault:'public',missingDobNotPrivate:0,underageNotPrivate:0,ineligibleDating:0});
  assert.deepEqual(e.counts,EXPECTED);
  const ledger = names(e.ledgerFilenames);
  assert.deepEqual(ledger,names(inputs.fixture));
  const master = byFilename(e.masterMigrations);
  const local = byFilename(inputs.migrationBlobs);
  assert.deepEqual(sort(master.keys()),sort(local.keys()));
  for (const [filename,row] of master) {
    exactKeys(row,['filename','gitBlob','sha256']);
    assert.match(row.gitBlob,SHA);
    assert.match(row.sha256,SHA256);
    assert.equal(row.sha256,local.get(filename).sha256,'migration bytes drift: '+filename);
  }
  for (const row of e.protectedFiles) {
    exactKeys(row,['path','gitBlob','sha256']);
    assert.match(row.gitBlob,SHA);
    assert.match(row.sha256,SHA256);
  }
  assert.deepEqual(e.protectedFiles.map(({path,sha256})=>({path,sha256})),inputs.protectedFiles,'protected source changed');
  const ledgerSet = new Set(ledger);
  const extras = ledger.filter(n=>!master.has(n));
  const absent = sort(master.keys()).filter(n=>!ledgerSet.has(n));
  const counts = {ledger:ledger.length,master:master.size,matching:ledger.length-extras.length,ledgerOnly:extras.length,missing:absent.length};
  assert.deepEqual(counts,EXPECTED);
  assert.deepEqual(absent,[MISSING]);
  const history=byFilename(inputs.historical.entries);
  const records=byFilename(e.ledgerOnly);
  assert.deepEqual(sort(records.keys()),extras);
  for (const [filename,row] of records) {
    const candidate=history.get(filename);
    assert.ok(candidate);
    exactKeys(row,[...Object.keys(candidate),'appliedAt','sourceVerification','executedBytesVerified','postcondition']);
    for (const key of Object.keys(candidate)) assert.deepEqual(row[key],candidate[key]);
    assert.match(row.sourceCommit,SHA);
    assert.match(row.sourceGitBlob,SHA);
    assert.match(row.appliedAt,TIMESTAMP);
    assert.ok(Number.isFinite(Date.parse(row.appliedAt)));
    assert.equal(row.sourceVerification,'exact-github-candidate-blob-retrieved');
    assert.equal(row.executedBytesVerified,false);
    exactKeys(row.postcondition,['status','observation']);
    assert.equal(row.postcondition.status,'partial');
    assert.ok(typeof row.postcondition.observation==='string' && row.postcondition.observation.length>0);
  }
  const paired = [
    ['0072_extend_content_report_targets.sql','0073_extend_content_report_targets.sql'],
    ['0073_event_question_moderation.sql','0074_event_question_moderation.sql'],
  ];
  for (const [a,b] of paired) assert.equal(records.get(a).sourceGitBlob,records.get(b).sourceGitBlob);
  assert.equal(records.get('0054_posthog_deletion_queue.sql').sourceGitBlob,master.get('0062_posthog_deletion_queue.sql').gitBlob);
  assert.notEqual(records.get('0051_event_reviews.sql').sourceGitBlob,master.get('0052_event_reviews.sql').gitBlob);
  assert.deepEqual(e.restoredHistoricalSource,{filename:'0076_child_safety_report_reason.sql',gitBlob:master.get('0076_child_safety_report_reason.sql').gitBlob,ledgerRecorded:true,executedBytesVerified:false});
  assert.equal(e.restoredHistoricalSource.gitBlob,history.get(e.restoredHistoricalSource.filename).sourceGitBlob);
  assert.ok(ledgerSet.has(e.restoredHistoricalSource.filename));
  assert.deepEqual(e.missing,[{filename:MISSING,gitBlob:master.get(MISSING).gitBlob,relation:'public.user_ugc_terms_acceptances',ledgerRecorded:false,relationPresent:false,legacyRelation:'public.user_terms_acceptances',legacyRelationPresent:true,legacyHasContentHash:false,consentBackfillAuthorized:false}]);
  return {snapshotConsistent:true,counts,missing:absent,ledgerOnly:extras,disposition:BLOCKED,auditReadsDatabase:false};
}
if (require.main===module) {
  try {
    assert.equal(process.argv.length,2,'no CLI overrides');
    const evidence=JSON.parse(readLocal(EVIDENCE));
    const report=validateEvidence(evidence,loadInputs());
    process.stdout.write(JSON.stringify(report,null,2)+'\n');
    process.exitCode=2;
  } catch {
    process.stderr.write('Invalid or changed reconciliation evidence; release blocked.\n');
    process.exitCode=1;
  }
}
module.exports={loadInputs,validateEvidence,EVIDENCE};
