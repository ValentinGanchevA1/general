'use strict';

// Review-only ACL delta and disposable replay. No connection constructor,
// managed endpoint, role provisioning or remote execution entry point.
const assert = require('node:assert/strict');
const manifest = require('./qa-gate-2-3c-manifest.json');
const audit = require('./inf-09b-managed-baseline.json');
const runtimeRole = 'nexus_staging_runtime';
const ownerRole = 'nexus_staging_migrator';
const apiRoles = ['anon','authenticated','service_role','nexus_staging_api_login'];
const tableOps = ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'];
const columnOps = ['SELECT','INSERT','UPDATE','REFERENCES'];
const sequenceOps = ['USAGE','SELECT','UPDATE'];
const sequence = 'analytics_events_id_seq';
const newRelations = {
  account_cleanup_outbox: ['user_id','status','attempts','next_attempt_at','lease_token','lease_until','completed_at'],
  user_ugc_terms_acceptances: ['user_id','terms_version','terms_sha256','accepted_at'],
};
// Preserve deterministic UTF-16 code-unit ordering of catalog names and ACL keys.
const sort = a => [...a].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
function quote(name) {
  assert.match(name, /^[a-z][a-z0-9_]*$/);
  return '"' + name + '"';
}
const relation = name => 'public.' + quote(name);
const key = (name,op,col=null) => JSON.stringify([name,op,col]);
const unkey = value => JSON.parse(value);

function buildPolicy() {
  assert.equal(manifest.status,'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION');
  assert.equal(audit.status,'AUDITED_CATALOG_METADATA_ONLY_NOT_REMOTE_AUTHORIZATION');
  assert.equal(manifest.migrations.length,74);
  assert.equal(manifest.relations.length,63);
  assert.equal(audit.sourceMigrationCount,71);
  assert.equal(audit.relations.length,62);
  assert.deepEqual(sort(audit.missingRelations),sort(Object.keys(newRelations)));
  const old = new Map(audit.relations.map(r=>[r.relation,r]));
  assert.equal(old.size,62);
  const scope = new Map();
  const baseline = new Set();
  const target = new Set();
  for(const entry of manifest.relations) {
    const name=entry.relation;
    const record=old.get(name);
    assert.ok(record || Object.hasOwn(newRelations,name));
    const cols=sort(record ? record.columns : newRelations[name]);
    assert.equal(new Set(cols).size,cols.length);
    assert.deepEqual(sort(record?.tableGrants||[]),sort(entry.baseline));
    scope.set(name,{kind:record?.kind||'r',columns:cols});
    for(const op of record?.tableGrants||[]) {
      assert.ok(tableOps.includes(op));
      baseline.add(key(name,op));
    }
    const ops=[...entry.baseline,...entry.additions];
    for(const op of ops) {
      assert.ok(['SELECT','INSERT','UPDATE','DELETE'].includes(op));
      const overrides=manifest.columnOverrides[name]?.[op];
      if(overrides) {
        assert.ok(columnOps.includes(op));
        assert.ok(overrides.length);
        for(const col of overrides) {
          assert.ok(cols.includes(col),name+'.'+col);
          target.add(key(name,op,col));
        }
      } else target.add(key(name,op));
    }
  }
  assert.deepEqual(old.get(sequence),{relation:sequence,kind:'S',columns:[],tableGrants:[]});
  scope.set(sequence,{kind:'S',columns:[]});
  assert.equal(scope.size,64);
  target.add(key(sequence,'USAGE'));
  const remove=sort([...baseline].filter(k=>!target.has(k)));
  const add=sort([...target].filter(k=>!baseline.has(k)));
  assert.equal(remove.length,9);
  assert.equal(remove.every(k=>unkey(k)[2]===null),true);
  function statements(values,action) {
    const groups=new Map();
    for(const value of values) {
      const [name,op,col]=unkey(value);
      const group=JSON.stringify([name,op,col!==null]);
      if(!groups.has(group))groups.set(group,[]);
      if(col!==null)groups.get(group).push(col);
    }
    return [...groups].map(([group,cols])=>{
      const [name,op,columnScoped]=JSON.parse(group);
      const kind=scope.get(name).kind;
      assert.ok((kind==='S'?sequenceOps:tableOps).includes(op));
      const permission=op+(columnScoped?' ('+sort(cols).map(quote).join(', ')+')':'');
      return action+' '+permission+' ON '+(kind==='S'?'SEQUENCE ':'TABLE ')+relation(name)
        +(action==='GRANT'?' TO ':' FROM ')+quote(runtimeRole)+(action==='REVOKE'?' RESTRICT':'');
    });
  }
  const forward=[...statements(remove,'REVOKE'),...statements(add,'GRANT')];
  const rollback=[...statements(add,'REVOKE'),...statements(remove,'GRANT')];
  return {scope,baseline,target,remove,add,forward,rollback};
}

