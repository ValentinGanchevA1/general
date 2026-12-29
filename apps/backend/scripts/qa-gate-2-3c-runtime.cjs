'use strict';

/** Gate 2.3C: local GitHub runner only; not a remote ACL installer. */
const assert = require('node:assert/strict');
const { createHash, randomUUID, randomBytes } = require('node:crypto');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');
const review = require('./qa-gate-2-3c-manifest.json');
const { latLngToCell } = require('h3-js');
const h3Cells = Array.from({length:7},(_,i)=>latLngToCell(0,0,i+4));

const compareAscii = (left, right) => {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
};
const role = 'nexus_staging_runtime';
const permitted = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE']);
const quote = (s) => {
  assert.match(s, /^[a-z][a-z0-9_]*$/);
  return '"' + s + '"';
};
const relationSql = (s) => 'public.' + quote(s);

function verifyMigrationBytes() {
  assert.equal(review.status, 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION');
  const dir = join(__dirname, '..', 'migrations');
  const names = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort(compareAscii);
  assert.equal(names.length, 74);
  assert.deepEqual(names, review.migrations.map((entry) => entry.filename).sort(compareAscii));
  // Pin exact worktree SQL bytes with the independently verified SHA-256
  // manifest. Git blob IDs remain historical metadata, not security hashes.
  const entries = names.map((filename) => {
    assert.match(filename, /^\d{4}_[a-z0-9_]+\.sql$/);
    const bytes = readFileSync(join(dir, filename));
    return createHash('sha256').update(bytes).digest('hex') + '  ' + filename + '\n';
  });
  const digest = createHash('sha256').update(entries.slice(0,71).join('')).digest('hex');
  assert.equal(names[71], '0077_account_cleanup_outbox.sql');
  assert.equal(digest, 'b9e946810c86b0ae9809b09732d8a5079904f405ff58ef7f24a9f6ab3f16c5a1', 'Migration bytes differ from reviewed manifest');
  assert.equal(createHash('sha256').update(entries.slice(0,72).join('')).digest('hex'), '20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a', 'Full C2 migration manifest mismatch');
  assert.equal(entries[72], 'ce208f190495900173af036da760c239bf93191b1490563ea63f9d9840e95ddd  0079_user_ugc_terms_acceptances.sql\n', '0079 Terms migration bytes mismatch');
  assert.equal(createHash('sha256').update(entries.slice(0,73).join('')).digest('hex'), 'b4bb70e68b1267efa3b3b91f44b152e94767dbed75cc45ed85cfe5f57720f626', 'Reviewed 73-file prefix mismatch');
  assert.equal(entries[73], '0b32f1cb0175ae28f2ea845427440a52d5f58267287000e091fbcd22624d751d  0080_function_search_path_hardening.sql\n', 'INF-08 migration bytes mismatch');
  assert.equal(review.relations.length, 63);
  assert.equal(new Set(review.relations.map((r) => r.relation)).size, 63);
}

async function identity(client, expected) {
  const { rows: [row] } = await client.query("SELECT current_database() AS db, session_user::text AS login, current_user::text AS effective, current_setting('server_version_num')::int / 10000 AS major, inet_server_addr() IS NOT NULL AS tcp");
  assert.deepEqual(row, { db: 'nexa_qa_bootstrap', login: expected, effective: expected, major: 17, tcp: true });
}

async function expectedFailure(client, sql, code, params = []) {
  await client.query('SAVEPOINT qa_expected_failure');
  try {
    await assert.rejects(client.query(sql, params), { code });
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT qa_expected_failure');
    await client.query('RELEASE SAVEPOINT qa_expected_failure');
  }
}

async function transaction(client, fn, commit = false) {
  await client.query('BEGIN');
  try {
    const value = await fn();
    await client.query(commit ? 'COMMIT' : 'ROLLBACK');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

async function applyManifest(owner) {
  for (const r of review.relations) {
    const rel = relationSql(r.relation);
    // Reset only the enumerated fixture objects; no global/remote grant.
    await owner.query('REVOKE ALL ON ' + rel + ' FROM ' + role);
    const {rows: attributes} = await owner.query(
      'SELECT attname FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped',
      ['public.' + r.relation],
    );
    const columnNames = attributes.map(a => quote(a.attname)).join(', ');
    if (columnNames) await owner.query('REVOKE ALL (' + columnNames + ') ON ' + rel + ' FROM ' + role);
    for (const op of [...r.baseline, ...r.additions]) {
      assert.ok(permitted.has(op));
      const cols = review.columnOverrides[r.relation]?.[op];
      const privilege = cols ? op + ' (' + cols.map(quote).join(', ') + ')' : op;
      await owner.query('GRANT ' + privilege + ' ON ' + rel + ' TO ' + role);
    }
  }
  await owner.query('GRANT USAGE ON SEQUENCE public.analytics_events_id_seq TO nexus_staging_runtime');
  await owner.query('GRANT EXECUTE ON FUNCTION public.g88_slugify(text) TO nexus_staging_runtime');
}

function verifyColumnPrivileges(cols, relation, op, expected, colList) {
  const matching = cols.filter((c) => c.name === relation);
  assert.ok(matching.length);
  for (const c of matching) {
    assert.equal(c[op[0].toLowerCase()], expected.has(op) && (!colList || colList.includes(c.col)), relation + '.' + c.col + ':' + op);
  }
  for (const col of colList ?? []) assert.ok(matching.some((c) => c.col === col), 'Unknown column ' + col);
  return matching.length;
}

function verifyRelationPrivileges(acl, cols) {
  let columnChecks = 0;
  for (const r of review.relations) {
    const expected = new Set([...r.baseline, ...r.additions]);
    const row = acl.find((x) => x.name === r.relation);
    assert.ok(row);
    assert.equal(row.extra, false, r.relation + ': elevated table ACL');
    for (const op of permitted) {
      const colList = review.columnOverrides[r.relation]?.[op];
      assert.equal(row[op[0].toLowerCase()], expected.has(op) && !colList, r.relation + ':' + op);
      if (op !== 'DELETE') columnChecks += verifyColumnPrivileges(cols, r.relation, op, expected, colList);
    }
  }
  return columnChecks;
}

async function verifyCatalog(owner) {
  const { rows } = await owner.query("SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e') ORDER BY c.relname");
  assert.deepEqual(rows.map((r) => r.name), review.relations.map((r) => r.relation).sort(compareAscii));
  const { rows: cols } = await owner.query("SELECT c.relname AS name,a.attname AS col,has_column_privilege($1,c.oid,a.attnum,'SELECT') AS s,has_column_privilege($1,c.oid,a.attnum,'INSERT') AS i,has_column_privilege($1,c.oid,a.attnum,'UPDATE') AS u FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid WHERE n.nspname='public' AND c.relkind IN ('r','p','v') AND a.attnum>0 AND NOT a.attisdropped", [role]);
  const { rows: acl } = await owner.query("SELECT c.relname AS name,has_table_privilege($1,c.oid,'SELECT') AS s,has_table_privilege($1,c.oid,'INSERT') AS i,has_table_privilege($1,c.oid,'UPDATE') AS u,has_table_privilege($1,c.oid,'DELETE') AS d,has_table_privilege($1,c.oid,'TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') AS extra FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v')", [role]);
  const columnChecks = verifyRelationPrivileges(acl, cols);
  const { rows: api } = await owner.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r WHERE n.nspname='public' AND c.relkind IN ('r','p','v') AND r.rolname IN ('anon','authenticated','service_role') AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE'))");
  assert.equal(api[0].n, 0);
  const { rows: triggers } = await owner.query("SELECT p.proname, p.prosecdef, has_function_privilege($1,p.oid,'EXECUTE') AS direct_execute FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY p.proname", [role]);
  assert.deepEqual(triggers.map(t => t.proname), ['clear_event_attendee_pulse_share_on_non_going','enforce_event_review_update','queue_posthog_subject_deletion','sync_dm_conversation_members']);
  assert.ok(triggers.every(t => !t.prosecdef && !t.direct_execute));
  const { rows: [seq] } = await owner.query("SELECT has_sequence_privilege($1,'public.analytics_events_id_seq','USAGE') AS usage,has_sequence_privilege($1,'public.analytics_events_id_seq','UPDATE') AS update,has_sequence_privilege($1,'public.analytics_events_id_seq','SELECT') AS read", [role]);
  assert.deepEqual(seq,{usage:true,update:false,read:false});
  return columnChecks;
}

async function fixtureUser(runtime, name) {
  const { rows: [u] } = await runtime.query("INSERT INTO users (email,password_hash,display_name,visibility,date_of_birth) VALUES ($1,'disposable-fixture','QA fixture','private','1990-01-01') RETURNING id", [name+'-'+randomUUID()+'@example.invalid']);
  assert.ok(u?.id);
  return u.id;
}

async function fixtureDm(runtime, a, b) {
  const ids = [a,b].sort(compareAscii);
  const { rows: [c] } = await runtime.query("INSERT INTO conversations(participant_ids,status,initiated_by) VALUES ($1::uuid[],'accepted',$2) RETURNING id",[ids,a]);
  assert.ok(c?.id);
  const { rows } = await runtime.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1 AND left_at IS NULL ORDER BY user_id',[c.id]);
  assert.deepEqual(rows.map(r => r.user_id),ids);
  return c.id;
}

async function fixtureEvent(runtime, a, b) {
  const { rows: [e] } = await runtime.query("INSERT INTO events(host_id,title,starts_at,ends_at,location,visibility,location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,location_h3_r8,location_h3_r9,location_h3_r10) VALUES ($1,'QA event',now()-interval '1 hour',now()+interval '1 hour',ST_SetSRID(ST_MakePoint(0,0),4326)::geography,'public',$2,$3,$4,$5,$6,$7,$8) RETURNING id",[a,...h3Cells]);
  assert.ok(e?.id);
  await runtime.query("INSERT INTO event_attendees(event_id,user_id,status,pulse_shared_at) VALUES ($1,$2,'going',now())",[e.id,b]);
  await runtime.query("UPDATE event_attendees SET status='maybe' WHERE event_id=$1 AND user_id=$2",[e.id,b]);
  assert.equal((await runtime.query('SELECT pulse_shared_at FROM event_attendees WHERE event_id=$1 AND user_id=$2',[e.id,b])).rows[0].pulse_shared_at,null);
  await runtime.query("UPDATE event_attendees SET status='going' WHERE event_id=$1 AND user_id=$2",[e.id,b]);
  await runtime.query("INSERT INTO event_attendance_confirmations(event_id,user_id,confirmed_by) VALUES ($1,$2,$3)",[e.id,b,a]);
  return e.id;
}

async function exerciseDomain(runtime) {
  return transaction(runtime, async () => {
    const a=await fixtureUser(runtime,'a'), b=await fixtureUser(runtime,'b');
    const termsHash = 'a'.repeat(64);
    await runtime.query("INSERT INTO user_ugc_terms_acceptances(user_id,terms_version,terms_sha256) VALUES ($1,'qa-v1',$2) ON CONFLICT (user_id,terms_version) DO NOTHING",[a,termsHash]);
    assert.equal((await runtime.query("SELECT terms_sha256 FROM user_ugc_terms_acceptances WHERE user_id=$1 AND terms_version='qa-v1'",[a])).rows[0].terms_sha256,termsHash);
    await expectedFailure(runtime,"UPDATE user_ugc_terms_acceptances SET terms_sha256=$1 WHERE user_id=$2",'42501',[termsHash,a]);
    await expectedFailure(runtime,"DELETE FROM user_ugc_terms_acceptances WHERE user_id=$1",'42501',[a]);
    await expectedFailure(runtime,"INSERT INTO user_ugc_terms_acceptances(user_id,terms_version,terms_sha256,accepted_at) VALUES ($1,'qa-v2',$2,now())",'42501',[a,termsHash]);
    const dm=await fixtureDm(runtime,a,b);
    const { rows:[loc] }=await runtime.query("INSERT INTO chat_location_sessions(conversation_id,sharer_id,duration,ends_at,last_lat,last_lng) VALUES ($1,$2,'15m',now()+interval '15 minutes',0,0) RETURNING *",[dm,a]);
    await runtime.query("UPDATE chat_location_sessions SET last_lat=1,last_lng=1,last_updated_at=now() WHERE id=$1",[loc.id]);
    assert.equal((await runtime.query("UPDATE chat_location_sessions SET status='ended',ended_at=now(),end_reason='stopped' WHERE id=$1 RETURNING status",[loc.id])).rows[0].status,'ended');
    await expectedFailure(runtime,'UPDATE chat_location_sessions SET sharer_id=$1 WHERE id=$2','42501',[b,loc.id]);
    await expectedFailure(runtime,'DELETE FROM chat_location_sessions WHERE id=$1','42501',[loc.id]);
    await runtime.query("INSERT INTO messages(conversation_id,sender_id,body,type) VALUES ($1,$2,'QA text','text')",[dm,a]);
    const e=await fixtureEvent(runtime,a,b);
    const {rows:[reviewRow]}=await runtime.query("INSERT INTO event_reviews(event_id,user_id,rating,tags,comment) VALUES ($1,$2,5,ARRAY['welcoming'],'QA review') RETURNING id",[e,b]);
    assert.equal((await runtime.query('UPDATE event_reviews SET rating=4,updated_at=clock_timestamp() WHERE id=$1',[reviewRow.id])).rowCount,1);
    await expectedFailure(runtime,"UPDATE event_reviews SET tags=ARRAY['welcoming','welcoming'] WHERE id=$1",'23514',[reviewRow.id]);
    await expectedFailure(runtime,'UPDATE event_reviews SET hidden_at=now() WHERE id=$1','42501',[reviewRow.id]);
    await expectedFailure(runtime,'UPDATE event_reviews SET user_id=$1 WHERE id=$2','42501',[a,reviewRow.id]);
    await runtime.query("INSERT INTO event_review_reports(review_id,reporter_id,reason) VALUES ($1,$2,'abuse')",[reviewRow.id,a]);
    const {rows:[geo]}=await runtime.query("SELECT ST_DWithin(location, ST_SetSRID(ST_MakePoint(0,0),4326)::geography,1000) AS near FROM v_discoverable_entity WHERE id=$1 AND kind='event'",[e]);
    assert.equal(geo?.near,true);
    await runtime.query("INSERT INTO friend_suggestion_dismissals(actor_id,target_id,dismissed_at,snooze_until) VALUES ($1,$2,now(),now()+interval '1 day') ON CONFLICT(actor_id,target_id) DO UPDATE SET snooze_until=excluded.snooze_until",[a,b]);
    await runtime.query('INSERT INTO dating_passes(from_user_id,to_user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',[a,b]);
    assert.equal((await runtime.query('DELETE FROM dating_passes WHERE from_user_id=$1 AND to_user_id=$2',[a,b])).rowCount,1);
    await runtime.query("INSERT INTO waves(from_user_id,to_user_id,context) VALUES ($1,$2,'map')",[a,b]);
    await runtime.query("UPDATE users SET visibility='public',location=ST_SetSRID(ST_MakePoint(0,0),4326)::geography,location_h3_r4=$2,location_h3_r5=$3,location_h3_r6=$4,location_h3_r7=$5,location_h3_r8=$6,location_h3_r9=$7,location_h3_r10=$8 WHERE id=$1",[b,...h3Cells]);
    const visibleSql="SELECT id FROM v_discoverable_entity d WHERE d.id=$1 AND d.kind='user' AND d.visibility='public' AND NOT EXISTS(SELECT 1 FROM user_blocks WHERE (blocker_id=$2 AND blocked_id=$1) OR (blocker_id=$1 AND blocked_id=$2))";
    assert.equal((await runtime.query(visibleSql,[b,a])).rowCount,1);
    await runtime.query('INSERT INTO user_blocks(blocker_id,blocked_id) VALUES ($1,$2)',[a,b]);
    assert.equal((await runtime.query(visibleSql,[b,a])).rowCount,0);
    await runtime.query('DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2',[a,b]);
    assert.equal((await runtime.query(visibleSql,[b,a])).rowCount,1);
    const {rows:[listing]}=await runtime.query("INSERT INTO listings(seller_id,title,price_cents,currency,category,location,location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,location_h3_r8,location_h3_r9,location_h3_r10) VALUES($1,'QA listing',100,'EUR','other',ST_SetSRID(ST_MakePoint(0,0),4326)::geography,$2,$3,$4,$5,$6,$7,$8) RETURNING id",[a,...h3Cells]);
    await runtime.query("INSERT INTO trade_offers(listing_id,buyer_id,offer_cents) VALUES($1,$2,90) ON CONFLICT(listing_id,buyer_id) DO UPDATE SET offer_cents=excluded.offer_cents",[listing.id,b]);
    assert.equal((await runtime.query('SELECT offer_cents FROM trade_offers WHERE listing_id=$1 AND buyer_id=$2',[listing.id,b])).rows[0].offer_cents,90);
    assert.equal((await runtime.query("SELECT meta->>'marketplaceKind' AS kind FROM v_discoverable_entity WHERE id=$1",[listing.id])).rows[0].kind,'for_sale');
    const pulseId=randomUUID();
    await runtime.query("INSERT INTO pulse_check_ins(id,user_id,place_label,audience,location_h3_r7,created_at,expires_at) VALUES($1,$2,'QA place','nearby',$3,now(),now()+interval '1 hour')",[pulseId,a,h3Cells[3]]);
    assert.equal((await runtime.query('SELECT location_h3_r7 FROM pulse_check_ins WHERE id=$1',[pulseId])).rows[0].location_h3_r7,h3Cells[3]);
    await expectedFailure(runtime,'UPDATE pulse_check_ins SET deleted_at=now() WHERE id=$1','42501',[pulseId]);
    await runtime.query("INSERT INTO challenge_progress(user_id,challenge_id,progress) VALUES($1,'qa-fixture',1) ON CONFLICT(user_id,challenge_id,day) DO UPDATE SET progress=challenge_progress.progress+1",[a]);
    await runtime.query("INSERT INTO xp_events(user_id,reason,amount,dedupe_key) VALUES($1,'alert.posted',10,'qa-fixture') ON CONFLICT(user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING",[a]);
    await runtime.query('INSERT INTO user_gamification(user_id,total_xp) VALUES($1,10) ON CONFLICT(user_id) DO UPDATE SET total_xp=excluded.total_xp',[a]);
    assert.equal((await runtime.query('SELECT total_xp FROM user_gamification WHERE user_id=$1',[a])).rows[0].total_xp,10);
    // These are DB query-shape fixtures, not endpoint authorization tests.
    return 'chat-location, event-review, map, social, marketplace, pulse, challenges and gamification SQL fixtures passed';
  });
}

async function exerciseAnalytics(owner,runtime) {
  const hash=createHash('sha256').update(randomUUID()).digest('hex');
  const user=await transaction(runtime,async()=>{
    const u=await fixtureUser(runtime,'analytics');
    await runtime.query('INSERT INTO analytics_subjects(user_id,subject_hash) VALUES ($1,$2)',[u,hash]);
    const {rows:[row]}=await runtime.query("INSERT INTO analytics_events(subject_hash,event_name,properties) VALUES ($1,'app.session_started','{}') RETURNING id",[hash]);
    assert.ok(Number(row.id)>0);
    assert.equal((await runtime.query('DELETE FROM analytics_subjects WHERE user_id=$1',[u])).rowCount,1);
    await expectedFailure(runtime,'SELECT id FROM analytics_external_deletion_requests','42501');
    return u;
  },true);
  assert.equal((await owner.query('SELECT count(*)::int AS n FROM analytics_events WHERE subject_hash=$1',[hash])).rows[0].n,0);
  assert.deepEqual((await owner.query('SELECT provider,kind,status FROM analytics_external_deletion_requests WHERE subject_hash=$1',[hash])).rows,[{provider:'posthog',kind:'subject',status:'queued'}]);
  await owner.query('DELETE FROM analytics_external_deletion_requests WHERE subject_hash=$1',[hash]);
  await owner.query('DELETE FROM users WHERE id=$1',[user]);
}

async function exerciseDeletion(admin,owner,runtime,connect) {
  // A separate disposable identity models explicit privileged deletion. No grant
  // is added to the general runtime; the production endpoint is still blocked.
  const workerRole='nexus_qa_account_delete_probe';
  const password=randomBytes(32).toString('hex');
  await admin.query("CREATE ROLE nexus_qa_account_delete_probe LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");
  await admin.query('GRANT CONNECT ON DATABASE nexa_qa_bootstrap TO nexus_qa_account_delete_probe');
  await admin.query('GRANT USAGE ON SCHEMA public, extensions TO nexus_qa_account_delete_probe');
  await owner.query('GRANT SELECT(id), DELETE ON public.users TO nexus_qa_account_delete_probe');
  await owner.query('GRANT SELECT(participant_ids), DELETE ON public.conversations TO nexus_qa_account_delete_probe');
  await owner.query('GRANT INSERT(provider,kind,subject_hash) ON public.analytics_external_deletion_requests TO nexus_qa_account_delete_probe');
  const worker=connect(workerRole,password);
  await worker.connect();
  try {
    await identity(worker,workerRole);
    await worker.query('SET search_path TO pg_catalog,public,extensions');
    const hash=createHash('sha256').update(randomUUID()).digest('hex');
    const {a,b,dm,wave}=await transaction(runtime,async()=>{
      const a=await fixtureUser(runtime,'delete'), b=await fixtureUser(runtime,'peer');
      const dm=await fixtureDm(runtime,a,b);
      await runtime.query("INSERT INTO messages(conversation_id,sender_id,body) VALUES($1,$2,'QA deletion')",[dm,a]);
      await runtime.query("INSERT INTO chat_location_sessions(conversation_id,sharer_id,duration,last_lat,last_lng) VALUES($1,$2,'until_off',0,0)",[dm,a]);
      await runtime.query("INSERT INTO analytics_subjects(user_id,subject_hash) VALUES($1,$2)",[a,hash]);
      await runtime.query("INSERT INTO analytics_events(subject_hash,event_name) VALUES($1,'app.session_started')",[hash]);
      const {rows:[w]}=await runtime.query("INSERT INTO waves(from_user_id,to_user_id,context,conversation_id) VALUES($1,$2,'map',$3) RETURNING id",[a,b,dm]);
      return {a,b,dm,wave:w.id};
    },true);
    // Historical direct-delete probe: NO ACTION FK still rejects naive DELETE. Gate 2.3D uses the repaired application worker.
    await transaction(worker,async()=>{
      await expectedFailure(worker,'DELETE FROM conversations WHERE $1=ANY(participant_ids)','23503',[a]);
    });
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM conversations WHERE id=$1',[dm])).rows[0].n,1);
    // Fixture-only repair to test the remaining actual cascade, NOT a product fix.
    await owner.query('UPDATE waves SET conversation_id=NULL WHERE id=$1',[wave]);
    await transaction(worker,async()=>{
      assert.equal((await worker.query('DELETE FROM conversations WHERE $1=ANY(participant_ids)',[a])).rowCount,1);
      assert.equal((await worker.query('DELETE FROM users WHERE id=$1',[a])).rowCount,1);
    },true);
    for (const [table,col,value] of [['users','id',a],['conversations','id',dm],['messages','conversation_id',dm],['chat_location_sessions','conversation_id',dm],['conversation_members','conversation_id',dm],['analytics_subjects','user_id',a],['analytics_events','subject_hash',hash]]) {
      const result=await owner.query('SELECT count(*)::int AS n FROM '+relationSql(table)+' WHERE '+quote(col)+'=$1',[value]);
      assert.equal(result.rows[0].n,0,table);
    }
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM users WHERE id=$1',[b])).rows[0].n,1);
    assert.equal((await owner.query("SELECT count(*)::int AS n FROM analytics_external_deletion_requests WHERE subject_hash=$1 AND kind='subject'",[hash])).rows[0].n,1);
    await owner.query('DELETE FROM analytics_external_deletion_requests WHERE subject_hash=$1',[hash]);
    await owner.query('DELETE FROM users WHERE id=$1',[b]);
  } finally {
    await worker.end().catch(()=>undefined);
  }
}


// INF-08: verify the tracked forward migration; never reapply the archived patch here.
async function verifyInf08Functions(admin, owner, runtime) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL, '1');
  await identity(admin,'nexa_qa');
  await identity(owner,'nexus_staging_migrator');
  await identity(runtime,role);
  const names = ['clear_event_attendee_pulse_share_on_non_going',
    'enforce_event_review_update','g88_slugify','queue_posthog_subject_deletion',
    'sync_dm_conversation_members'];
  async function snapshot() {
    const { rows: routines } = await owner.query(
      "SELECT p.oid::text AS oid,p.proname AS name,p.proowner::regrole::text AS owner," +
      "p.proacl::text AS acl,p.proconfig AS config,p.prosecdef AS definer,p.provolatile AS volatility," +
      "p.proparallel AS parallel,p.proisstrict AS strict,p.proleakproof AS leakproof,p.prokind AS kind," +
      "p.procost AS cost,p.prorows AS rows,p.prolang::text AS language," +
      "pg_get_function_identity_arguments(p.oid) AS args,pg_get_function_result(p.oid) AS result," +
      "ARRAY(SELECT r.rolname::text FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','nexus_staging_api_login') AND has_function_privilege(r.oid,p.oid,'EXECUTE') ORDER BY r.rolname) AS api_execute," +
      "has_function_privilege($2,p.oid,'EXECUTE') AS runtime_execute," +
      "EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY($1::text[]) ORDER BY p.proname",
      [names,role]);
    const { rows: triggers } = await owner.query(
      "SELECT t.oid::text AS oid,t.tgfoid::text AS function_oid,t.tgenabled AS enabled,pg_get_triggerdef(t.oid) AS definition " +
      "FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY($1::text[]) AND NOT t.tgisinternal ORDER BY t.oid",[names]);
    assert.deepEqual(routines.map(r=>r.name),names);
    assert.equal(triggers.length,4);
    for(const r of routines) {
      assert.equal(r.owner,'nexus_staging_migrator');
      assert.equal(r.definer,false);
      assert.equal(r.public_execute,false);
      assert.deepEqual(r.api_execute,[]);
      assert.equal(r.runtime_execute,r.name==='g88_slugify');
    }
    return { routines,triggers };
  }
  const before=await snapshot();
  assert.ok(before.routines.every(r=>JSON.stringify(r.config)===JSON.stringify(['search_path=pg_catalog, pg_temp'])));
  const patch=readFileSync(join(__dirname,'..','migrations','0080_function_search_path_hardening.sql'),'utf8');
  assert.equal(createHash('sha256').update(patch).digest('hex'),'0b32f1cb0175ae28f2ea845427440a52d5f58267287000e091fbcd22624d751d');
  const {rows:[tracked]}=await owner.query("SELECT count(*)::int AS n FROM public.schema_migrations WHERE filename=$1",['0080_function_search_path_hardening.sql']);
  assert.equal(tracked.n,1);
  // A restricted ordinary caller does not need public or extensions on its
  // search_path when invoking the explicitly qualified slugify function.
  await transaction(runtime,async()=>{
    await runtime.query('SET LOCAL search_path TO pg_catalog, pg_temp');
    const {rows:[slug]}=await runtime.query("SELECT public.g88_slugify('  QA -- Test! ') AS slug,public.g88_slugify(NULL) AS empty");
    assert.deepEqual(slug,{slug:'qa-test',empty:''});
  });
  const final=await snapshot();
  assert.deepEqual(final.routines,before.routines);
  assert.deepEqual(final.triggers,before.triggers);
  return {
    gate:'INF-08',migrationCount:74,functionsPinned:5,triggerBindingsVerified:4,
    migrationTracked:true,ownerAclAttributesVerified:true,securityInvokerPreserved:true,apiExecuteDenied:true,
    slugifyRestrictedCallerPathVerified:true,patchSha256:createHash('sha256').update(patch).digest('hex'),
    disposition:'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION'
  };
}

async function verifyGate23c(admin,owner,runtime,connect) {
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL,'1');
  await identity(admin,'nexa_qa'); await identity(owner,'nexus_staging_migrator'); await identity(runtime,role);
  const {rows: [geo]}=await owner.query("SELECT n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='postgis'");
  assert.equal(geo.schema,'extensions');
  await admin.query('REVOKE TEMP ON DATABASE nexa_qa_bootstrap FROM PUBLIC');
  await admin.query('CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA vault; CREATE TABLE auth.users(id uuid); CREATE TABLE storage.objects(id uuid); CREATE TABLE vault.secrets(id uuid)');
  await admin.query('REVOKE USAGE ON SCHEMA extensions FROM nexus_staging_runtime');
  await transaction(runtime,async()=>{await expectedFailure(runtime,'SELECT extensions.ST_MakePoint(0,0)','42501');});
  await admin.query('GRANT USAGE ON SCHEMA extensions TO nexus_staging_runtime');
  assert.equal((await runtime.query('SHOW search_path')).rows[0].search_path,'pg_catalog, public, extensions');
  await applyManifest(owner);
  const inf08Evidence=await verifyInf08Functions(admin,owner,runtime);
  // Adapt archived Gate 2.3 provider ACL checks to the canonical fixture:
  // verify extension schema placement and API-role denial, without installing 0078.
  const { rows: extensionSchemas } = await owner.query("SELECT e.extname,n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname IN ('postgis','citext','pgcrypto') ORDER BY e.extname");
  assert.deepEqual(extensionSchemas, ['citext','pgcrypto','postgis'].map(extname => ({extname,nspname:'extensions'})));
  assert.equal((await runtime.query("SELECT 'QA'::citext = 'qa'::citext AS equal")).rows[0].equal,true);
  assert.equal((await runtime.query("SELECT ST_DWithin(ST_SetSRID(ST_MakePoint(0,0),4326)::geography,ST_SetSRID(ST_MakePoint(0,0),4326)::geography,1) AS nearby")).rows[0].nearby,true);
  const { rows: routineAcl } = await owner.query(`
    SELECT p.proname, p.prosecdef, p.proowner=current_user::regrole AS owner_ok,
      EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role')
        AND has_function_privilege(r.oid,p.oid,'EXECUTE')) AS api_execute,
      EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a
        WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('g88_slugify','enforce_event_review_update',
      'clear_event_attendee_pulse_share_on_non_going','queue_posthog_subject_deletion','sync_dm_conversation_members')
  `);
  assert.equal(routineAcl.length,5);
  for (const routine of routineAcl) {
    assert.equal(routine.prosecdef,false);
    assert.equal(routine.owner_ok,true);
    assert.equal(routine.api_execute,false);
    assert.equal(routine.public_execute,false);
  }
  const { rows: [apiSequence] } = await owner.query("SELECT EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role') AND has_sequence_privilege(r.oid,'public.analytics_events_id_seq','USAGE,SELECT,UPDATE')) AS access");
  assert.equal(apiSequence.access,false);
  const columns=await verifyCatalog(owner);
  const deniedStatements = [
    'SELECT filename FROM public.schema_migrations',
    'UPDATE public.schema_migrations SET filename=filename WHERE false',
    'DELETE FROM public.users WHERE false','DELETE FROM public.conversations WHERE false',
    'SELECT stripe_subscription_id FROM public.users',
    'UPDATE public.users SET id=id WHERE false',
    'UPDATE public.users SET email=email WHERE false',
    'UPDATE public.users SET deleted_at=NOW() WHERE false',
    'INSERT INTO public.users(id) VALUES(gen_random_uuid())',
    'SELECT updated_at FROM public.user_id_verifications',
    'UPDATE public.user_id_verifications SET selfie_url=selfie_url WHERE false',
    'UPDATE public.user_id_verifications SET face_similarity=0 WHERE false',
    'INSERT INTO public.user_id_verifications(id) VALUES(gen_random_uuid())',
    'INSERT INTO public.user_id_verifications(reviewed_by) VALUES(NULL)',
    'SELECT review_note FROM public.content_abuse_reports',
    'UPDATE public.content_abuse_reports SET reporter_id=reporter_id WHERE false',
    'UPDATE public.content_abuse_reports SET target_id=target_id WHERE false',
    'INSERT INTO public.content_abuse_reports(status) VALUES(\'reviewed\')',
    'SELECT created_at FROM public.refresh_tokens',
    'UPDATE public.refresh_tokens SET token_hash=token_hash WHERE false',
    'UPDATE public.refresh_tokens SET auth_version=0 WHERE false',
    'INSERT INTO public.refresh_tokens(id) VALUES(gen_random_uuid())',
    'CREATE TABLE public.qa_forbidden_probe(id integer)','CREATE TABLE extensions.qa_forbidden_probe(id integer)',
    'CREATE TEMP TABLE qa_forbidden_probe(id integer)','TRUNCATE public.messages',
    'ALTER TABLE public.users ADD COLUMN qa_forbidden integer',
    'SET ROLE nexus_staging_migrator','SET ROLE nexa_qa',
    'SELECT id FROM auth.users','SELECT id FROM storage.objects','SELECT id FROM vault.secrets',
    "SELECT setval('public.analytics_events_id_seq', 1)",
    'SELECT public.g88_slugify(null::text) FROM public.schema_migrations'
  ];
  await transaction(runtime,async()=>{
    for(const sql of deniedStatements) await expectedFailure(runtime,sql,'42501');
    assert.equal((await runtime.query("SELECT public.g88_slugify('QA Test') AS slug")).rows[0].slug,'qa-test');
  });
  const domainChecks=await exerciseDomain(runtime);
  await exerciseAnalytics(owner,runtime);
  await exerciseDeletion(admin,owner,runtime,connect);
  process.stdout.write(JSON.stringify({...inf08Evidence,existingDomainAndAnalyticsRegressionPassed:true},null,2)+'\n');
  const worlds=await import('../../../packages/shared/src/worlds.ts');
  assert.deepEqual([...worlds.WORLD_IDS],['nexus','noir','profiler','pathfinder','nocturne','diplomat','architect','bazaar','vanguard','sanctuary']);
  assert.equal(worlds.WORLD_DEFINITIONS.nexus.status,'available');
  assert.ok(worlds.WORLD_IDS.filter(x=>x!=='nexus').every(x=>worlds.WORLD_DEFINITIONS[x].status==='preview'));
  assert.ok(worlds.WORLD_IDS.every(x=>!worlds.isWorldEnabled(x,{manyWorldsEnabled:false,enabledWorlds:[x]})));
  process.stdout.write(JSON.stringify({
    gate:'2.3C',reviewSource:review.sourceCommit, migrationFilesByteMatched:74,
    relationAclChecks:63,columnPrivilegeChecks:columns, applicationTriggers:4,
    sequenceUsageVerified:true, providerExtensionSchemasVerified:true, providerRoutineAclChecks:5, apiSequenceAccessDenied:true, domainFixtureCoverage:domainChecks, negativeSqlChecks:deniedStatements.length, termsNegativeSqlChecks:3,
    analyticsQueueCascade:true, accountDeletionWaveFkBlockerReproduced:true,
    accountDeletionFixtureCascade:true, worldRegistryCount:10,
    disposition:'DISPOSABLE_SQL_REHEARSAL_ONLY_NO_REMOTE_AUTHORIZATION',
    open:['full backend endpoint/device flows','column narrowing for baseline ACLs','moderation identity split','account deletion source repair','provider TLS and Data API','remote staging runtime LOGIN']
  },null,2)+'\n');
}
module.exports={verifyMigrationBytes,verifyGate23c,exerciseDomain,exerciseAnalytics};
