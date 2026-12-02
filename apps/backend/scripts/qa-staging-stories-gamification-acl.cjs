'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function verifyFixture(client, role) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL, '1');
  assert.equal(client.connectionParameters.host, '127.0.0.1');
  assert.equal(client.connectionParameters.port, 5432);
  const { rows: [row] } = await client.query(
    'SELECT current_database() AS db, current_user::text AS effective, session_user::text AS login');
  assert.deepEqual(row, { db:'nexa_qa_bootstrap', effective:role, login:role });
}

async function fixtureUser(runtime) {
  const {rows:[row]} = await runtime.query(
    "INSERT INTO public.users(email,password_hash,display_name,visibility,date_of_birth) VALUES ($1,'qa-fixture','QA','private','1990-01-01') RETURNING id",
    ['qa-'+randomUUID()+'@example.invalid']);
  return row.id;
}

async function verifyStories(runtime, a, b) {
  const {rows:[story]}=await runtime.query(`
    INSERT INTO public.stories(author_id,media_url,media_type,location,
      location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,
      location_h3_r8,location_h3_r9,location_h3_r10,approx_lat,approx_lng,expires_at)
    VALUES ($1,'https://example.invalid/fixture.jpg','image',ST_SetSRID(ST_MakePoint(0,0),4326)::geography,
      'qa4','qa5','qa6','qa7','qa8','qa9','qa10',0,0,NOW()+INTERVAL '1 day')
    RETURNING id`,[a]);
  const receipt='INSERT INTO public.story_views(story_id,viewer_id) VALUES ($1,$2) ON CONFLICT DO NOTHING';
  assert.equal((await runtime.query(receipt,[story.id,b])).rowCount,1);
  assert.equal((await runtime.query(receipt,[story.id,b])).rowCount,0);
  await runtime.query('UPDATE public.stories SET view_count=view_count+1 WHERE id=$1',[story.id]);
  await runtime.query("INSERT INTO public.story_reactions(story_id,user_id,kind) VALUES ($1,$2,'heart')",[story.id,b]);
  await runtime.query('UPDATE public.stories SET reaction_count=reaction_count+1 WHERE id=$1',[story.id]);
  await runtime.query("UPDATE public.story_reactions SET kind='wave',created_at=NOW() WHERE story_id=$1 AND user_id=$2",[story.id,b]);
  const {rows:[state]}=await runtime.query(`
    SELECT s.view_count,s.reaction_count,r.kind,ST_X(s.location::geometry)=s.approx_lng
      AND ST_Y(s.location::geometry)=s.approx_lat AS coarse
    FROM public.stories s JOIN public.story_reactions r ON r.story_id=s.id WHERE s.id=$1`,[story.id]);
  assert.deepEqual(state,{view_count:1,reaction_count:1,kind:'wave',coarse:true});
  await runtime.query("INSERT INTO public.user_strikes(user_id,reason,weight) VALUES ($1,'story_rate_limit',1)",[a]);
  assert.equal((await runtime.query('SELECT SUM(weight)::int AS points FROM public.user_strikes WHERE user_id=$1',[a])).rows[0].points,1);
  await runtime.query("UPDATE public.users SET story_suspended_until=NOW()+INTERVAL '7 days' WHERE id=$1",[a]);
  assert.equal((await runtime.query('SELECT story_suspended_until > NOW() AS suspended FROM public.users WHERE id=$1',[a])).rows[0].suspended,true);
  const {rows:[report]}=await runtime.query("INSERT INTO public.content_abuse_reports(reporter_id,target_type,target_id,reason) VALUES ($1,'story',$2,'spam') RETURNING id",[b,story.id]);
  await runtime.query('UPDATE public.stories SET deleted_at=COALESCE(deleted_at,clock_timestamp()) WHERE id=$1',[story.id]);
  await runtime.query("UPDATE public.content_abuse_reports SET status='hidden',reviewed_at=clock_timestamp() WHERE id=$1",[report.id]);
  assert.equal((await runtime.query('SELECT id FROM public.stories WHERE id=$1 AND deleted_at IS NOT NULL',[story.id])).rowCount,1);
  assert.equal((await runtime.query('SELECT id FROM public.stories WHERE id=$1 AND deleted_at IS NULL',[story.id])).rowCount,0);
  assert.equal((await runtime.query('SELECT status FROM public.content_abuse_reports WHERE id=$1',[report.id])).rows[0].status,'hidden');
  const expired=await runtime.query(`INSERT INTO public.stories(author_id,media_url,media_type,location,
    location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,location_h3_r8,location_h3_r9,location_h3_r10,approx_lat,approx_lng,expires_at)
    VALUES ($1,'https://example.invalid/expired.jpg','image',ST_SetSRID(ST_MakePoint(0,0),4326)::geography,
    'qa4','qa5','qa6','qa7','qa8','qa9','qa10',0,0,NOW()-INTERVAL '1 hour') RETURNING id`,[a]);
  assert.equal((await runtime.query('UPDATE public.stories SET deleted_at=NOW() WHERE id=$1 AND expires_at<=NOW() AND deleted_at IS NULL',[expired.rows[0].id])).rowCount,1);
}