// Catalog-only preflight on an already authenticated, disposable owner.
// Validate the whole object set, column names, ownership and direct grantors.
async function snapshot(owner, policy) {
  const {rows:objects}=await owner.query(
    "SELECT c.relname AS name,c.relkind AS kind,c.relowner::regrole::text AS owner,"+
    "COALESCE((SELECT array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND c.relkind<>'S'),ARRAY[]::text[]) AS columns "+
    "FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','S','m','f') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e') ORDER BY c.relname");
  assert.deepEqual(objects.map(o=>o.name),sort(policy.scope.keys()));
  for(const obj of objects) {
    const expected=policy.scope.get(obj.name);
    assert.equal(obj.kind,expected.kind,obj.name);
    assert.equal(obj.owner,ownerRole,obj.name);
    assert.deepEqual(sort(obj.columns),expected.columns,obj.name);
  }
  const names=objects.map(o=>o.name);
  const {rows:grants}=await owner.query(
    "WITH objects AS (SELECT c.* FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])), "+
    "acl AS (SELECT c.relname AS name,NULL::text AS col,x.grantor,x.grantee,x.privilege_type,x.is_grantable FROM objects c CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl,acldefault(CASE WHEN c.relkind='S' THEN 's'::\"char\" ELSE 'r'::\"char\" END,c.relowner))) x "+
    "UNION ALL SELECT c.relname,a.attname::text,x.grantor,x.grantee,x.privilege_type,x.is_grantable FROM objects c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped AND c.relkind<>'S' CROSS JOIN LATERAL aclexplode(a.attacl) x) "+
    "SELECT name,col,grantor::regrole::text AS grantor,CASE WHEN grantee=0 THEN 'PUBLIC' ELSE grantee::regrole::text END AS grantee,privilege_type AS op,is_grantable AS grantable FROM acl ORDER BY name,col NULLS FIRST,grantor,grantee,op,grantable",[names]);
  const {rows:tables}=await owner.query(
    "SELECT c.relname AS name,p.op,has_table_privilege($1,c.oid,p.op) AS allowed FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN unnest($2::text[]) p(op) WHERE n.nspname='public' AND c.relkind<>'S' AND c.relname=ANY($3::text[]) ORDER BY 1,2",
    [runtimeRole,tableOps,names]);
  const {rows:columns}=await owner.query(
    "SELECT c.relname AS name,a.attname AS col,p.op,has_column_privilege($1,c.oid,a.attnum,p.op) AS allowed FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped CROSS JOIN unnest($2::text[]) p(op) WHERE n.nspname='public' AND c.relkind<>'S' AND c.relname=ANY($3::text[]) ORDER BY 1,2,3",
    [runtimeRole,columnOps,names]);
  const {rows:sequences}=await owner.query("SELECT $2::text AS name,p.op,has_sequence_privilege($1,'public.analytics_events_id_seq',p.op) AS allowed FROM unnest($3::text[]) p(op) ORDER BY 2",[runtimeRole,sequence,sequenceOps]);
  const {rows:[isolation]}=await owner.query(
    "SELECT (SELECT count(*)::int FROM pg_roles WHERE rolname=ANY($1::text[])) AS actors,"+
    "NOT EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=ANY($1::text[])) AS no_parent_memberships,"+
    "NOT has_schema_privilege($2,'public','CREATE') AS no_create,"+
    "NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r WHERE n.nspname='public' AND c.relname=ANY($3::text[]) AND r.rolname=ANY($4::text[]) AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') ELSE has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') END) AS api_denied",
    [[runtimeRole,...apiRoles],runtimeRole,names,apiRoles]);
  assert.deepEqual(isolation,{actors:5,no_parent_memberships:true,no_create:true,api_denied:true});
  assert.equal(tables.length,63*8);
  assert.equal(columns.length,505*4);
  assert.equal(sequences.length,3);
  return {objects,grants,tables,columns,sequences};
}

function assertState(state,expected) {
  const direct=state.grants.filter(g=>g.grantee===runtimeRole);
  assert.ok(direct.every(g=>g.grantor===ownerRole && !g.grantable));
  assert.deepEqual(sort(direct.map(g=>key(g.name,g.op,g.col))),sort(expected));
  for(const row of [...state.tables,...state.sequences]) {
    assert.equal(row.allowed,expected.has(key(row.name,row.op)),row.name+':'+row.op);
  }
  for(const row of state.columns) {
    assert.equal(row.allowed,expected.has(key(row.name,row.op))||expected.has(key(row.name,row.op,row.col)),row.name+'.'+row.col+':'+row.op);
  }
}

