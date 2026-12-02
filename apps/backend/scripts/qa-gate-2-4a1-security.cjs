'use strict';
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {Client}=require('pg');
const plan=require('./qa-gate-2-4a1-manifest.json');
const {verifyGate24a2}=require('./qa-gate-2-4a2-security.cjs');
const runtime='nexus_staging_runtime';
const worker='nexus_staging_deletion_worker';
const roleName=s=>'nexus_staging_'+s;
const password=()=>randomBytes(32).toString('hex');
const url=(role,pw)=>'postgresql://'+role+':'+pw+'@127.0.0.1:5432/nexa_qa_bootstrap';
const client=(role,pw)=>new Client({host:'127.0.0.1',port:5432,database:'nexa_qa_bootstrap',user:role,password:pw,connectionTimeoutMillis:5000,query_timeout:10000});
const ident=s=>{assert.match(s,/^[a-z_][a-z0-9_]*$/);return '"'+s+'"';};
const deny=(c,q)=>assert.rejects(c.query(q),{code:'42501'});
async function prepareGate24a1(admin,owner,runtimePassword,deletionPassword){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  for(const [c,role] of [[admin,'nexa_qa'],[owner,'nexus_staging_migrator']]){
    const {rows:[r]}=await c.query("SELECT current_database() AS db,session_user::text AS role,current_user::text AS effective,inet_server_addr()::text AS addr");
    assert.equal(r.db,'nexa_qa_bootstrap');assert.equal(r.role,role);assert.equal(r.effective,role);assert.ok(r.addr);
  }
  const credentials={};
  for(const short of plan.newRoles){
    const role=roleName(short),pw=password(); credentials[short]=pw;
    await admin.query('CREATE ROLE '+ident(role)+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pw+"'");
    await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO '+ident(role));
    await admin.query('GRANT USAGE ON SCHEMA public TO '+ident(role));
    await admin.query('ALTER ROLE '+ident(role)+' IN DATABASE nexa_qa_bootstrap SET search_path = pg_catalog, public, extensions');
  }
  // Existing runtime baseline (Gate 2.3C already validated before tightening).
  for(const table of ['content_abuse_reports','event_review_reports','user_id_verifications'])
    await owner.query('REVOKE ALL ON public.'+ident(table)+' FROM '+ident(runtime));
  const {rows:[users]}=await owner.query("SELECT jsonb_agg(attname ORDER BY attnum) AS cols FROM pg_attribute WHERE attrelid='public.users'::regclass AND attnum>0 AND NOT attisdropped");
  assert.deepEqual(users.cols,plan.usersBaselineColumns);
  await owner.query('REVOKE INSERT,UPDATE ON public.users FROM '+ident(runtime));
  const retained=plan.usersBaselineColumns.filter(c=>!plan.usersHeldColumns.includes(c)).map(ident).join(',');
  await owner.query('GRANT INSERT('+retained+'), UPDATE('+retained+') ON public.users TO '+ident(runtime));
  for(const g of plan.columns){
    assert.ok(['SELECT','INSERT','UPDATE'].includes(g.op));
    await owner.query('GRANT '+g.op+'('+g.columns.map(ident).join(',')+') ON public.'+ident(g.relation)+' TO '+ident(g.role));
  }
  // PUBLIC TEMP exposure is reproduced in this disposable database only.
  const provider='nexa_qa_provider_temp_probe',providerPassword=password();
  await admin.query("CREATE ROLE "+provider+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD '"+providerPassword+"'");
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO '+provider);
  await admin.query('GRANT TEMP ON DATABASE nexa_qa_bootstrap TO PUBLIC');
  const clients={runtime:client(runtime,runtimePassword),deletion:client(worker,deletionPassword),provider:client(provider,providerPassword)};
  for(const short of plan.newRoles)clients[short]=client(roleName(short),credentials[short]);
  try{
    for(const c of Object.values(clients))await c.connect();
    await clients.runtime.query('CREATE TEMP TABLE qa_temp_before(id int)');
    await clients.runtime.query('DROP TABLE qa_temp_before');
    await admin.query('GRANT TEMP ON DATABASE nexa_qa_bootstrap TO '+provider+', nexus_staging_migrator');
    await admin.query('REVOKE TEMP ON DATABASE nexa_qa_bootstrap FROM PUBLIC');
    for(const [name,c] of Object.entries(clients))if(name!=='provider')await deny(c,'CREATE TEMP TABLE qa_temp_denied(id int)');
    await clients.provider.query('CREATE TEMP TABLE qa_provider_temp(id int)');
    await clients.provider.query('DROP TABLE qa_provider_temp');
    // Match the audited grant boundary using the actual three local PostGIS
    // overloads; if extension version differs, this is ACL parity, not binary parity.
    for(const sig of plan.definerSignatures){
      const {rows:[f]}=await admin.query("SELECT to_regprocedure($1)::text AS signature, (SELECT prosecdef FROM pg_proc WHERE oid=to_regprocedure($1)) AS definer",[sig]);
      assert.ok(f.signature,'Required PostGIS overload missing');
      if(!f.definer)await admin.query('ALTER FUNCTION '+sig+' SECURITY DEFINER');
      await admin.query('GRANT EXECUTE ON FUNCTION '+sig+' TO PUBLIC');
      assert.equal((await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",[runtime,sig])).rows[0].ok,true);
      await admin.query('GRANT EXECUTE ON FUNCTION '+sig+' TO nexus_staging_migrator');
      await admin.query('REVOKE EXECUTE ON FUNCTION '+sig+' FROM PUBLIC');
      assert.equal((await admin.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",[runtime,sig])).rows[0].ok,false);
    }
    await admin.query('REVOKE USAGE ON SCHEMA extensions FROM '+worker);
    for(const q of ["SELECT extensions.st_estimatedextent('users','location')","SELECT extensions.st_estimatedextent('public','users','location')","SELECT extensions.st_estimatedextent('public','users','location',false)"])await deny(clients.runtime,q);
    assert.equal((await clients.runtime.query("SELECT extensions.ST_SRID(extensions.ST_SetSRID(extensions.ST_MakePoint(27.9,43.2),4326)) AS srid")).rows[0].srid,4326);
    // Model metadata grant separately: managed pg_stat_statements is not
    // installed by the parent fixture and is not modified on Supabase.
    await admin.query('CREATE VIEW extensions.qa_protected_metadata AS SELECT 1 AS marker');
    await admin.query('GRANT SELECT ON extensions.qa_protected_metadata TO PUBLIC');
    await clients.runtime.query('SELECT marker FROM extensions.qa_protected_metadata');
    await admin.query('REVOKE SELECT ON extensions.qa_protected_metadata FROM PUBLIC');
    await deny(clients.runtime,'SELECT marker FROM extensions.qa_protected_metadata');
    await admin.query('DROP VIEW extensions.qa_protected_metadata');
    const negative=[
      [clients.runtime,"UPDATE public.content_abuse_reports SET status='reviewed' WHERE false"],
      [clients.runtime,"INSERT INTO public.content_abuse_reports(status) VALUES('reviewed')"],
      [clients.runtime,"UPDATE public.content_abuse_reports SET reviewed_by=NULL WHERE false"],
      [clients.runtime,'SELECT review_note FROM public.content_abuse_reports LIMIT 0'],
      [clients.runtime,'SELECT reason FROM public.event_review_reports LIMIT 0'],
      [clients.runtime,'UPDATE public.event_reviews SET hidden_at=now() WHERE false'],
      [clients.runtime,'SELECT selfie_url FROM public.user_id_verifications LIMIT 0'],
      [clients.runtime,"INSERT INTO public.user_id_verifications(status) VALUES('verified')"],
      [clients.runtime,"UPDATE public.user_id_verifications SET status='verified' WHERE false"],
      [clients.runtime,"UPDATE public.users SET verification_level='id' WHERE false"],
      [clients.runtime,"UPDATE public.users SET id_verification_status='verified' WHERE false"],
      [clients.runtime,'UPDATE public.users SET id_verified_at=now() WHERE false'],
      [clients.runtime,"INSERT INTO public.users(verification_level) VALUES('id')"],
      [clients.runtime,"INSERT INTO public.users(id_verification_status) VALUES('verified')"],
      [clients.runtime,'SET ROLE nexus_staging_id_reviewer'],
      [clients.moderator,'SELECT selfie_url FROM public.user_id_verifications LIMIT 0'],
      [clients.moderator,'SELECT password_hash FROM public.users LIMIT 0'],
      [clients.moderator,'DELETE FROM public.users WHERE false'],
      [clients.moderator,'SET ROLE nexus_staging_id_reviewer'],
      [clients.id_reviewer,'SELECT password_hash FROM public.users LIMIT 0'],
      [clients.id_reviewer,'SELECT reason FROM public.content_abuse_reports LIMIT 0'],
      [clients.id_reviewer,'DELETE FROM public.users WHERE false'],
      [clients.verification_worker,"INSERT INTO public.user_id_verifications(status) VALUES('verified')"],
      [clients.verification_worker,"UPDATE public.user_id_verifications SET status='verified' WHERE false"],
      [clients.verification_worker,'SELECT selfie_url FROM public.user_id_verifications LIMIT 0'],
      [clients.verification_worker,'SELECT password_hash FROM public.users LIMIT 0'],
      [clients.deletion,'SELECT selfie_url FROM public.user_id_verifications LIMIT 0']
    ];
    for(const [c,q] of negative)await deny(c,q);
    await verifyGate24a2(owner,clients);
    const {rows:[version]}=await admin.query("SELECT extversion FROM pg_extension WHERE extname='postgis'");
    process.stdout.write(JSON.stringify({gate:'2.4A.1',phase:'SQL',postgisVersion:version.extversion,publicTempParity:true,definerOverloadsDenied:3,negativePrivilegeChecks:negative.length,disposition:plan.disposition})+'\n');
  }finally{await Promise.allSettled(Object.values(clients).map(c=>c.end()));}
  return {NEXUS_REQUIRE_SCOPED_SECURITY_DB:'true',MODERATION_DATABASE_URL:url(roleName('moderator'),credentials.moderator),ID_REVIEW_DATABASE_URL:url(roleName('id_reviewer'),credentials.id_reviewer),VERIFICATION_DATABASE_URL:url(roleName('verification_worker'),credentials.verification_worker)};
}
module.exports={prepareGate24a1};
