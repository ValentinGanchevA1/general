'use strict';

// Pure review output and guarded disposable ACL round trip. No connection
// constructor, provider credentials or remote execution entry point.
const assert = require('node:assert/strict');
const overlay = require('./qa-c2-final-acl-overlay.json');
const manifest = require('./qa-gate-2-3c-manifest.json');
const { buildPolicy, snapshot, assertState } = require('./qa-inf-09b-acl.cjs');

const role = 'nexus_staging_runtime';
const sort = values => [...values].sort((a,b)=>a < b ? -1 : a > b ? 1 : 0);
const key = (name,op,col) => JSON.stringify([name,op,col]);

function quote(name) {
  assert.match(name,/^[a-z][a-z0-9_]*$/);
  return '"' + name + '"';
}

function buildFinalPolicy(candidate = overlay) {
  assert.equal(candidate.status,'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION');
  assert.equal(candidate.base,'INF-09B');
  assert.equal(candidate.runtimeRole,role);
  const base = buildPolicy();
  assert.equal(base.target.size,371);
  const target = new Set(base.target);
  const removed = new Set();
  const groups = new Set();
  const forward = [];
  const rollback = [];
  assert.equal(candidate.revocations.length,5);
  for (const {relation,privilege,columns} of candidate.revocations) {
    assert.ok(['user_id_verifications','content_abuse_reports','users'].includes(relation));
    assert.ok(['SELECT','UPDATE'].includes(privilege));
    assert.ok(columns.length);
    const group = key(relation,privilege,null);
    assert.ok(!groups.has(group),'Duplicate revocation group');
    groups.add(group);
    assert.equal(base.scope.get(relation)?.kind,'r');
    assert.ok(!base.target.has(group),'Table-wide privilege would mask column revocation');
    for (const column of columns) {
      const entry = key(relation,privilege,column);
      assert.ok(target.delete(entry),'Unknown or duplicate column grant: '+entry);
      removed.add(entry);
    }
    const permission = privilege+' ('+sort(columns).map(quote).join(', ')+') ON TABLE public.'+quote(relation);
    forward.push('REVOKE '+permission+' FROM '+quote(role)+' RESTRICT');
    rollback.unshift('GRANT '+permission+' TO '+quote(role));
  }
  assert.equal(removed.size,29);
  assert.equal(target.size,342);
  return {base,target,removed,forward,rollback};
}

async function verifyFinalC2Acl(owner) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  assert.equal(owner.connectionParameters.host,'127.0.0.1');
  assert.equal(Number(owner.connectionParameters.port),5432);
  const {rows:[identity]} = await owner.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS role,current_setting('server_version_num')::int/10000 AS major,inet_server_addr() IS NOT NULL AS tcp");
  assert.deepEqual(identity,{db:'nexa_qa_bootstrap',login:'nexus_staging_migrator',role:'nexus_staging_migrator',major:17,tcp:true});
  const {rows:ledger} = await owner.query('SELECT filename FROM public.schema_migrations ORDER BY filename');
  assert.deepEqual(ledger.map(r=>r.filename),sort(manifest.migrations.map(m=>m.filename)));
  const p = buildFinalPolicy();
  const other = state => state.grants.filter(g=>g.grantee!==role);
  await owner.query('BEGIN');
  try {
    await owner.query("SET LOCAL lock_timeout='5s'");
    await owner.query("SET LOCAL statement_timeout='30s'");
    const before = await snapshot(owner,p.base);
    assertState(before,p.base.target);
    async function apply(statements,expected) {
      for (const sql of statements) await owner.query(sql);
      const state = await snapshot(owner,p.base);
      assertState(state,expected);
      assert.deepEqual(other(state),other(before),'Non-runtime grants changed');
      return state;
    }
    const first = await apply(p.forward,p.target);
    const restored = await apply(p.rollback,p.base.target);
    assert.deepEqual(restored,before,'C2 rollback must restore normalized INF-09B state');
    const final = await apply(p.forward,p.target);
    assert.deepEqual(final,first,'C2 reapply must restore exact final state');
    const removedEffective = before.columns.filter((row,i)=>row.allowed && !final.columns[i].allowed);
    assert.equal(removedEffective.length,p.removed.size);
    assert.deepEqual(sort(removedEffective.map(row=>key(row.name,row.op,row.col))),sort(p.removed));
    await owner.query('COMMIT');
    return {gate:'INF-09C-final-runtime-overlay',baseDirectGrants:p.base.target.size,finalDirectGrants:p.target.size,revokedColumnGrants:p.removed.size,forwardStatements:p.forward.length,rollbackStatements:p.rollback.length,checksPerSnapshot:final.tables.length+final.columns.length+final.sequences.length,snapshotsVerified:4,normalizedAclRollbackEqual:true,normalizedAclReapplyEqual:true,nonRuntimeGrantsPreserved:true,disposition:overlay.status};
  } catch (error) {
    await owner.query('ROLLBACK').catch(()=>undefined);
    throw error;
  }
}

// Printing is safe offline: no database client or execution path.
if (require.main===module) {
  const p = buildFinalPolicy();
  process.stdout.write(JSON.stringify({
    disposition:'REVIEW_ONLY_NOT_REMOTE_AUTHORIZATION',
    requiredPreflight:'74 migrations, exact INF-09B target, separate privileged identities, recovery and independent approval',
    forward:p.forward,rollback:p.rollback,
    combinedForward:[...p.base.forward,...p.forward],
    combinedRollback:[...p.rollback,...p.base.rollback],
    finalDirectGrants:p.target.size,
  },null,2)+'\n');
}
module.exports={buildFinalPolicy,verifyFinalC2Acl};
