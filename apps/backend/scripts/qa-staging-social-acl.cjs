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
  assert.deepEqual(row, { db: 'nexa_qa_bootstrap', effective: role, login: role });
}

async function fixtureUser(runtime) {
  const { rows: [row] } = await runtime.query(
    "INSERT INTO public.users(email,password_hash,display_name,visibility,date_of_birth) VALUES ($1,'qa-fixture','QA','private','1990-01-01') RETURNING id",
    ['qa-'+randomUUID()+'@example.invalid']);
  return row.id;
}

async function verifyStories(runtime, a, b) {
  const { rows: [story] } = await runtime.query(`
    INSERT INTO public.stories(author_id,media_url,media_type,location,
      location_h3_r4,location_h3_r5,location_h3_r6,location_h3_r7,
      location_h3_r8,location_h3_r9,location_h3_r10,approx_lat,approx_lng,expires_at)
    VALUES ($1,'https://example.invalid/fixture.jpg','image',
      ST_SetSRID(ST_MakePoint(0,0),4326)::geography,
      'qa4','qa5','qa6','qa7','qa8','qa9','qa10',0,0,NOW()+INTERVAL '24 hours')
    RETURNING id`,[a]);
  const view = `INSERT INTO public.story_views(story_id,viewer_id)
    VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING story_id`;
  assert.equal((await runtime.query(view,[story.id,b])).rowCount,1);
  assert.equal((await runtime.query(view,[story.id,b])).rowCount,0);
  await runtime.query('UPDATE public.stories SET view_count=view_count+1 WHERE id=$1',[story.id]);
  await runtime.query("INSERT INTO public.story_reactions(story_id,user_id,kind) VALUES ($1,$2,'heart')",[story.id,b]);
  await runtime.query('UPDATE public.stories SET reaction_count=reaction_count+1 WHERE id=$1',[story.id]);
  await runtime.query("UPDATE public.story_reactions SET kind='wave',created_at=NOW() WHERE story_id=$1 AND user_id=$2",[story.id,b]);
  const { rows:[counts] }=await runtime.query('SELECT view_count,reaction_count,ST_X(location::geometry) AS lng,ST_Y(location::geometry) AS lat FROM public.stories WHERE id=$1',[story.id]);
  assert.deepEqual(counts,{view_count:1,reaction_count:1,lng:0,lat:0});
  assert.equal((await runtime.query("SELECT kind FROM public.story_reactions WHERE story_id=$1 AND user_id=$2",[story.id,b])).rows[0].kind,'wave');
  await runtime.query("INSERT INTO public.user_strikes(user_id,reason,weight) VALUES ($1,'story_gate',1)",[a]);
  assert.equal((await runtime.query('SELECT SUM(weight)::int AS total FROM public.user_strikes WHERE user_id=$1',[a])).rows[0].total,1);
  await runtime.query("UPDATE public.stories SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[story.id]);
  assert.equal((await runtime.query('UPDATE public.stories SET deleted_at=NOW() WHERE expires_at<=NOW() AND deleted_at IS NULL AND id=$1 RETURNING id',[story.id])).rowCount,1);
  assert.equal((await runtime.query('SELECT id FROM public.stories WHERE id=$1 AND deleted_at IS NULL',[story.id])).rowCount,0);
}

async function verifyXp(runtime,a) {
  const award = `INSERT INTO public.xp_events(user_id,reason,amount,dedupe_key)
    VALUES ($1,'wave.reciprocated',100,$2)
    ON CONFLICT(user_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING id`;
  const key=randomUUID();
  assert.equal((await runtime.query(award,[a,key])).rowCount,1);
  assert.equal((await runtime.query(award,[a,key])).rowCount,0);
  const summary=`INSERT INTO public.user_gamification(user_id,total_xp,spendable_xp,level)
    VALUES ($1,100,100,1) ON CONFLICT(user_id) DO UPDATE SET
    total_xp=user_gamification.total_xp+EXCLUDED.total_xp,
    spendable_xp=user_gamification.spendable_xp+EXCLUDED.spendable_xp`;
  await runtime.query(summary,[a]);
  const achievement=`INSERT INTO public.user_achievements(user_id,achievement_id,unlocked_value)
    VALUES ($1,'qa-achievement',1) ON CONFLICT DO NOTHING RETURNING achievement_id`;
  assert.equal((await runtime.query(achievement,[a])).rowCount,1);
  assert.equal((await runtime.query(achievement,[a])).rowCount,0);
  await runtime.query(`INSERT INTO public.challenge_progress(user_id,challenge_id,day,progress)
    VALUES ($1,'qa-challenge',CURRENT_DATE,1) ON CONFLICT(user_id,challenge_id,day)
    DO UPDATE SET progress=challenge_progress.progress+1`,[a]);
  assert.equal((await runtime.query("UPDATE public.challenge_progress SET completed_at=NOW() WHERE user_id=$1 AND challenge_id='qa-challenge' AND completed_at IS NULL RETURNING challenge_id",[a])).rowCount,1);
  assert.equal((await runtime.query("UPDATE public.challenge_progress SET completed_at=NOW() WHERE user_id=$1 AND challenge_id='qa-challenge' AND completed_at IS NULL RETURNING challenge_id",[a])).rowCount,0);
}

async function verifyGiftsAndWaves(runtime,a,b) {
  const {rows:[gift]}=await runtime.query("SELECT id,cost_xp FROM public.gift_catalog WHERE id='rose' AND active");
  assert.ok(gift);
  const {rows:[wallet]}=await runtime.query('SELECT spendable_xp FROM public.user_gamification WHERE user_id=$1 FOR UPDATE',[a]);
  assert.ok(wallet.spendable_xp>=gift.cost_xp);
  assert.equal((await runtime.query('UPDATE public.user_gamification SET spendable_xp=spendable_xp-$2 WHERE user_id=$1 AND spendable_xp >= $2',[a,gift.cost_xp])).rowCount,1);
  const {rows:[sent]}=await runtime.query('INSERT INTO public.gifts(sender_id,recipient_id,gift_id,cost_xp) VALUES ($1,$2,$3,$4) RETURNING id',[a,b,gift.id,gift.cost_xp]);
  assert.equal((await runtime.query('UPDATE public.gifts SET seen_at=NOW() WHERE id=$1 AND recipient_id=$2 AND seen_at IS NULL',[sent.id,b])).rowCount,1);
  const {rows:[after]}=await runtime.query('SELECT total_xp,spendable_xp FROM public.user_gamification WHERE user_id=$1',[a]);
  assert.deepEqual(after,{total_xp:100,spendable_xp:100-gift.cost_xp});
  const {rows:[wave]}=await runtime.query("INSERT INTO public.waves(from_user_id,to_user_id,context) VALUES ($1,$2,'map') RETURNING id",[a,b]);
  assert.equal((await runtime.query('UPDATE public.waves SET responded_at=NOW() WHERE id=$1 AND responded_at IS NULL',[wave.id])).rowCount,1);
}

async function verifySocialAcl(owner,runtime) {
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
  } finally { await runtime.query('ROLLBACK'); }
  for(const sql of [
    'DELETE FROM public.stories WHERE false','TRUNCATE public.stories',
    'DELETE FROM public.story_views WHERE false','DELETE FROM public.story_reactions WHERE false',
    'UPDATE public.xp_events SET amount=1 WHERE false','DELETE FROM public.xp_events WHERE false',
    'UPDATE public.gift_catalog SET cost_xp=1 WHERE false','DELETE FROM public.gifts WHERE false',
    'DELETE FROM public.waves WHERE false','UPDATE public.user_strikes SET weight=1 WHERE false',
    'DELETE FROM public.user_achievements WHERE false','SELECT filename FROM public.schema_migrations',
    'SET ROLE nexus_staging_migrator',
  ]) await assert.rejects(runtime.query(sql),{code:'42501'});
  const {rows:[acl]}=await owner.query(`
    SELECT count(*)::int AS unexpected FROM pg_roles r CROSS JOIN pg_class c
    WHERE r.rolname IN ('anon','authenticated','service_role')
    AND c.relnamespace='public'::regnamespace
    AND c.relname IN ('stories','story_views','story_reactions','user_strikes','waves',
      'gift_catalog','gifts','xp_events','user_gamification','challenge_progress','user_achievements')
    AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))`);
  assert.equal(acl.unexpected,0);
  process.stdout.write(JSON.stringify({storyLifecycle:true,storyViewIdempotence:true,storyReactionUpdate:true,
    moderationStrike:true,xpDeduplication:true,achievementIdempotence:true,challengeCompletion:true,
    giftWalletDebit:true,waveResponse:true,deniedBeforeGrant:9,negativeRuntimeChecks:13,apiRoleGrantsDenied:true,
    disposition:'SCOPED_SOCIAL_ACL_CANDIDATE_NOT_FULL_RUNTIME_SIGNOFF'})+'\n');
}
module.exports={verifySocialAcl};
