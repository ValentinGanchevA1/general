import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type Redis from 'ioredis';
import type { DiscoveryResponse } from '@g88/shared';
import { DiscoveryService } from './discovery.service';
import { DiscoveryEntityResolver } from './discovery-entity-resolver.service';
import { FriendsService } from '../friends/friends.service';
import type { FriendsNotifyService } from '../friends/friends-notify.service';
import type { BlocksService } from '../blocks/blocks.service';
import type { PresenceService } from '../presence/presence.service';

jest.mock('@g88/shared', () => ({
  ...jest.requireActual('@g88/shared'),
  h3ResolutionForZoom: () => 8,
  isEntityZoom: () => true,
  cellsForViewport: () => ['qa-cell'],
}));

const suite = process.env.NEXUS_DISPOSABLE_FRIENDS_PRESENCE === '1' ? describe : describe.skip;
function disposableUrl(): string {
  const value = process.env.NEXUS_DISPOSABLE_DATABASE_URL;
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL !== '1' || !value) {
    throw new Error('Map privacy regression requires disposable GitHub CI');
  }
  const url = new URL(value);
  if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || url.port !== '5432'
      || url.username !== 'nexa_qa' || url.pathname !== '/nexa_qa_bootstrap' || !url.password || url.search || url.hash) {
    throw new Error('Unexpected disposable DB target');
  }
  return value;
}

