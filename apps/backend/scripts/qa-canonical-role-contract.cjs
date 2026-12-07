'use strict';
// Pure B3 contract validation. No environment reads, network or credentials.
function fail(message){throw new Error(message);}

function check(condition,message){if(!condition)fail(message);}

function compareMigrationInventory(expected,actual){
 const key=x=>x.filename+":"+x.gitBlob;
 const a=expected.map(key),b=actual.map(key);
 check(new Set(a).size===a.length&&new Set(b).size===b.length,"duplicate migration");
 check(new Set(expected.map(x=>x.filename)).size===a.length&&new Set(actual.map(x=>x.filename)).size===b.length,"duplicate migration filename");
 check(a.length===74&&b.length===74,"migration count");
 check(a.every(x=>b.includes(x)),"migration blob mismatch");
 return a.length;
}

function effectiveRole(c,role){const r=c.roles[role];check(r,"unknown role");return r.inheritFrom?c.roles[r.inheritFrom]:r;}

function permits(c,role,object,operation,column){const p=effectiveRole(c,role).relations[object]?.[operation];return p===true||(column!==undefined&&Array.isArray(p)&&p.includes(column));}

function validate(c){
 const runtime=c.roles.nexus_staging_runtime, api=c.roles.nexus_staging_api_login, owner=c.roles.nexus_account_deletion_owner;
 check(Object.keys(c.roles).length===8,"role count");
 check(c.relationInventory.length===63&&new Set(c.relationInventory).size===63,"relation inventory");
 compareMigrationInventory(c.migrations,c.migrations);
 check(c.migrations.some(x=>x.filename==="0080_account_deletion_capability.sql"&&x.gitBlob==="3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0"),"C2 0080");
 check(!runtime.login&&api.login&&api.inheritFrom==="nexus_staging_runtime"&&Object.keys(api.relations).length===0&&Object.keys(api.sequences).length===0&&api.routines.length===0,"API binding");
 check(!owner.login&&!owner.inheritFrom&&Object.keys(owner.relations).length===7,"owner boundary");
 let cols=0,tables=0;
 for(const p of Object.values(owner.relations))for(const value of Object.values(p)){if(value===true)tables++;else cols+=value.length;}
 check(cols===23&&tables===2,"owner grant count");
 for(const [role,r] of Object.entries(c.roles)){
  check(/^[a-z][a-z0-9_]*$/.test(role),"unsafe role");
  if(role!=="nexus_staging_api_login")check(!r.inheritFrom,"unexpected membership");
  for(const [rel,ops] of Object.entries(r.relations)){
   check(c.relationInventory.includes(rel),"unknown relation");
   for(const [op,v] of Object.entries(ops)){
    check(["SELECT","INSERT","UPDATE","DELETE"].includes(op),"unexpected operation");
    check(v===true||(Array.isArray(v)&&v.length>0&&op!=="DELETE"&&new Set(v).size===v.length&&v.every(x=>/^[a-z][a-z0-9_]*$/.test(x))),"invalid column allowlist");
   }
  }
  for(const routine of r.routines)check(/^[a-z][a-z0-9_]*\((?:[a-z]+(?:,[a-z]+)*)?\)$/.test(routine),"unsafe routine signature");
 }
 const removals=c.overlayRevocations.flatMap(x=>x.columns.map(col=>[x.relation,x.privilege,col]));
 check(removals.length===29&&new Set(removals.map(x=>x.join(":"))).size===29,"overlay count");
 for(const [t,p,col] of removals)check(!permits(c,"nexus_staging_api_login",t,p,col),"revoked privilege retained");
 for(const x of c.maintenanceRevocations)check(!permits(c,"nexus_staging_api_login",x.relation,x.operation),"maintenance delete retained");
 check(!permits(c,"nexus_staging_api_login","users","DELETE")&&!permits(c,"nexus_staging_api_login","conversations","DELETE"),"direct runtime delete");
 check(Object.keys(runtime.sequences).length===1&&JSON.stringify(runtime.sequences.analytics_events_id_seq)==='["USAGE"]',"runtime sequence");
 for(const [role,r] of Object.entries(c.roles))if(role!=="nexus_staging_runtime")check(Object.keys(r.sequences).length===0,"unexpected sequence");
 for(const role of ["nexus_staging_deletion_worker","nexus_staging_cleanup_worker","nexus_staging_analytics_privacy"])check(Object.keys(c.roles[role].relations).length===0,"worker direct relation privileges");
 check(c.roles.nexus_staging_deletion_worker.routines.join()==="delete_account_atomic(uuid,text,integer)"&&c.roles.nexus_staging_deletion_worker.fixtureOnlyLegacyCapability===true,"legacy scope");
 check(c.roles.nexus_staging_cleanup_worker.routines.length===3&&c.roles.nexus_staging_analytics_privacy.routines.length===0,"capability scope");
 check(Object.keys(c.regressions).length===16,"regression ids");
 return {roles:8,relations:63,ownerColumns:cols,ownerTableDeletes:tables,overlayRevocations:29,migrationCount:74};
}

