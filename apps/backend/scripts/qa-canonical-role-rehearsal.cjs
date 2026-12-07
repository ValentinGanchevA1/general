'use strict';
/** B3 catalog rehearsal: caller-owned, already connected local fixture client only.
 * Never constructs a connection or reads a URL, password or remote environment.
 * Results are catalog evidence, not actual login, provider, or application acceptance.
 */
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {validate,effectiveRole,permits,diffRows}=require('./qa-canonical-role-contract.cjs');
const contract=require('./qa-canonical-role-contract.json');
const scopes=Object.keys(contract.roles).filter(r=>!contract.roles[r].trustedOwner);
const roleNames=Object.keys(contract.roles);
const sort=x=>[...x].sort();
async function guard(client){
 assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
 assert.equal(process.env.GITHUB_ACTIONS,'true');
 assert.equal(client.host,'127.0.0.1');
 assert.equal(Number(client.port),5432);
 const {rows}=await client.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS effective,inet_server_addr()::text AS ip,current_setting('server_version_num')::int/10000 AS major");
 assert.deepEqual(rows,[{db:'nexa_qa_bootstrap',login:'nexa_qa',effective:'nexa_qa',ip:'127.0.0.1/32',major:17}]);
}
async function inspect(client){
 await guard(client);
 validate(contract);
 const objects=(await client.query("SELECT c.oid,c.relname AS name,c.relkind,pg_get_userbyid(c.relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S') AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e') ORDER BY c.relname")).rows;
 const rels=objects.filter(x=>x.relkind!=='S'),seqs=objects.filter(x=>x.relkind==='S');
 assert.deepEqual(sort(rels.map(x=>x.name)),sort(contract.relationInventory));
 assert.deepEqual(seqs.map(x=>x.name),['analytics_events_id_seq']);
 assert.ok(objects.every(x=>x.owner==='nexus_staging_migrator'),'unexpected relation owner');
 const roles=(await client.query("SELECT rolname,rolcanlogin,rolsuper,rolcreaterole,rolcreatedb,rolreplication,rolbypassrls FROM pg_roles WHERE rolname=ANY($1::text[]) ORDER BY rolname",[roleNames])).rows;
 assert.equal(roles.length,roleNames.length);
 for(const row of roles){
  assert.equal(row.rolcanlogin,contract.roles[row.rolname].login,row.rolname+' LOGIN');
  assert.ok(!row.rolsuper&&!row.rolcreaterole&&!row.rolcreatedb&&!row.rolreplication&&!row.rolbypassrls,row.rolname+' elevated');
 }
 const memberships=(await client.query("SELECT r.rolname AS role,m.rolname AS member,a.admin_option,a.inherit_option,a.set_option FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid JOIN pg_roles m ON m.oid=a.member WHERE r.rolname=ANY($1::text[]) OR m.rolname=ANY($1::text[]) ORDER BY 1,2",[roleNames])).rows;
 assert.deepEqual(memberships,[{role:'nexus_staging_runtime',member:'nexus_staging_api_login',admin_option:false,inherit_option:true,set_option:false}]);
 const tableOps=['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'];
 const colOps=['SELECT','INSERT','UPDATE','REFERENCES'];
 const seqOps=['USAGE','SELECT','UPDATE'];
 const expected=[],actual=[];
 function record(key,allowed,observed,grantable){expected.push({key,allowed});actual.push({key,allowed:observed});if(grantable)assert.fail('unexpected grant option: '+key);}
 const tables=(await client.query("SELECT r.role,c.relname AS name,p.op,has_table_privilege(r.role,c.oid,p.op) AS allowed,has_table_privilege(r.role,c.oid,p.op||' WITH GRANT OPTION') AS grantable FROM pg_class c CROSS JOIN unnest($1::text[]) r(role) CROSS JOIN unnest($2::text[]) p(op) WHERE c.oid=ANY($3::oid[])",[scopes,tableOps,rels.map(x=>x.oid)])).rows;
 for(const row of tables)record([row.role,row.name,row.op].join(':'),permits(contract,row.role,row.name,row.op),row.allowed,row.grantable);
 assert.equal(tables.length,scopes.length*rels.length*tableOps.length);
 const columns=(await client.query("SELECT r.role,c.relname AS name,a.attname AS col,p.op,has_column_privilege(r.role,c.oid,a.attnum,p.op) AS allowed,has_column_privilege(r.role,c.oid,a.attnum,p.op||' WITH GRANT OPTION') AS grantable FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped CROSS JOIN unnest($1::text[]) r(role) CROSS JOIN unnest($2::text[]) p(op) WHERE c.oid=ANY($3::oid[])",[scopes,colOps,rels.map(x=>x.oid)])).rows;
 const count=(await client.query("SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid=ANY($1::oid[]) AND attnum>0 AND NOT attisdropped",[rels.map(x=>x.oid)])).rows[0].n;
 assert.equal(columns.length,scopes.length*count*colOps.length);
 for(const row of columns)record([row.role,row.name,row.col,row.op].join(':'),permits(contract,row.role,row.name,row.op,row.col),row.allowed,row.grantable);
 for(const role of scopes)for(const [rel,ops] of Object.entries(effectiveRole(contract,role).relations))for(const [op,cols] of Object.entries(ops))if(Array.isArray(cols))for(const col of cols)assert.ok(columns.some(x=>x.role===role&&x.name===rel&&x.col===col&&x.op===op),'unknown allowlisted column');
 const sequences=(await client.query("SELECT r.role,c.relname AS name,p.op,has_sequence_privilege(r.role,c.oid,p.op) AS allowed,has_sequence_privilege(r.role,c.oid,p.op||' WITH GRANT OPTION') AS grantable FROM pg_class c CROSS JOIN unnest($1::text[]) r(role) CROSS JOIN unnest($2::text[]) p(op) WHERE c.oid=ANY($3::oid[])",[scopes,seqOps,seqs.map(x=>x.oid)])).rows;
 assert.equal(sequences.length,scopes.length*seqs.length*seqOps.length);
 for(const row of sequences)record([row.role,row.name,row.op].join(':'),effectiveRole(contract,row.role).sequences[row.name]?.includes(row.op)===true,row.allowed,row.grantable);
 const routines=(await client.query("SELECT r.role,p.proname||'('||replace(oidvectortypes(p.proargtypes),', ', ',')||')' AS signature,pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.proconfig,has_function_privilege(r.role,p.oid,'EXECUTE') AS allowed,has_function_privilege(r.role,p.oid,'EXECUTE WITH GRANT OPTION') AS grantable FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN unnest($1::text[]) r(role) WHERE n.nspname='public' AND p.prokind IN ('f','p') AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')",[scopes])).rows;
 for(const row of routines){
  const deletion=row.signature==='delete_account_atomic(uuid,text,integer)';
  assert.equal(row.owner,deletion?'nexus_account_deletion_owner':'nexus_staging_migrator');
  if(deletion||effectiveRole(contract,'nexus_staging_cleanup_worker').routines.includes(row.signature)){
   assert.equal(row.prosecdef,true);
   const path=deletion?'search_path=pg_catalog,public,extensions,pg_temp':'search_path=pg_catalog,pg_temp';
   assert.ok(row.proconfig?.some(x=>x.replace(/ /g,'')===path),'unsafe routine path');
  }
  // An owner inherently holds grant option on its own routine; not a delegated ACL.
  record([row.role,row.signature,'EXECUTE'].join(':'),effectiveRole(contract,row.role).routines.includes(row.signature),row.allowed,row.grantable&&row.role!==row.owner);
 }
 for(const role of scopes)for(const signature of effectiveRole(contract,role).routines)assert.ok(routines.some(x=>x.role===role&&x.signature===signature),'missing routine');
 const schema=(await client.query("SELECT r.role,n.nspname,has_schema_privilege(r.role,n.oid,'CREATE') AS allowed FROM pg_namespace n CROSS JOIN unnest($1::text[]) r(role) WHERE n.nspname IN ('public','extensions')",[scopes])).rows;
 assert.equal(schema.length,scopes.length*2);
 for(const row of schema)record([row.role,row.nspname,'CREATE'].join(':'),false,row.allowed,false);
 const difference=diffRows(expected,actual);
 assert.deepEqual(difference,{missing:[],unexpected:[],missingEvidence:[]});
 return {catalogRows:actual.length,relationCount:rels.length,columnCount:count,missing:0,unexpected:0,scope:'public non-extension catalog only; default ACL, PUBLIC, provider roles, direct-login, trusted schema dependency checks still required'};
}
async function rollbackFixture(client){
 await guard(client);
 await client.query('BEGIN');
 try{
  await client.query("SET LOCAL nexus.disposable_acl_b3 = 'local-fixture-only'");
  await client.query(readFileSync(join(__dirname,'qa-canonical-role-fixture.sql'),'utf8'));
  return await inspect(client);
 } finally {await client.query('ROLLBACK');}
}
module.exports={inspect,rollbackFixture};
