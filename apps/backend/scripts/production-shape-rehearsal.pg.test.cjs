'use strict';

// CI-only synthetic schema, no production data, no historical SQL replay.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,randomBytes} = require('node:crypto');
const {test} = require('node:test');
const {Client} = require('pg');
const {loadInputs,validateEvidence,EVIDENCE} = require('./production-reconciliation-evidence.cjs');
const {run} = require('./migrate.js');
const root = path.resolve(__dirname,'../../..');
const database = 'nexus_prod_r05_ci';
const user = 'nexus_r05_ci';
const expectedReads = [
  "SELECT to_regclass('public.schema_migrations') AS tracker_table",
  'SELECT filename FROM public.schema_migrations ORDER BY filename',
];

function connectionConfig(env) {
  assert.equal(env.CI,'true');
  assert.equal(env.GITHUB_ACTIONS,'true');
  assert.equal(env.NEXUS_PROD_R05_DISPOSABLE,'1');
  for (const key of ['DATABASE_URL','PGHOST','PGHOSTADDR','PGPORT','PGDATABASE','PGUSER','PGPASSWORD','PGSERVICE','PGSERVICEFILE','PGOPTIONS']) {
    assert.ok(!env[key],'Unexpected inherited database setting: '+key);
  }
  assert.match(env.GITHUB_RUN_ID,/^[0-9]+$/);
  assert.match(env.GITHUB_RUN_ATTEMPT,/^[0-9]+$/);
  assert.equal(env.NEXUS_PROD_R05_TOKEN,env.GITHUB_RUN_ID+'-'+env.GITHUB_RUN_ATTEMPT);
  return {host:'127.0.0.1',port:5432,database,user,password:env.NEXUS_PROD_R05_TOKEN,ssl:false,connectionTimeoutMillis:5000,statement_timeout:10000};
}

async function identity(client) {
  const {rows:[row]} = await client.query(`SELECT current_database() AS db,
    session_user::text AS login, current_user::text AS role,
    current_setting('server_version_num')::int/10000 AS major,
    inet_server_addr()::text AS server_address,
    inet_client_addr()::text AS client_address,
    (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f')) AS public_objects`);
  assert.equal(row.db,database);
  assert.equal(row.login,user);
  assert.equal(row.role,user);
  assert.equal(row.major,17);
  assert.ok(row.server_address && row.client_address);
  assert.equal(row.public_objects,0,'refuse nonempty database');
}

async function snapshot(db) {
  const {rows:[row]} = await db.query(`SELECT jsonb_build_object(
    'ledger',(SELECT jsonb_agg(to_jsonb(t) ORDER BY filename) FROM public.schema_migrations t),
    'users',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM public.users t),
    'legacyTerms',(SELECT jsonb_agg(to_jsonb(t) ORDER BY user_id,terms_version) FROM public.user_terms_acceptances t),
    'newTerms',to_regclass('public.user_ugc_terms_acceptances')::text,
    'relations',(SELECT jsonb_agg(jsonb_build_array(c.relname,c.relkind,c.relowner::regrole::text,c.relacl,c.relrowsecurity,c.relforcerowsecurity) ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
    'columns',(SELECT jsonb_agg(to_jsonb(t) ORDER BY table_name,ordinal_position) FROM information_schema.columns t WHERE table_schema='public'),
    'constraints',(SELECT jsonb_agg(jsonb_build_array(c.conrelid::regclass::text,c.conname,pg_get_constraintdef(c.oid,true)) ORDER BY c.conrelid::regclass::text,c.conname) FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public'),
    'indexes',(SELECT jsonb_agg(to_jsonb(t) ORDER BY indexname) FROM pg_indexes t WHERE schemaname='public'),
    'triggers',(SELECT jsonb_agg(jsonb_build_array(tgname,tgenabled,pg_get_triggerdef(t.oid,true)) ORDER BY tgname) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal),
    'functions',(SELECT jsonb_agg(jsonb_build_array(proname,pg_get_function_identity_arguments(p.oid),pg_get_functiondef(p.oid)) ORDER BY proname) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f')
  ) AS state`);
  return row.state;
}

async function assertPrivacy(db) {
  const {rows:[r]}=await db.query(`SELECT
    count(*) FILTER(WHERE date_of_birth IS NULL AND visibility IS DISTINCT FROM 'private')::int AS missing_dob,
    count(*) FILTER(WHERE date_of_birth > current_date - interval '18 years' AND visibility IS DISTINCT FROM 'private')::int AS underage,
    count(*) FILTER(WHERE (date_of_birth IS NULL OR date_of_birth > current_date - interval '18 years') AND open_to_dating)::int AS dating
    FROM public.users WHERE deleted_at IS NULL`);
  assert.deepEqual(r,{missing_dob:0,underage:0,dating:0});
}