function diffRows(expected,actual){
 const normalize=rows=>{const out=new Map();for(const r of rows){check(typeof r.key==="string"&&typeof r.allowed==="boolean","invalid ACL row");check(!out.has(r.key),"duplicate ACL row");out.set(r.key,r.allowed);}return out;};
 const e=normalize(expected),a=normalize(actual),missing=[],unexpected=[],missingEvidence=[];
 for(const [k,v] of e){if(!a.has(k)){missingEvidence.push(k);continue;}if(v&&!a.get(k))missing.push(k);if(!v&&a.get(k))unexpected.push(k);}
 for(const k of a.keys())if(!e.has(k))missingEvidence.push("unexpected row:"+k);
 return {missing,unexpected,missingEvidence};
}

function runStaticCases(c,actualMigrations){
 const clone=()=>JSON.parse(JSON.stringify(c));
 const cases=[
 ["positive contract",()=>validate(c)],
 ["exact migration inventory",()=>compareMigrationInventory(c.migrations,actualMigrations)],
 ["changed blob refused",()=>{const x=JSON.parse(JSON.stringify(actualMigrations));x[0].gitBlob="0".repeat(40);compareMigrationInventory(c.migrations,x);},true],
 ["missing migration refused",()=>compareMigrationInventory(c.migrations,actualMigrations.slice(1)),true],
 ["duplicate filename refused",()=>{const x=JSON.parse(JSON.stringify(actualMigrations));x[1].filename=x[0].filename;compareMigrationInventory(c.migrations,x);},true],
 ["revoked review grant refused",()=>{const x=clone();x.roles.nexus_staging_runtime.relations.user_id_verifications.SELECT.push("selfie_url");validate(x);},true],
 ["worker direct data grant refused",()=>{const x=clone();x.roles.nexus_staging_deletion_worker.relations.users={SELECT:["id"]};validate(x);},true],
 ["unsafe owner login refused",()=>{const x=clone();x.roles.nexus_account_deletion_owner.login=true;validate(x);},true],
 ["unapproved membership refused",()=>{const x=clone();x.roles.nexus_staging_moderation.inheritFrom="nexus_staging_runtime";validate(x);},true],
 ["sequence escalation refused",()=>{const x=clone();x.roles.nexus_staging_runtime.sequences.analytics_events_id_seq.push("UPDATE");validate(x);},true],
 ["maintenance delete refused",()=>{const x=clone();x.roles.nexus_staging_runtime.relations.analytics_events.DELETE=true;validate(x);},true],
 ["ACL diff finds missing/unexpected",()=>{const x=diffRows([{key:"a",allowed:true},{key:"b",allowed:false},{key:"c",allowed:false}],[{key:"a",allowed:false},{key:"b",allowed:true}]);check(x.missing.join()==="a"&&x.unexpected.join()==="b"&&x.missingEvidence.join()==="c","diff");}],
 ["duplicate ACL rows refused",()=>diffRows([],[{key:"a",allowed:false},{key:"a",allowed:false}]),true],
 ["inherited API matches runtime",()=>check(permits(c,"nexus_staging_api_login","users","SELECT","id")&&!permits(c,"nexus_staging_api_login","users","DELETE"),"inheritance")],
 ["future analytics capabilities not executable",()=>check(c.roles.nexus_staging_analytics_privacy.pendingCapabilities.length===7&&c.roles.nexus_staging_analytics_privacy.routines.length===0,"premature capability grant")]
 ];
 return cases.map(([name,fn,shouldFail])=>{let rejected=false;try{fn();}catch(e){if(!shouldFail)throw e;rejected=true;}check(Boolean(shouldFail)===rejected,name);return name;});
}
module.exports={compareMigrationInventory,effectiveRole,permits,validate,diffRows,runStaticCases};
