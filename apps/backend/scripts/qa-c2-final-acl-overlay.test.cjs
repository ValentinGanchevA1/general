'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const overlay = require('./qa-c2-final-acl-overlay.json');
const {buildFinalPolicy,verifyFinalC2Acl} = require('./qa-c2-final-acl-overlay.cjs');

const sort = values => [...values].sort((a,b)=>a < b ? -1 : a > b ? 1 : 0);
const key = (name,op,col) => JSON.stringify([name,op,col]);

test('final overlay keeps the exact public ID and report allowlists',()=>{
  const p = buildFinalPolicy();
  assert.equal(p.base.baseline.size,93);
  assert.equal(p.base.target.size,371);
  assert.equal(p.target.size,342);
  assert.equal(p.removed.size,29);
  const expected = {
    user_id_verifications: {
      SELECT:['id'],
      INSERT:['user_id','selfie_url','id_front_url','id_back_url','status','face_similarity','selfie_face_count','id_front_face_count','selfie_face_confidence','id_front_face_confidence','rekognition_status','rekognition_error','rekognition_at'],
    },
    content_abuse_reports: {
      SELECT:['reporter_id','target_type','target_id','reason','status'],
      INSERT:['reporter_id','target_type','target_id','reason'],
      UPDATE:['reason'],
    },
  };
  for (const [relation,ops] of Object.entries(expected)) {
    const wanted = Object.entries(ops).flatMap(([op,cols])=>cols.map(col=>key(relation,op,col)));
    assert.deepEqual(sort([...p.target].filter(entry=>JSON.parse(entry)[0]===relation)),sort(wanted));
  }
  assert.ok(p.target.has(key('users','SELECT','id_verified_at')));
  assert.ok(p.target.has(key('users','UPDATE','id_verification_status')));
  assert.ok(!p.target.has(key('users','UPDATE','id_verified_at')));
  assert.deepEqual(sort([...p.base.target].filter(entry=>!p.target.has(entry))),sort(p.removed));
});

test('five scoped forward statements have exact reverse rollback',()=>{
  const p = buildFinalPolicy();
  assert.equal(p.forward.length,5);
  assert.equal(p.rollback.length,5);
  const reverse = p.forward.map(sql=>sql.replace(/^REVOKE /,'GRANT ').replace(' FROM "nexus_staging_runtime" RESTRICT',' TO "nexus_staging_runtime"')).reverse();
  assert.deepEqual(p.rollback,reverse);
  assert.ok(p.forward.every(sql=>sql.endsWith(' FROM "nexus_staging_runtime" RESTRICT')));
  assert.ok(p.forward.every(sql=>!sql.includes('CASCADE')));
});

test('overlay refuses malformed or expanded revocations',()=>{
  for (const mutate of [
    v=>{v.status='APPROVED';},
    v=>{v.runtimeRole='postgres';},
    v=>{v.revocations[0].columns.push('user_id');},
    v=>{v.revocations[0].columns[0]='not_a_column';},
    v=>{v.revocations[0].privilege='DELETE';},
    v=>{v.revocations[0].relation='refresh_tokens';},
    v=>{v.revocations.pop();},
    v=>{v.revocations[0].columns.pop();},
  ]) {
    const v=structuredClone(overlay);
    mutate(v);
    assert.throws(()=>buildFinalPolicy(v));
  }
});

test('executor rejects non-loopback client before sending a query',async()=>{
  let called=false;
  await assert.rejects(verifyFinalC2Acl({
    connectionParameters:{host:'example.invalid',port:5432},
    query(){called=true;throw new Error('must not query');},
  }));
  assert.equal(called,false);
});