suite('Map privacy against real disposable PostgreSQL/PostGIS', () => {
  const schema = 'qa_map_privacy_' + randomUUID().replaceAll('-', '');
  const viewer = '22222222-2222-4222-8222-222222222222';
  const peer = '11111111-1111-4111-8111-111111111111';
  const unaffected = '33333333-3333-4333-8333-333333333333';
  let db: DataSource;
  let created = false;
  let discovery: DiscoveryService;
  let resolver: DiscoveryEntityResolver;
  const online = jest.fn<Promise<Set<string>>, [string[]]>();
  const lastSeenMap = jest.fn<Promise<Map<string, string>>, [string[]]>();
  const redis = { set: jest.fn().mockResolvedValue('OK'), get: jest.fn().mockResolvedValue(null) } as unknown as Redis;
  const viewport = { sw: { lat: 1, lng: 1 }, ne: { lat: 1.05, lng: 1.05 } };
  const request = (friendsOnly = false) => discovery.nearby({ viewport, zoom: 16, requesterId: viewer,
    kinds: ['user'], rankBy: 'distance', friendsOnly });
  const point = (response: DiscoveryResponse, id: string) => response.points.find(p => p.kind === 'user' && p.id === id);

  beforeAll(async () => {
    db = await new DataSource({ type: 'postgres', url: disposableUrl(), entities: [],
      extra: { options: '-c search_path=' + schema + ',extensions -c statement_timeout=5000' } }).initialize();
    await db.query('CREATE SCHEMA ' + schema);
    created = true;
    const [active] = await db.query<Array<{ name: string }>>('SELECT current_schema() AS name');
    if (active?.name !== schema) throw new Error('Isolated schema is not active');
    // All application relations are local to this uniquely named schema.
    // qa-staging-role-rehearsal installs PostGIS in extensions, not public.
    // Reuse it without changing extension ownership or creating an extension.
    const [geometry] = await db.query<Array<{ available: boolean }>>(
      "SELECT to_regtype('extensions.geometry') IS NOT NULL AND to_regtype('geometry') = to_regtype('extensions.geometry') AS available",
    );
    if (geometry?.available !== true) throw new Error('Expected rehearsal PostGIS in extensions search_path');
    await db.query(`
      CREATE TABLE users (
        id uuid PRIMARY KEY,
        deleted_at timestamptz,
        visibility text NOT NULL DEFAULT 'public',
        friends_see_online_status boolean,
        open_to_dating boolean NOT NULL DEFAULT false,
        gender text,
        seeking_genders text[],
        location geometry(Point,4326) NOT NULL,
        location_h3_r8 text NOT NULL DEFAULT 'qa-cell'
      );
      CREATE TABLE friendships (
        user_low_id uuid NOT NULL, user_high_id uuid NOT NULL,
        PRIMARY KEY(user_low_id,user_high_id)
      );
      CREATE TABLE user_blocks (blocker_id uuid NOT NULL, blocked_id uuid NOT NULL, PRIMARY KEY(blocker_id,blocked_id));
      CREATE TABLE qa_entities (
        id uuid PRIMARY KEY,
        kind text NOT NULL,
        location geometry(Point,4326) NOT NULL,
        location_h3_r8 text NOT NULL DEFAULT 'qa-cell',
        visibility text NOT NULL DEFAULT 'public',
        meta jsonb NOT NULL
      );
      CREATE VIEW v_discoverable_entity AS
        SELECT id, 'user'::text AS kind, location, location_h3_r8, visibility,
               jsonb_build_object('displayName','QA','verification','email') AS meta
          FROM users WHERE deleted_at IS NULL
        UNION ALL
        SELECT id,kind,location,location_h3_r8,visibility,meta FROM qa_entities
    `);
    const presence = { whichAreOnline: online, lastSeenMap } as unknown as PresenceService;
    const friends = new FriendsService(db, {} as BlocksService, presence, {} as FriendsNotifyService);
    discovery = new DiscoveryService(db, presence, friends, redis);
    resolver = new DiscoveryEntityResolver(db, presence, friends);
  }, 30_000);

  afterAll(async () => {
    if (!db?.isInitialized) return;
    try { if (created) await db.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await db.destroy(); }
  });

  beforeEach(async () => {
    online.mockReset().mockImplementation(async ids => new Set(ids));
    lastSeenMap.mockReset().mockImplementation(async ids => new Map(ids.map(id => [id, '2026-10-25T12:00:00.000Z'])));
    await db.query('TRUNCATE qa_entities, user_blocks, friendships, users');
    await db.query('INSERT INTO users(id,friends_see_online_status,location) SELECT id,true,ST_SetSRID(ST_MakePoint(1.02,1.02),4326) FROM unnest($1::uuid[]) id', [[viewer,peer,unaffected]]);
    await db.query('INSERT INTO friendships VALUES ($1,$2),($2,$3)', [peer, viewer, unaffected]);
  });

  it.each([
    { label: 'opt-out', sql: 'UPDATE users SET friends_see_online_status=false WHERE id=$1', args: [peer], omit: false, friendsOnly: false },
    { label: 'unfriend', sql: 'DELETE FROM friendships WHERE user_low_id=$1 AND user_high_id=$2', args: [peer,viewer], omit: false, friendsOnly: false },
    { label: 'friends-only unfriend', sql: 'DELETE FROM friendships WHERE user_low_id=$1 AND user_high_id=$2', args: [peer,viewer], omit: true, friendsOnly: true },
    { label: 'block', sql: 'INSERT INTO user_blocks VALUES ($1,$2)', args: [peer,viewer], omit: true, friendsOnly: false },
    { label: 'reverse block', sql: 'INSERT INTO user_blocks VALUES ($1,$2)', args: [viewer,peer], omit: true, friendsOnly: false },
    { label: 'private', sql: "UPDATE users SET visibility='private' WHERE id=$1", args: [peer], omit: true, friendsOnly: false },
    { label: 'deleted peer', sql: 'UPDATE users SET deleted_at=NOW() WHERE id=$1', args: [peer], omit: true, friendsOnly: false },
    { label: 'deleted viewer', sql: 'UPDATE users SET deleted_at=NOW() WHERE id=$1', args: [viewer], omit: true, friendsOnly: false },
  ])('rechecks the actual map query after committed $label while presence is pending', async ({ label, sql, args, omit, friendsOnly }) => {
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    online.mockImplementationOnce(async ids => {
      entered();
      await resume;
      return new Set(ids);
    });
    const pending = request(friendsOnly);
    try {
      await Promise.race([started, pending.then(() => { throw new Error('Expected presence barrier'); })]);
      const writer = db.createQueryRunner();
      await writer.connect();
      try {
        await writer.startTransaction();
        await writer.query(sql, args);
        await writer.commitTransaction();
      } finally {
        if (writer.isTransactionActive) await writer.rollbackTransaction();
        await writer.release();
      }
    } finally { release(); }
    const result = await pending;
    if (omit) expect(point(result, peer)).toBeUndefined();
    else expect(point(result, peer)).toMatchObject({ meta: { online: false, lastSeenAt: null } });
    if (label === 'deleted viewer') expect(result.points).toEqual([]);
    else expect(point(result, unaffected)).toMatchObject({ meta: { online: true } });
  });

  it.each([
    { label: 'viewer opt-out', sql: 'UPDATE users SET open_to_dating=false WHERE id=$1', id: viewer },
    { label: 'candidate opt-out', sql: 'UPDATE users SET open_to_dating=false WHERE id=$1', id: peer },
    { label: 'viewer preference change', sql: "UPDATE users SET seeking_genders=ARRAY['male'] WHERE id=$1", id: viewer },
    { label: 'candidate preference change', sql: "UPDATE users SET seeking_genders=ARRAY['female'] WHERE id=$1", id: peer },
  ])('rechecks Dating consent and mutual preferences after $label during presence sampling', async ({ sql, id }) => {
    const originalEnabled = process.env.NEXUS_DATING_ENABLED;
    const originalApproved = process.env.NEXUS_DATING_RC1_APPROVED;
    process.env.NEXUS_DATING_ENABLED = 'true';
    process.env.NEXUS_DATING_RC1_APPROVED = 'true';
    try {
      for (const mode of ['rest', 'realtime'] as const) {
        await db.query("UPDATE users SET open_to_dating=true, gender='female', seeking_genders=ARRAY['male']");
        await db.query("UPDATE users SET gender='male', seeking_genders=ARRAY['female'] WHERE id=$1", [viewer]);
        const read = async () => {
          if (mode === 'realtime') {
            return resolver.resolveForViewer({ viewerId: viewer, kind: 'user', entityId: peer,
              context: { viewport, zoom: 16, datingOnly: true } });
          }
          const response = await discovery.nearby({ viewport, zoom: 16, requesterId: viewer,
            kinds: ['user'], rankBy: 'distance', datingOnly: true });
          return point(response, peer) ?? null;
        };
        await expect(read()).resolves.toMatchObject({ id: peer });
        let entered!: () => void;
        let release!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        const resume = new Promise<void>(resolve => { release = resolve; });
        online.mockImplementationOnce(async ids => {
          entered();
          await resume;
          return new Set(ids);
        });
        const pending = read();
        try {
          await Promise.race([started, pending.then(() => { throw new Error('Expected Dating presence barrier'); })]);
          await db.query(sql, [id]);
        } finally { release(); }
        await expect(pending).resolves.toBeNull();
      }
    } finally {
      if (originalEnabled === undefined) delete process.env.NEXUS_DATING_ENABLED;
      else process.env.NEXUS_DATING_ENABLED = originalEnabled;
      if (originalApproved === undefined) delete process.env.NEXUS_DATING_RC1_APPROVED;
      else process.env.NEXUS_DATING_RC1_APPROVED = originalApproved;
    }
  });

  it.each(['event', 'listing'] as const)('rejects a public %s whose owner is deleted or missing', async kind => {
    const id = randomUUID();
    const ownerKey = kind === 'event' ? 'hostId' : 'sellerId';
    await db.query(
      'INSERT INTO qa_entities(id,kind,location,meta) VALUES($1,$2,ST_SetSRID(ST_MakePoint(1.02,1.02),4326),$3::jsonb)',
      [id,kind,JSON.stringify({ [ownerKey]: peer })],
    );
    const resolve = () => resolver.resolveForViewer({ viewerId: viewer, kind, entityId: id });
    await expect(resolve()).resolves.toMatchObject({ id, kind });
    await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1', [peer]);
    await expect(resolve()).resolves.toBeNull();
    await db.query('DELETE FROM users WHERE id=$1', [peer]);
    await expect(resolve()).resolves.toBeNull();
  });

  it('does not alter relevance score or candidate order when presence preference changes in JS or SQL top-K', async () => {
    const old = process.env.DISCOVERY_SQL_TOPK;
    const oldThin = process.env.DISCOVERY_THIN_SQL_TOPK;
    try {
      process.env.DISCOVERY_THIN_SQL_TOPK = '0';
      for (const mode of ['0','1']) {
        process.env.DISCOVERY_SQL_TOPK = mode;
        await db.query('UPDATE users SET friends_see_online_status=true WHERE id=$1', [peer]);
        const relevance = () => discovery.nearby({ viewport, zoom: 16, requesterId: viewer, kinds: ['user'], rankBy: 'relevance' });
        const before = await relevance();
        expect(point(before, peer)).toMatchObject({ meta: { online: true } });
        await db.query('UPDATE users SET friends_see_online_status=false WHERE id=$1', [peer]);
        const after = await relevance();
        expect(point(after, peer)).toMatchObject({ meta: { online: false, lastSeenAt: null } });
        const ranked = (res: DiscoveryResponse) => res.points.map(p => p.kind === 'cluster' ? null : [p.id, p.rankScore]);
        expect(ranked(after)).toEqual(ranked(before));
      }
    } finally {
      if (old === undefined) delete process.env.DISCOVERY_SQL_TOPK; else process.env.DISCOVERY_SQL_TOPK = old;
      if (oldThin === undefined) delete process.env.DISCOVERY_THIN_SQL_TOPK; else process.env.DISCOVERY_THIN_SQL_TOPK = oldThin;
    }
  });
});