async function verifyXp(runtime,a) {
  const award="INSERT INTO public.xp_events(user_id,reason,amount,dedupe_key) VALUES ($1,'wave.reciprocated',100,$2) ON CONFLICT(user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id";
  const key=randomUUID();
  assert.equal((await runtime.query(award,[a,key])).rowCount,1);
  assert.equal((await runtime.query(award,[a,key])).rowCount,0);
  const upsert=`INSERT INTO public.user_gamification(user_id,total_xp,spendable_xp,level)
    VALUES ($1,$2,$2,1) ON CONFLICT(user_id) DO UPDATE SET
    total_xp=user_gamification.total_xp+EXCLUDED.total_xp,spendable_xp=user_gamification.spendable_xp+EXCLUDED.spendable_xp`;
  await runtime.query(upsert,[a,100]);
  const secondKey=randomUUID();
  assert.equal((await runtime.query("INSERT INTO public.xp_events(user_id,reason,amount,dedupe_key) VALUES ($1,'wave.reciprocated',10,$2) RETURNING id",[a,secondKey])).rowCount,1);
  await runtime.query(upsert,[a,10]);
  assert.deepEqual((await runtime.query('SELECT total_xp,spendable_xp FROM public.user_gamification WHERE user_id=$1',[a])).rows[0],{total_xp:110,spendable_xp:110});
  assert.equal((await runtime.query('SELECT SUM(amount)::int AS xp FROM public.xp_events WHERE user_id=$1',[a])).rows[0].xp,110);
}

async function verifyGiftsAndWaves(runtime,a,b) {
  const {rows:[gift]}=await runtime.query("SELECT id,cost_xp FROM public.gift_catalog WHERE id='rose' AND active=true");
  assert.ok(gift.cost_xp>0);
  const {rows:[before]}=await runtime.query('SELECT total_xp,spendable_xp FROM public.user_gamification WHERE user_id=$1 FOR UPDATE',[a]);
  assert.equal((await runtime.query('UPDATE public.user_gamification SET spendable_xp=spendable_xp-$2 WHERE user_id=$1 AND spendable_xp >= $2',[a,gift.cost_xp])).rowCount,1);
  const {rows:[sent]}=await runtime.query('INSERT INTO public.gifts(sender_id,recipient_id,gift_id,cost_xp) VALUES ($1,$2,$3,$4) RETURNING id',[a,b,gift.id,gift.cost_xp]);
  assert.equal((await runtime.query('UPDATE public.gifts SET seen_at=NOW() WHERE id=$1 AND recipient_id=$2 AND seen_at IS NULL',[sent.id,b])).rowCount,1);
  assert.equal((await runtime.query('UPDATE public.gifts SET seen_at=NOW() WHERE id=$1 AND recipient_id=$2 AND seen_at IS NULL',[sent.id,b])).rowCount,0);
  const {rows:[after]}=await runtime.query('SELECT total_xp,spendable_xp FROM public.user_gamification WHERE user_id=$1',[a]);
  assert.deepEqual(after,{total_xp:before.total_xp,spendable_xp:before.spendable_xp-gift.cost_xp});
  const {rows:[wave]}=await runtime.query("INSERT INTO public.waves(from_user_id,to_user_id,context) VALUES ($1,$2,'map') RETURNING id",[a,b]);
  assert.equal((await runtime.query('UPDATE public.waves SET responded_at=NOW() WHERE id=$1 AND responded_at IS NULL',[wave.id])).rowCount,1);
  assert.equal((await runtime.query('SELECT id FROM public.waves WHERE id=$1 AND responded_at IS NOT NULL',[wave.id])).rowCount,1);
}

async function verifyChallenge(runtime,a) {
  const key='qa-'+randomUUID();
  const advance=`INSERT INTO public.challenge_progress(user_id,challenge_id,day,progress)
    VALUES ($1,$2,CURRENT_DATE,1) ON CONFLICT(user_id,challenge_id,day)
    DO UPDATE SET progress=challenge_progress.progress+1 RETURNING progress`;
  assert.equal((await runtime.query(advance,[a,key])).rows[0].progress,1);
  assert.equal((await runtime.query(advance,[a,key])).rows[0].progress,2);
  assert.equal((await runtime.query('UPDATE public.challenge_progress SET completed_at=NOW() WHERE user_id=$1 AND challenge_id=$2 AND completed_at IS NULL',[a,key])).rowCount,1);
  assert.equal((await runtime.query('UPDATE public.challenge_progress SET completed_at=NOW() WHERE user_id=$1 AND challenge_id=$2 AND completed_at IS NULL',[a,key])).rowCount,0);
  const unlock='INSERT INTO public.user_achievements(user_id,achievement_id,unlocked_value) VALUES ($1,$2,2) ON CONFLICT DO NOTHING';
  assert.equal((await runtime.query(unlock,[a,key])).rowCount,1);
  assert.equal((await runtime.query(unlock,[a,key])).rowCount,0);
}