async function verifyInf09b(owner,runtime) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  for(const [client,role] of [[owner,ownerRole],[runtime,runtimeRole]]) {
    const {rows:[identity]}=await client.query("SELECT current_database() AS db,current_user::text AS role,session_user::text AS login,current_setting('server_version_num')::int/10000 AS major,inet_server_addr() IS NOT NULL AS tcp");
    assert.deepEqual(identity,{db:'nexa_qa_bootstrap',role,login:role,major:17,tcp:true});
  }
  const {rows:tracker}=await owner.query('SELECT filename FROM public.schema_migrations ORDER BY filename');
  assert.deepEqual(tracker.map(r=>r.filename),sort(manifest.migrations.map(m=>m.filename)));
  const policy=buildPolicy();
  const target=await snapshot(owner,policy);
  assertState(target,policy.target);
  const otherGrants=state=>state.grants.filter(g=>g.grantee!==runtimeRole);
  async function change(before,statements,expectedBefore,expectedAfter) {
    await owner.query('BEGIN');
    try {
      await owner.query("SET LOCAL lock_timeout='5s'");
      await owner.query("SET LOCAL statement_timeout='30s'");
      const pre=await snapshot(owner,policy);
      assertState(pre,expectedBefore);
      assert.deepEqual(pre,before,'Unexpected ACL drift before change');
      for(const sql of statements)await owner.query(sql);
      const after=await snapshot(owner,policy);
      assertState(after,expectedAfter);
      assert.deepEqual(otherGrants(after),otherGrants(before),'Non-runtime grants changed');
      await owner.query('COMMIT');
      return after;
    } catch(error) {
      await owner.query('ROLLBACK').catch(()=>undefined);
      throw error;
    }
  }
  // Gate 2.3C already installed the target. Recreate the audited pre-change
  // baseline after 74 migrations, without modifying objects or provider roles.
  const a=await change(target,policy.rollback,policy.target,policy.baseline);
  const b=await change(a,policy.forward,policy.baseline,policy.target);
  assert.deepEqual(b,target);
  const c=await change(b,policy.rollback,policy.target,policy.baseline);
  assert.deepEqual(c,a);
  const d=await change(c,policy.forward,policy.baseline,policy.target);
  assert.deepEqual(d,b);
  const beforeColumns=a.columns.filter(x=>x.allowed).length;
  const afterColumns=b.columns.filter(x=>x.allowed).length;
  const missingColumns=b.columns.filter((x,i)=>x.allowed&&!a.columns[i].allowed).length;
  const excessColumns=a.columns.filter((x,i)=>x.allowed&&!b.columns[i].allowed).length;
  assert.equal(missingColumns,477); // 470 audited + 7 from Terms after migration
  assert.equal(excessColumns,80);
  const missingTables=b.tables.filter((x,i)=>x.allowed&&!a.tables[i].allowed).length;
  const excessTables=a.tables.filter((x,i)=>x.allowed&&!b.tables[i].allowed).length;
  assert.equal(missingTables,62);
  assert.equal(excessTables,9);
  process.stdout.write(JSON.stringify({
    gate:'INF-09B',migrationCount:74,scopeRelations:63,scopeSequences:1,
    auditedBaselineMigrationCount:71,baselineDirectGrants:policy.baseline.size,
    targetDirectGrants:policy.target.size,forwardStatements:policy.forward.length,
    rollbackStatements:policy.rollback.length,missingTablePrivilegesRestored:missingTables,
    excessTablePrivilegesRemoved:excessTables,missingColumnPrivilegesRestored:missingColumns,
    excessColumnPrivilegesRemoved:excessColumns,sequenceUsageRestored:true,
    effectiveColumnGrants:[beforeColumns,afterColumns,beforeColumns,afterColumns],
    checksPerSnapshot:63*8+505*4+3,normalizedAclRollbackEqual:true,
    normalizedAclReapplyEqual:true,nonRuntimeGrantsPreserved:true,apiRolesDenied:apiRoles,
    disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'
  },null,2)+'\n');
}

// Print the exact candidate statements, never execute them as a CLI.
if(require.main===module) {
  const p=buildPolicy();
  process.stdout.write(JSON.stringify({
    disposition:'REVIEW_ONLY_NOT_REMOTE_AUTHORIZATION',
    requiredPreflight:'74 migrations, exact audited baseline after upgrade, independent owner and security review',
    forward:p.forward,rollback:p.rollback,held:manifest.held,
  },null,2)+'\n');
}
module.exports={buildPolicy,snapshot,assertState,verifyInf09b};
