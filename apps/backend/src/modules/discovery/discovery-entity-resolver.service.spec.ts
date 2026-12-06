import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';

import { DiscoveryEntityResolver } from './discovery-entity-resolver.service';
import { FriendsService } from '../friends/friends.service';
import { PresenceService } from '../presence/presence.service';

const context = {
  viewport: { ne: { lat: 2, lng: 2 }, sw: { lat: 1, lng: 1 } },
  zoom: 16,
};

describe('DiscoveryEntityResolver', () => {
  let resolver: DiscoveryEntityResolver;
  let query: jest.Mock;
  let listFriendIds: jest.Mock;
  let listWhoAllowFriendsOnline: jest.Mock;
  let whichAreOnline: jest.Mock;
  let lastSeenMap: jest.Mock;

  const originalEnv = process.env;
  afterEach(() => { process.env = originalEnv; });

  beforeEach(async () => {
    process.env = { ...originalEnv, NEXUS_DATING_ENABLED: 'true', NEXUS_DATING_RC1_APPROVED: 'true' };
    query = jest.fn().mockResolvedValue([]);
    listFriendIds = jest.fn().mockResolvedValue([]);
    listWhoAllowFriendsOnline = jest.fn().mockResolvedValue(new Set<string>());
    whichAreOnline = jest.fn().mockResolvedValue(new Set<string>());
    lastSeenMap = jest.fn().mockResolvedValue(new Map<string, string>());

    const mod = await Test.createTestingModule({
      providers: [
        DiscoveryEntityResolver,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
        {
          provide: FriendsService,
          useValue: { listFriendIds, listWhoAllowFriendsOnline },
        },
        { provide: PresenceService, useValue: { whichAreOnline, lastSeenMap } },
      ],
    }).compile();

    resolver = mod.get(DiscoveryEntityResolver);
  });

  it('applies public visibility, self exclusion and bilateral owner blocking', async () => {
    await resolver.resolveForViewer({ viewerId: 'viewer', kind: 'event', entityId: 'event-1' });

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("visibility = 'public'");
    expect(sql).toContain('id <> $3');
    expect(sql).toContain("WHEN 'event' THEN NULLIF(v_discoverable_entity.meta->>'hostId', '')::uuid");
    expect(sql).toContain("WHEN 'listing' THEN NULLIF(v_discoverable_entity.meta->>'sellerId', '')::uuid");
    expect(sql).toContain('owner.deleted_at IS NULL');
    expect(sql).toContain('viewer.deleted_at IS NULL');
    expect(sql).toContain('ub.blocker_id = $3');
    expect(sql).toContain('ub.blocked_id = $3');
    expect(params).toEqual(['event-1', 'event', 'viewer']);
  });

  it('rejects kinds excluded by the active subscription before querying', async () => {
    await expect(
      resolver.resolveForViewer({
        viewerId: 'viewer',
        kind: 'listing',
        entityId: 'l1',
        context: { ...context, kinds: ['user'] },
      }),
    ).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('applies normalized topic and listing mode filters to the entity query', async () => {
    await resolver.resolveForViewer({
      viewerId: 'viewer',
      kind: 'listing',
      entityId: 'l1',
      context: { ...context, topic: '# Bikes ', listingMode: 'buy' },
    });

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("g88_slugify(meta->>'category') = $4");
    expect(sql).toContain("COALESCE(meta->>'mode', 'sell') = $5");
    expect(params).toEqual(['l1', 'listing', 'viewer', 'bikes', 'buy']);
  });

  it('applies the sell-side marketplace kind to realtime listing resolution', async () => {
    await resolver.resolveForViewer({
      viewerId: 'viewer',
      kind: 'listing',
      entityId: 'l1',
      context: { ...context, listingMode: 'sell', marketplaceKind: 'service' },
    });

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("COALESCE(meta->>'mode', 'sell') = $4");
    expect(sql).toContain("COALESCE(meta->>'marketplaceKind', 'for_sale') = $5");
    expect(params).toEqual(['l1', 'listing', 'viewer', 'sell', 'service']);
  });

  it('ignores stale marketplace kind state for Wanted realtime subscriptions', async () => {
    await resolver.resolveForViewer({
      viewerId: 'viewer',
      kind: 'listing',
      entityId: 'l1',
      context: { ...context, listingMode: 'buy', marketplaceKind: 'job' },
    });

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("COALESCE(meta->>'mode', 'sell') = $4");
    expect(sql).not.toContain('marketplaceKind');
    expect(params).toEqual(['l1', 'listing', 'viewer', 'buy']);
  });

  it('rejects non-friends in friends-only mode without entity query', async () => {
    listFriendIds.mockResolvedValueOnce(['other']);
    await expect(
      resolver.resolveForViewer({
        viewerId: 'viewer',
        kind: 'user',
        entityId: 'u1',
        context: { ...context, friendsOnly: true },
      }),
    ).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it.each(['NEXUS_DATING_ENABLED', 'NEXUS_DATING_RC1_APPROVED'] as const)('rejects Dating resolution when %s is disabled before DB access', async flag => {
    process.env[flag] = 'false';
    await expect(resolver.resolveForViewer({
      viewerId: 'viewer', kind: 'user', entityId: 'u1', context: { ...context, datingOnly: true },
    })).resolves.toBeNull();
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects dating mode when the viewer is not open to dating', async () => {
    query.mockResolvedValueOnce([{ open_to_dating: false }]);
    await expect(
      resolver.resolveForViewer({
        viewerId: 'viewer',
        kind: 'user',
        entityId: 'u1',
        context: { ...context, datingOnly: true },
      }),
    ).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('rejects a dating candidate when mutual gender preferences do not match', async () => {
    query
      .mockResolvedValueOnce([{ open_to_dating: true }])
      .mockResolvedValueOnce([
        {
          id: 'u1',
          kind: 'user',
          lat: 1.02,
          lng: 1.03,
          meta: { displayName: 'A', avatarUrl: null, verification: 'email' },
        },
      ])
      .mockResolvedValueOnce([
        { id: 'viewer', gender: 'male', seeking_genders: ['female'] },
        { id: 'u1', gender: 'male', seeking_genders: ['female'] },
      ]);

    await expect(
      resolver.resolveForViewer({
        viewerId: 'viewer',
        kind: 'user',
        entityId: 'u1',
        context: { ...context, datingOnly: true },
      }),
    ).resolves.toBeNull();
  });

  it('returns null when the entity is not visible to the viewer', async () => {
    await expect(
      resolver.resolveForViewer({ viewerId: 'viewer', kind: 'user', entityId: 'u1' }),
    ).resolves.toBeNull();
    expect(listFriendIds).not.toHaveBeenCalled();
  });

  it('enriches friend presence only when the friend allows it', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'u1',
        kind: 'user',
        lat: 1.02,
        lng: 1.03,
        meta: { displayName: 'A', avatarUrl: null, verification: 'email' },
      },
    ]);
    query.mockResolvedValueOnce([{
      id: 'u1', kind: 'user', lat: 1.02, lng: 1.03,
      meta: { displayName: 'A', avatarUrl: null, verification: 'email' },
      is_friend: true, allows_online: true,
    }]);
    listFriendIds.mockResolvedValueOnce(['u1']);
    listWhoAllowFriendsOnline.mockResolvedValueOnce(new Set(['u1']));
    whichAreOnline.mockResolvedValueOnce(new Set(['u1']));
    lastSeenMap.mockResolvedValueOnce(new Map([['u1', '2026-10-25T12:00:00.000Z']]));

    const point = await resolver.resolveForViewer({
      viewerId: 'viewer',
      kind: 'user',
      entityId: 'u1',
    });

    expect(point).toMatchObject({
      kind: 'user',
      id: 'u1',
      meta: {
        isFriend: true,
        online: true,
        lastSeenAt: '2026-10-25T12:00:00.000Z',
      },
    });
  });

  it.each([
    { label: 'opt-out', finalRow: { is_friend: true, allows_online: false }, expectedFriend: true },
    { label: 'unfriend', finalRow: { is_friend: false, allows_online: true }, expectedFriend: false },
    { label: 'block or private visibility', finalRow: null, expectedFriend: false },
  ])('does not disclose stale presence after $label during Redis sampling', async ({ finalRow, expectedFriend }) => {
    const row = { id: 'u1', kind: 'user', lat: 1.02, lng: 1.03,
      meta: { displayName: 'Synthetic', avatarUrl: null, verification: 'email' },
      is_friend: true, allows_online: true };
    query.mockResolvedValueOnce([row]).mockResolvedValueOnce(finalRow ? [{ ...row, ...finalRow }] : []);
    listFriendIds.mockResolvedValueOnce(['u1']);
    listWhoAllowFriendsOnline.mockResolvedValueOnce(new Set(['u1']));
    let finish!: (value: Set<string>) => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    whichAreOnline.mockImplementationOnce(() => {
      entered();
      return new Promise<Set<string>>(resolve => { finish = resolve; });
    });
    lastSeenMap.mockResolvedValueOnce(new Map([['u1', '2026-10-25T12:00:00.000Z']]));
    const pending = resolver.resolveForViewer({ viewerId: 'viewer', kind: 'user', entityId: 'u1' });
    await Promise.race([started, pending.then(() => { throw new Error('Expected presence barrier'); })]);
    finish(new Set(['u1']));
    const point = await pending;
    if (finalRow === null) expect(point).toBeNull();
    else expect(point).toMatchObject({ meta: { isFriend: expectedFriend, online: false, lastSeenAt: null } });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0]).toContain('viewer.deleted_at IS NULL');
    expect(query.mock.calls[1]?.[0]).toContain('owner.deleted_at IS NULL');
    expect(query.mock.calls[1]?.[0]).toContain('user_blocks');
  });

  it('does not read presence when the friend hides online status', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'u1',
        kind: 'user',
        lat: 1.02,
        lng: 1.03,
        meta: { displayName: 'A', avatarUrl: null, verification: 'email' },
      },
    ]);
    query.mockResolvedValueOnce([{
      id: 'u1', kind: 'user', lat: 1.02, lng: 1.03,
      meta: { displayName: 'A', avatarUrl: null, verification: 'email' },
      is_friend: true, allows_online: false,
    }]);
    listFriendIds.mockResolvedValueOnce(['u1']);

    const point = await resolver.resolveForViewer({
      viewerId: 'viewer',
      kind: 'user',
      entityId: 'u1',
    });

    expect(point).toMatchObject({
      meta: { isFriend: true, online: false, lastSeenAt: null },
    });
    expect(whichAreOnline).not.toHaveBeenCalled();
    expect(lastSeenMap).not.toHaveBeenCalled();
  });
});
