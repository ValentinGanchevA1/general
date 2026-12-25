'use strict';
// Candidate role contracts; only called by the existing isolated Gate 2.3D.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const contracts={
  nexus_staging_deletion_worker:{
    users:{SELECT:['id','password_hash','auth_version','deleted_at'],UPDATE:['updated_at'],DELETE:true},
    conversations:{SELECT:['id','participant_ids','kind'],UPDATE:['last_message_at'],DELETE:true},
    waves:{SELECT:['conversation_id'],UPDATE:['conversation_id']},
    user_id_verifications:{SELECT:['reviewed_by'],UPDATE:['reviewed_by']},
    analytics_external_deletion_requests:{INSERT:['provider','kind','subject_hash']},
    conversation_members:{SELECT:['conversation_id','user_id','role','joined_at','left_at'],UPDATE:['role']},
    account_cleanup_outbox:{INSERT:['user_id']},
  },
  nexus_qa_moderation:{
    user_id_verifications:{SELECT:['id','user_id','status','selfie_url','id_front_url','id_back_url','created_at','reviewed_by','reviewed_at','rejection_reason','face_similarity','selfie_face_count','id_front_face_count','selfie_face_confidence','id_front_face_confidence','rekognition_status','rekognition_error','rekognition_at'],UPDATE:['status','reviewed_by','reviewed_at','rejection_reason']},
    content_abuse_reports:{SELECT:['id','reporter_id','target_type','target_id','reason','status','created_at','reviewed_at'],UPDATE:['status','reviewed_by','reviewed_at','review_note']},
    users:{SELECT:['id','display_name','verification_level','id_verified_at'],UPDATE:['id_verification_status','id_verified_at','verification_level','updated_at']},
    stories:{SELECT:['id','author_id','caption','media_url','deleted_at'],UPDATE:['deleted_at']},
    events:{SELECT:['id'],UPDATE:['updated_at']},
    event_reviews:{SELECT:['id','event_id','hidden_at'],UPDATE:['hidden_at']},
    event_review_reports:{SELECT:['id','review_id','reason','created_at']},
  },
  nexus_qa_analytics_privacy:{
    analytics_external_deletion_requests:{
      SELECT:['id','provider','kind','subject_hash','cutoff_at','status','submission_id','provider_request_id','attempts','next_attempt_at','created_at','updated_at','submitted_at'],
      INSERT:['provider','kind','cutoff_at'],
      UPDATE:['attempts','next_attempt_at','updated_at','status','provider_request_id','submitted_at','completed_at','last_error'],
    },
  },
};
const q=s=>{assert.match(s,/^[a-z][a-z0-9_]*$/);return '"'+s+'"';};
function statements(role,relations) {
  return Object.entries(relations).flatMap(([name,ops])=>Object.entries(ops).map(([op,cols])=>
    'GRANT '+op+(cols===true?'':' ('+cols.map(q).join(',')+')')+' ON TABLE public.'+q(name)+' TO '+q(role)));
}
async function verifyContract(owner,role,contract) {
  const {rows:objects}=await owner.query("SELECT c.relname AS name,c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v') AND NOT EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e') ORDER BY c.relname");
  assert.equal(objects.length,63);
  const names=objects.map(x=>x.name);
  const {rows:tables}=await owner.query("SELECT c.relname AS name,p.op,has_table_privilege($1,c.oid,p.op) AS allowed,has_table_privilege($1,c.oid,p.op||' WITH GRANT OPTION') AS grantable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(op) WHERE n.nspname='public' AND c.relname=ANY($2::text[]) ORDER BY 1,2",[role,names]);
  const {rows:columns}=await owner.query("SELECT c.relname AS name,a.attname AS col,p.op,has_column_privilege($1,c.oid,a.attnum,p.op) AS allowed,has_column_privilege($1,c.oid,a.attnum,p.op||' WITH GRANT OPTION') AS grantable FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(op) WHERE n.nspname='public' AND c.relname=ANY($2::text[]) ORDER BY 1,2,3",[role,names]);
  assert.equal(tables.length,504);
  assert.equal(columns.length,2020);
  assert.ok([...tables,...columns].every(row=>!row.grantable),role+': unexpected grant option');
  for(const row of tables)assert.equal(row.allowed,contract[row.name]?.[row.op]===true,role+':'+row.name+':'+row.op);
  for(const row of columns){const p=contract[row.name]?.[row.op];assert.equal(row.allowed,p===true||(Array.isArray(p)&&p.includes(row.col)),role+':'+row.name+'.'+row.col+':'+row.op);}
  for(const [name,ops] of Object.entries(contract))for(const [op,cols] of Object.entries(ops)){
    assert.ok(names.includes(name));
    if(Array.isArray(cols))for(const col of cols)assert.ok(columns.some(r=>r.name===name&&r.col===col&&r.op===op&&r.allowed));
  }
  const {rows:[flags]}=await owner.query("SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit) AS restricted,rolcanlogin AS login,NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid) AS no_memberships,NOT has_schema_privilege(rolname,'public','CREATE') AS no_create,NOT has_sequence_privilege(rolname,'public.analytics_events_id_seq','USAGE,SELECT,UPDATE') AS no_sequence FROM pg_roles WHERE rolname=$1",[role]);
  assert.deepEqual(flags,{restricted:true,login:true,no_memberships:true,no_create:true,no_sequence:true});
  return tables.length+columns.length+3;
}
async function login(role,password) {
  const db=new Client({host:'127.0.0.1',port:5432,database:'nexa_qa_bootstrap',user:role,password,ssl:false,connectionTimeoutMillis:8000,query_timeout:30000});
  await db.connect();
  const {rows:[identity]}=await db.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS effective");
  assert.deepEqual(identity,{db:'nexa_qa_bootstrap',login:role,effective:role});
  return db;
}
async function verifyInf09c(admin,owner,deletionPassword,moderationPassword,runtimePassword,analyticsPassword) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  for(const [db,role] of [[admin,'nexa_qa'],[owner,'nexus_staging_migrator']]){
    const {rows:[identity]}=await db.query("SELECT current_database() AS db,session_user::text AS login,current_user::text AS effective,inet_server_addr()::text AS addr");
    assert.equal(identity.db,'nexa_qa_bootstrap');assert.equal(identity.login,role);assert.equal(identity.effective,role);assert.equal(db.host,'127.0.0.1');assert.equal(Number(db.port),5432);assert.ok(identity.addr, 'Expected TCP connection to the runner-local service');
  }
  const pw=analyticsPassword;
  assert.match(pw,/^[0-9a-f]{64}$/);
  assert.equal(new Set([pw,deletionPassword,moderationPassword,runtimePassword]).size,4);
  const role='nexus_qa_analytics_privacy';
  await admin.query("CREATE ROLE nexus_qa_analytics_privacy LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+pw+"'");
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_qa_analytics_privacy');
  await admin.query('GRANT USAGE ON SCHEMA public TO nexus_qa_analytics_privacy');
  for(const sql of statements(role,contracts[role]))await owner.query(sql);
  const eventContract=Object.fromEntries(['events','event_reviews','event_review_reports'].map(name=>[name,contracts.nexus_qa_moderation[name]]));
  for(const sql of statements('nexus_qa_moderation',eventContract))await owner.query(sql);
  let checks=0;
  for(const [name,contract] of Object.entries(contracts))checks+=await verifyContract(owner,name,contract);
  const clients=[];
  try {
    for(const [name,password] of [['nexus_staging_deletion_worker',deletionPassword],['nexus_qa_moderation',moderationPassword],[role,pw],['nexus_staging_runtime',runtimePassword]])clients.push(await login(name,password));
    const [deletion,moderation,analytics,runtime]=clients;
    const forbidden=[
      [deletion,'SELECT email FROM public.users'],[deletion,'UPDATE public.users SET password_hash=NULL WHERE false'],
      [deletion,'UPDATE public.user_id_verifications SET status=NULL WHERE false'],[deletion,'SELECT user_id FROM public.account_cleanup_outbox'],
      [deletion,'SELECT id FROM public.analytics_external_deletion_requests'],[deletion,'INSERT INTO public.analytics_external_deletion_requests(provider,kind,cutoff_at) VALUES(NULL,NULL,NULL)'],
      [moderation,'SELECT password_hash FROM public.users'],[moderation,'DELETE FROM public.users WHERE false'],
      [moderation,'UPDATE public.event_reviews SET rating=1 WHERE false'],[moderation,'UPDATE public.user_id_verifications SET selfie_url=NULL WHERE false'],
      [moderation,'SELECT id FROM public.analytics_external_deletion_requests'],
      [analytics,'SELECT id FROM public.users'],[analytics,'SELECT token_hash FROM public.refresh_tokens'],
      [analytics,'UPDATE public.analytics_external_deletion_requests SET subject_hash=NULL WHERE false'],
      [analytics,'UPDATE public.analytics_external_deletion_requests SET submission_id=NULL WHERE false'],
      [analytics,'INSERT INTO public.analytics_external_deletion_requests(subject_hash) VALUES(NULL)'],
      [analytics,'DELETE FROM public.analytics_external_deletion_requests WHERE false'],
      [runtime,'SELECT id FROM public.analytics_external_deletion_requests'],
      [runtime,'INSERT INTO public.analytics_external_deletion_requests(provider,kind,cutoff_at) VALUES(NULL,NULL,NULL)'],
      [runtime,'UPDATE public.event_reviews SET hidden_at=now() WHERE false'],
      [runtime,'DELETE FROM public.conversations WHERE false'],
    ];
    for(const db of clients)for(const other of ['nexus_staging_migrator','nexus_staging_deletion_worker','nexus_qa_moderation','nexus_qa_analytics_privacy']) {
      if(db.user!==other)forbidden.push([db,'SET ROLE '+q(other)]);
    }
    for(const [db,sql] of forbidden)await assert.rejects(db.query(sql),{code:'42501'});
    // Synthetic queue lifecycle, real TCP worker identity, no external HTTP.
    // Scope the claim to the created retention row so unrelated fixtures stay untouched.
    await analytics.query('BEGIN');
    try {
      const cutoff='2001-01-01T00:00:00Z';
      const inserted=await analytics.query("INSERT INTO public.analytics_external_deletion_requests(provider,kind,cutoff_at) VALUES('posthog','retention',$1) ON CONFLICT DO NOTHING RETURNING id",[cutoff]);
      assert.equal(inserted.rowCount,1);
      const id=inserted.rows[0].id;
      const claimed=await analytics.query("WITH candidates AS (SELECT id FROM public.analytics_external_deletion_requests WHERE provider='posthog' AND status IN ('queued','failed') AND next_attempt_at<=NOW() AND id=$1 ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE public.analytics_external_deletion_requests AS request SET attempts=request.attempts+1,next_attempt_at=NOW()+interval '1 minute',updated_at=NOW() FROM candidates WHERE request.id=candidates.id RETURNING request.id,request.kind,request.subject_hash,request.cutoff_at,request.submission_id,request.attempts",[id]);
      assert.equal(claimed.rowCount,1);assert.equal(claimed.rows[0].attempts,1);
      await analytics.query("UPDATE public.analytics_external_deletion_requests SET status='failed',next_attempt_at=NOW(),last_error='fixture',updated_at=NOW() WHERE id=$1",[id]);
      const providerId=randomUUID();
      await analytics.query("UPDATE public.analytics_external_deletion_requests SET status='submitted',provider_request_id=$2,submitted_at=COALESCE(submitted_at,NOW()),updated_at=NOW(),last_error=NULL WHERE id=$1",[id,providerId]);
      assert.equal((await analytics.query("SELECT id,provider_request_id FROM public.analytics_external_deletion_requests WHERE provider='posthog' AND status='submitted' AND provider_request_id IS NOT NULL AND id=$1 ORDER BY updated_at ASC",[id])).rows[0].provider_request_id,providerId);
      await analytics.query("UPDATE public.analytics_external_deletion_requests SET status='completed',completed_at=NOW(),updated_at=NOW(),last_error=NULL WHERE id=$1",[id]);
      assert.equal((await analytics.query('SELECT status FROM public.analytics_external_deletion_requests WHERE id=$1',[id])).rows[0].status,'completed');
    } finally {await analytics.query('ROLLBACK');}
    // Permission-level event moderation contract. Real event service still needs
    // separate DataSource wiring; no endpoint success is claimed here.
    await moderation.query('BEGIN');
    try {
      await moderation.query('SELECT id FROM public.events WHERE false FOR UPDATE');
      await moderation.query('SELECT id FROM public.event_reviews WHERE false');
      await moderation.query('UPDATE public.event_reviews SET hidden_at=COALESCE(hidden_at,clock_timestamp()) WHERE false');
      await moderation.query('SELECT p.id,p.review_id,r.event_id,p.reason,p.created_at FROM public.event_review_reports p JOIN public.event_reviews r ON r.id=p.review_id WHERE r.hidden_at IS NULL AND false ORDER BY p.id');
    } finally {await moderation.query('ROLLBACK');}
    return {gate:'INF-09C',rolesVerified:3,roleAclChecks:checks,tableColumnGrantOptionChecks:3*(504+2020),negativeSqlChecks:forbidden.length,independentLogins:4,analyticsQueueLifecycle:true,eventModerationSqlShape:true,providerCalls:0,applicationAnalyticsRouting:'PENDING',applicationEventModerationRouting:'PENDING',disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'};
  } finally {await Promise.allSettled(clients.map(db=>db.end()));}
}
module.exports={verifyInf09c,contracts};