async function verifyBoundary(owner,runtime) {
  for(const sql of [
    'DELETE FROM public.stories WHERE false','TRUNCATE public.stories',
    'DELETE FROM public.story_views WHERE false','UPDATE public.story_views SET viewed_at=NOW() WHERE false',
    'DELETE FROM public.story_reactions WHERE false','UPDATE public.user_strikes SET weight=1 WHERE false',
    'DELETE FROM public.user_strikes WHERE false','UPDATE public.xp_events SET amount=1 WHERE false',
    'DELETE FROM public.xp_events WHERE false','UPDATE public.gift_catalog SET cost_xp=1 WHERE false',
    'INSERT INTO public.gift_catalog(id,label,emoji,cost_xp) VALUES (\'qa\',\'qa\',\'qa\',1)',
    'DELETE FROM public.gifts WHERE false','DELETE FROM public.waves WHERE false',
    'DELETE FROM public.challenge_progress WHERE false','UPDATE public.user_achievements SET unlocked_value=1 WHERE false',
    'DELETE FROM public.users WHERE false','SET ROLE nexus_staging_migrator',
    'DELETE FROM public.user_achievements WHERE false',
    'SELECT filename FROM public.schema_migrations',
  ]) await assert.rejects(runtime.query(sql),{code:'42501'});
  const {rows:[acl]}=await owner.query(`
    SELECT count(*)::int AS unexpected FROM pg_roles r CROSS JOIN pg_class c
    WHERE r.rolname IN ('anon','authenticated','service_role')
      AND c.relnamespace='public'::regnamespace
      AND c.relname IN ('stories','story_views','story_reactions','user_strikes','waves','gift_catalog','gifts','xp_events','user_gamification','challenge_progress','user_achievements')
      AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))`);
  assert.equal(acl.unexpected,0);
}

async function verifyStoriesGamificationAcl(owner,runtime) {
  await verifyFixture(owner,'nexus_staging_migrator');
  await verifyFixture(runtime,'nexus_staging_runtime');
  for(const sql of [
    'SELECT id FROM public.stories LIMIT 0','SELECT story_id FROM public.story_views LIMIT 0',
    'SELECT story_id FROM public.story_reactions LIMIT 0','SELECT id FROM public.gift_catalog LIMIT 0',
    'SELECT id FROM public.xp_events LIMIT 0','SELECT user_id FROM public.challenge_progress LIMIT 0',
    'UPDATE public.waves SET responded_at=NOW() WHERE false',
    'UPDATE public.gifts SET seen_at=NOW() WHERE false',
    'UPDATE public.user_gamification SET total_xp=0 WHERE false',
  ]) await assert.rejects(runtime.query(sql),{code:'42501'});
  await owner.query(`
    GRANT SELECT, INSERT, UPDATE ON public.stories,public.story_reactions,public.challenge_progress TO nexus_staging_runtime;
    GRANT SELECT, INSERT ON public.story_views,public.xp_events TO nexus_staging_runtime;
    GRANT SELECT ON public.gift_catalog TO nexus_staging_runtime;
    GRANT INSERT ON public.user_strikes,public.user_achievements TO nexus_staging_runtime;
    GRANT INSERT, UPDATE ON public.waves,public.gifts,public.user_gamification TO nexus_staging_runtime;
  `);
  await runtime.query('BEGIN');
  try {
    const a=await fixtureUser(runtime);
    const b=await fixtureUser(runtime);
    await verifyStories(runtime,a,b);
    await verifyXp(runtime,a);
    await verifyGiftsAndWaves(runtime,a,b);
    await verifyChallenge(runtime,a);
  } finally { await runtime.query('ROLLBACK'); }
  await verifyBoundary(owner,runtime);
  process.stdout.write(JSON.stringify({
    storiesModeration:true,storyViewsReactions:true,storyExpiry:true,xpDedupe:true,xpSummary:true,
    giftWalletLifecycle:true,waveLifecycle:true,challengeCompletion:true,achievementDedupe:true,
    deniedBeforeGrant:9,negativeRuntimeChecks:19,apiRoleGrantsDenied:true,
    disposition:'DISPOSABLE_BC_ACL_CANDIDATE_ONLY',
  })+'\n');
}
module.exports={verifyStoriesGamificationAcl};