test('R05 rejects unsafe environment before connection',()=>{
  const safe={CI:'true',GITHUB_ACTIONS:'true',NEXUS_PROD_R05_DISPOSABLE:'1',GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'1',NEXUS_PROD_R05_TOKEN:'123-1'};
  const config=connectionConfig(safe);
  assert.equal(config.host,'127.0.0.1');
  assert.equal(config.database,database);
  for (const extra of [{CI:'false'},{GITHUB_ACTIONS:'false'},{NEXUS_PROD_R05_DISPOSABLE:'0'},{DATABASE_URL:'unexpected'},{PGHOST:'unexpected'},{PGHOSTADDR:'unexpected'},{PGSERVICE:'unexpected'},{PGOPTIONS:'unexpected'},{NEXUS_PROD_R05_TOKEN:'wrong'}]) {
    assert.throws(()=>connectionConfig({...safe,...extra}));
  }
});

test('R05 PG17 synthetic 85-entry production shape blocks real runner without mutation',async()=>{
  // No skip: this dedicated CI job must fail if isolation is unavailable.
  const evidence=JSON.parse(fs.readFileSync(path.join(root,EVIDENCE),'utf8'));
  const validated=validateEvidence(evidence,loadInputs());
  assert.equal(validated.disposition,'BLOCKED_RECONCILIATION_REVIEW_REQUIRED');
  const db=new Client(connectionConfig(process.env));
  await db.connect();
  try {
    await identity(db);
    const marker=randomBytes(16).toString('hex');
    await db.query('BEGIN');
    try {
      await db.query('SELECT set_config($1,$2,true)',['nexus.r05_marker',marker]);
      const schema=fs.readFileSync(path.join(__dirname,'fixtures','prod-r05-synthetic-shape.sql'),'utf8');
      await db.query(schema);
      const oldTimes=new Map(evidence.ledgerOnly.map(row=>[row.filename,row.appliedAt]));
      for (const filename of evidence.ledgerFilenames) {
        // Only 14 historical extra timestamps are attested. Others are synthetic.
        await db.query('INSERT INTO public.schema_migrations(filename,applied_at) VALUES($1,$2)',[filename,oldTimes.get(filename)??'2000-01-01T00:00:00Z']);
      }
      const adult=randomUUID(),missing=randomUUID(),minor=randomUUID();
      await db.query(`INSERT INTO public.users(id,date_of_birth,visibility,open_to_dating) VALUES
        ($1,current_date-interval '30 years','public',false),($2,NULL,'private',false),($3,current_date-interval '10 years','private',false)`,[adult,missing,minor]);
      await db.query("INSERT INTO public.user_terms_acceptances VALUES($1,'synthetic-legacy-v1','2000-01-01','synthetic')",[adult]);
      const before=await snapshot(db);
      assert.equal(before.ledger.length,85);
      assert.deepEqual(before.ledger.map(row=>row.filename),evidence.ledgerFilenames);
      assert.equal(before.newTerms,null);
      assert.equal(before.legacyTerms.length,1);
      assert.equal(before.users.length,3);
      assert.ok(before.relations.some(row=>row[0]==='realtime_room_revocations'));
      assert.ok(before.relations.some(row=>row[0]==='personal_label_proposals'));
      assert.ok(before.columns.some(row=>row.table_name==='users'&&row.column_name==='visibility'&&row.column_default==="'public'::text"));
      assert.ok(!before.columns.some(row=>row.table_name==='user_terms_acceptances'&&row.column_name==='terms_sha256'));
      await assertPrivacy(db);
      const queries=[];
      // Forward only exact known read statements to the real local PG client.
      // Any attempted write or extra statement fails before execution.
      const guarded={async query(sql,...args){
        assert.equal(sql,expectedReads[queries.length],'unexpected migration runner query');
        assert.equal(args.length,0);
        queries.push(sql);
        return db.query(sql);
      }};
      await assert.rejects(run(guarded),error=>error.code==='MIGRATION_HISTORY_DRIFT'&&/14 applied migration filename/.test(error.message));
      assert.deepEqual(queries,expectedReads);
      const after=await snapshot(db);
      assert.deepEqual(after,before,'schema or synthetic rows changed after runner refusal');
      await assertPrivacy(db);
      const {rows:[row]}=await db.query("SELECT current_setting('nexus.r05_marker') AS marker");
      assert.equal(row.marker,marker);
      assert.equal(validateEvidence(evidence,loadInputs()).snapshotConsistent,true);
      console.log(JSON.stringify({gate:'PROD-R05',disposition:'SYNTHETIC_SUBSET_ONLY_NOT_REMOTE_AUTHORIZATION',postgresMajor:17,ledgerEntries:85,masterFiles:72,matching:71,ledgerOnly:14,missing0079:true,runnerRejected:true,runnerReadQueries:2,catalogAndRowsUnchanged:true,legacyConsentPreserved:true,adultPrivacyChecks:3,migrationBytesVerified:72,protectedFilesVerified:6}));
    } finally {
      await db.query('ROLLBACK');
    }
    await identity(db);
  } finally {
    await db.end();
  }
});
