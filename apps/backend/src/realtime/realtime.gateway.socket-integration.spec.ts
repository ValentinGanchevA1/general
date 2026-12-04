import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { get } from 'node:http';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';

import type { AckResult, EventPollDelta, LocationShareUpdateEvent, LocationShareStartedEvent, LocationShareEndedEvent, ChatMessageEvent } from '@g88/shared';

import { RedisIoAdapter } from './redis-io.adapter';
import { RealtimeGateway } from './realtime.gateway';
import { EventRoomAccessService } from './event-room-access.service';
import { RealtimeEmitterService } from './realtime-emitter.service';
import { WsJwtGuard } from './ws-jwt.guard';
import { PresencePrivacyNotifier } from '../modules/auth/presence-privacy-notifier';
import { SessionRevocationNotifier } from '../modules/auth/session-revocation-notifier';
import { AdultEligibilityService } from '../modules/auth/adult-eligibility.service';
import { DiscoveryPresencePublisher } from './discovery-presence.publisher';
import { PresenceService } from '../modules/presence/presence.service';
import { ChatService } from '../modules/chat/chat.service';
import { ChatRealtimeAccessService } from '../modules/chat/chat-realtime-access.service';
import { GroupConversationsService } from '../modules/chat/group-conversations.service';
import { LocationShareService } from '../modules/chat/location-share.service';
import { NotificationsService } from '../modules/notifications/notifications.service';
import { ChallengesService } from '../modules/challenges/challenges.service';
import { FriendsService } from '../modules/friends/friends.service';
import { BlocksService } from '../modules/blocks/blocks.service';

import { SocketIoWireClient } from './socket-io-wire-test-client';
const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sharerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const peerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const sessionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const location = { lat: 43.21357, lng: 27.93461 };
const updatedAt = '2026-10-28T20:00:00.000Z';
const messageId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const lifecycleStart: LocationShareStartedEvent = {
  session: { id:sessionId, conversationId, sharerId, status:'active', duration:'15m',
    startedAt:updatedAt, endsAt:null, lastLocation:location, lastUpdatedAt:updatedAt },
  message: { id:messageId, conversationId, senderId:sharerId, type:'location_session',
    body:'Started sharing live location', location:null, locationSessionId:sessionId, createdAt:updatedAt },
};
const lifecycleEnd: LocationShareEndedEvent = { conversationId, sessionId, reason:'stopped', endedAt:updatedAt };



async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

jest.setTimeout(15_000);

describe('RealtimeGateway real Socket.IO revocation integration', () => {
  let app: INestApplication;
  let gateway: RealtimeGateway;
  let blocks: BlocksService;
  let socketUrl: string;
  let blocked = false;
  let invalidationRecipients: string[] = [];
  let invalidationLookupFails = false;
  const epochByUser = new Map<string, number>();
  let sessionDbUnavailable = false;
  let termsMode: 'missing' | 'unavailable' | 'accepted' = 'missing';
  const termsHash = 'a'.repeat(64);
  let locationUpdate: jest.Mock;
  let getRecipientIds: jest.Mock<Promise<string[]>, [string, boolean?]>;
  const clients: SocketIoWireClient[] = [];

  async function createNode(redisChannel?: string) {
    locationUpdate = jest.fn(async () => ({ conversationId, updatedAt }));
    getRecipientIds = jest.fn(async (
      _conversationId: string,
      _dmOnly?: boolean,
    ): Promise<string[]> => blocked ? [] : [sharerId, peerId]);
    const dbQuery = jest.fn(async (sql: string, params?: readonly unknown[]): Promise<unknown[]> => {
      if (sql.includes('FROM users WHERE id = $1 AND deleted_at IS NULL AND auth_version = $2')) {
        if (sessionDbUnavailable) throw new Error('Fixture session DB unavailable');
        const id = params?.[0];
        return typeof id === 'string' && params?.[1] === (epochByUser.get(id) ?? 0) ? [{ id }] : [];
      }
      if (sql.includes('SELECT id, auth_version FROM users WHERE id = ANY')) {
        if (sessionDbUnavailable) throw new Error('Fixture session DB unavailable');
        const ids = params?.[0];
        if (!Array.isArray(ids)) throw new Error('Expected fixture subjects');
        return ids.filter((id): id is string => typeof id === 'string')
          .map(id => ({ id, auth_version: epochByUser.get(id) ?? 0 }));
      }
      if (sql.includes('FROM user_ugc_terms_acceptances')) {
        if (termsMode === 'unavailable') throw new Error('Fixture Terms lookup unavailable');
        return termsMode === 'accepted' ? [{ terms_sha256: termsHash, accepted_at: updatedAt }] : [];
      }
      if (sql.includes('INSERT INTO user_blocks')) {
        blocked = true;
        return [];
      }
      if (sql.includes('COALESCE(status') && sql.includes('FROM conversations')) {
        return [{ id: conversationId }];
      }
      throw new Error(`Unexpected integration-test SQL: ${sql}`);
    });

    const friends = {
      onBlock: jest.fn(async () => undefined),
      friendsSeeOnlineStatus: jest.fn(async () => false),
      listFriendIds: jest.fn(async (): Promise<string[]> => []),
      listAuthorizedPresenceRecipients: jest.fn(async (): Promise<string[]> => []),
      listPresenceInvalidationRecipients: jest.fn(async (): Promise<string[]> => {
        if (invalidationLookupFails) throw new Error('fixture lookup unavailable');
        return [...invalidationRecipients];
      }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        RealtimeGateway,
        {
          provide: EventRoomAccessService,
          useValue: {
            canView: jest.fn(async () => true),
            // Simulate a block/visibility revocation after both clients joined.
            authorizedViewerIds: jest.fn(async (
              _eventId: string,
              viewers: readonly string[],
            ): Promise<Set<string>> => new Set(viewers.filter((id) => id === sharerId))),
          },
        },
        RealtimeEmitterService,
        WsJwtGuard,
        SessionRevocationNotifier,
        PresencePrivacyNotifier,
        { provide: AdultEligibilityService, useValue: { assertEligible: jest.fn(async () => undefined) } },
        BlocksService,
        {
          provide: PresenceService,
          useValue: { markOffline: jest.fn(async () => undefined) },
        },
        {
          provide: DiscoveryPresencePublisher,
          useValue: { clear: jest.fn(), publishHeartbeat: jest.fn() },
        },
        { provide: ChatService, useValue: { persist: jest.fn(async () => lifecycleStart.message) } },
        { provide: ChatRealtimeAccessService, useValue: { getRecipientIds } },
        {
          provide: GroupConversationsService,
          useValue: { leaveSharedGroupsForBlock: jest.fn(async (): Promise<string[]> => []) },
        },
        { provide: LocationShareService, useValue: { update: locationUpdate,
          start: jest.fn(async () => lifecycleStart),
          stop: jest.fn(async () => ({conversationId,endedAt:updatedAt})),
          findStartForDelivery: jest.fn(async (_conversationId:string,_sessionId:string,viewerId:string,id:string) =>
            blocked || id!==messageId ? null : {event:lifecycleStart,credentialVersion:epochByUser.get(viewerId)??0}),
          findEndedForDelivery: jest.fn(async (_conversationId:string,_sessionId:string,viewerId:string,version:string) =>
            blocked || version!==updatedAt ? null : {event:lifecycleEnd,credentialVersion:epochByUser.get(viewerId)??0}),
          findUpdateForDelivery: jest.fn(async (_conversationId: string, _sessionId: string, viewerId: string, version: string) =>
            blocked || version !== updatedAt ? null : {
              event: { conversationId, sessionId, location, updatedAt },
              credentialVersion: epochByUser.get(viewerId) ?? 0,
            }),
        } },
        { provide: NotificationsService, useValue: {} },
        { provide: ChallengesService, useValue: { increment: jest.fn(async () => undefined) } },
        { provide: FriendsService, useValue: friends },
        {
          provide: JwtService,
          useValue: { verify: jest.fn((token: string) => {
            const [sub, version] = token.split(':');
            return { sub, auth_version: version === undefined ? 0 : Number(version), exp: Math.floor(Date.now() / 1000) + 60 };
          }) },
        },
        { provide: getDataSourceToken(), useValue: { query: dbQuery } },
      ],
    }).compile();

    const nodeApp = moduleRef.createNestApplication();
    if (redisChannel) {
      const adapter = new RedisIoAdapter(nodeApp);
      await adapter.connectToRedis({
        REDIS_URL: 'redis://127.0.0.1:6379/15',
        SOCKET_IO_REDIS_ADAPTER: 'enabled',
        SOCKET_IO_REDIS_CHANNEL_PREFIX: redisChannel,
      });
      nodeApp.useWebSocketAdapter(adapter);
    }
    await nodeApp.listen(0, '127.0.0.1');

    const httpServer = nodeApp.getHttpServer() as { address(): AddressInfo | string | null };
    const address = httpServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected an ephemeral TCP address for Socket.IO integration test');
    }
    const url = `ws://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=websocket`;
    return { app: nodeApp, url, gateway: nodeApp.get(RealtimeGateway), blocks: nodeApp.get(BlocksService) };
  }

  async function createNodeWithRedisClients(channel: string) {
    const duplicate = jest.spyOn(Redis.prototype, 'duplicate');
    try {
      const node = await createNode(channel);
      const publisher = duplicate.mock.contexts[0];
      const subscriber = duplicate.mock.results[0]?.value;
      if (!(publisher instanceof Redis) || !(subscriber instanceof Redis)) {
        await node.app.close();
        throw new Error('Expected the Socket.IO adapter to create dedicated Redis clients');
      }
      return { ...node, publisher, subscriber };
    } finally {
      duplicate.mockRestore();
    }
  }

  beforeAll(async () => {
    const node = await createNode();
    ({ app, gateway, blocks } = node);
    socketUrl = node.url;
  });

  afterAll(async () => {
    await Promise.all(clients.map(client => client.close()));
    await sleep(25);
    await app.close();
  });

  it.each(['missing', 'unavailable'] as const)('denies content mutations when Terms are %s but permits stopping live location', async mode => {
    const previousEnv = jest.replaceProperty(process, 'env', {
      ...process.env, NEXUS_REQUIRE_UGC_TERMS: 'true', NEXUS_TERMS_VERSION: '1.0', NEXUS_TERMS_SHA256: termsHash,
    });
    const sender = new SocketIoWireClient(socketUrl);
    const locationService = app.get(LocationShareService);
    const chatService = app.get(ChatService);
    const start = jest.spyOn(locationService, 'start');
    const update = jest.spyOn(locationService, 'update');
    const stop = jest.spyOn(locationService, 'stop');
    const persist = jest.spyOn(chatService, 'persist');
    start.mockClear(); update.mockClear(); stop.mockClear(); persist.mockClear();
    try {
      termsMode = mode;
      await sender.connect(sharerId);
      await expect(sender.emitWithAck('conversation:join', {conversationId})).resolves.toMatchObject({ok:true});
      const code = mode === 'missing' ? 'legal.terms_acceptance_required' : 'legal.terms_acceptance_unavailable';
      for (const [event, payload] of [
        ['chat:send', {conversationId, body:'QA Terms denial', clientMessageId:messageId}],
        ['location:share:start', {conversationId, duration:'15m', location}],
        ['location:share:update', {sessionId, location}],
      ] as const) {
        await expect(sender.emitWithAck(event, payload)).resolves.toMatchObject({ok:false, code});
      }
      expect(persist).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      await expect(sender.emitWithAck('location:share:stop', {sessionId})).resolves.toMatchObject({ok:true});
      expect(stop).toHaveBeenCalledWith(sharerId, sessionId);
      termsMode = 'accepted';
      await expect(sender.emitWithAck('location:share:update', {sessionId, location})).resolves.toMatchObject({ok:true});
      expect(update).toHaveBeenCalledTimes(1);
    } finally {
      termsMode = 'missing';
      previousEnv.restore();
      await sender.close();
    }
  });

  it.each(['false', 'true'])('emits Dating events only with explicit release approval %s', async approval => {
    const previousEnv = jest.replaceProperty(process, 'env', {
      ...process.env, NEXUS_DATING_ENABLED: 'true', NEXUS_DATING_RC1_APPROVED: approval,
    });
    const to = jest.spyOn(gateway.server, 'to');
    try {
      await gateway.emitDatingMatchCreated(peerId, {peerUserId:sharerId,peerDisplayName:'QA',peerAvatarUrl:null,datingConversationId:conversationId,createdAt:updatedAt});
      await gateway.emitDatingLikeReceived(peerId, {likeId:messageId,fromUser:{id:sharerId,displayName:'QA',avatarUrl:null},createdAt:updatedAt});
      expect(to).toHaveBeenCalledTimes(approval === 'true' ? 2 : 0);
    } finally { to.mockRestore(); previousEnv.restore(); }
  });

  it('denies ordinary chat delivery to a stale passive socket while a renewed socket for the same subject receives it', async () => {
    const sender = new SocketIoWireClient(socketUrl);
    const stale = new SocketIoWireClient(socketUrl);
    const renewed = new SocketIoWireClient(socketUrl);
    const staleMessages: ChatMessageEvent[] = [], renewedMessages: ChatMessageEvent[] = [];
    stale.on<ChatMessageEvent>('chat:message', message => staleMessages.push(message));
    renewed.on<ChatMessageEvent>('chat:message', message => renewedMessages.push(message));
    try {
      blocked = false;
      epochByUser.set(peerId, 0);
      await Promise.all([sender.connect(sharerId), stale.connect(peerId)]);
      await expect(sender.emitWithAck('conversation:join', {conversationId})).resolves.toMatchObject({ok:true});
      epochByUser.set(peerId, 1);
      await renewed.connect(peerId + ':1');
      await waitFor(async () => (await gateway.server.local.in('user:' + peerId).fetchSockets()).length === 2);
      await expect(sender.emitWithAck('chat:send', {conversationId, body:'QA current credential only', clientMessageId:messageId})).resolves.toMatchObject({ok:true});
      await waitFor(async () => renewedMessages.length === 1);
      expect(staleMessages).toEqual([]);
      expect(renewedMessages).toEqual([lifecycleStart.message]);
    } finally {
      epochByUser.delete(peerId);
      await Promise.allSettled([sender.close(), stale.close(), renewed.close()]);
    }
  });

  it('sends an event poll only to currently authorized sockets, not stale event room members', async () => {
    const eventId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    // Use a distinct viewer from the conversation revocation tests below.
    const eventViewerId = '11111111-1111-4111-8111-111111111111';
    const host = new SocketIoWireClient(socketUrl);
    const revokedViewer = new SocketIoWireClient(socketUrl);
    clients.push(host, revokedViewer);
    await Promise.all([host.connect(sharerId), revokedViewer.connect(eventViewerId)]);

    await expect(host.emitWithAck<AckResult<{ joined: true }>>(
      'event:join', { eventId },
    )).resolves.toEqual({ ok: true, data: { joined: true } });
    await expect(revokedViewer.emitWithAck<AckResult<{ joined: true }>>(
      'event:join', { eventId },
    )).resolves.toEqual({ ok: true, data: { joined: true } });

    const room = `event:${eventId}`;
    await expect(roomUserIds(gateway, room))
      .resolves.toEqual(expect.arrayContaining([sharerId, eventViewerId]));

    const hostPolls: EventPollDelta[] = [];
    const revokedPolls: EventPollDelta[] = [];
    const offHost = host.on<EventPollDelta>('event:poll', (event) => hostPolls.push(event));
    const offRevoked = revokedViewer.on<EventPollDelta>(
      'event:poll', (event) => revokedPolls.push(event),
    );

    const poll: EventPollDelta = {
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      eventId,
      question: 'Where should we meet?',
      options: [],
      totalVotes: 0,
      closedAt: null,
    };

    try {
      await gateway.emitEventPoll(poll);
      await sleep(70);
      expect(hostPolls).toEqual([poll]);
      expect(revokedPolls).toEqual([]);
      // The revoked viewer remains in the room to prove the receiver filter,
      // not room eviction, prevented the forbidden delivery.
      await expect(roomUserIds(gateway, room)).resolves.toContain(eventViewerId);
    } finally {
      offHost();
      offRevoked();
      await host.close();
      await revokedViewer.close();
      await sleep(40);
    }
  });

  it('pre-joined peer receives no precise GPS after block, even with a stale convo room', async () => {
    blocked = false;
    locationUpdate.mockClear();

    const sharer = new SocketIoWireClient(socketUrl);
    const peer = new SocketIoWireClient(socketUrl);
    clients.push(sharer, peer);
    await Promise.all([sharer.connect(sharerId), peer.connect(peerId)]);

    await expect(
      sharer.emitWithAck<AckResult<{ joined: true }>>('conversation:join', { conversationId }),
    ).resolves.toEqual({ ok: true, data: { joined: true } });
    await expect(
      peer.emitWithAck<AckResult<{ joined: true }>>('conversation:join', { conversationId }),
    ).resolves.toEqual({ ok: true, data: { joined: true } });

    const room = `convo:${conversationId}`;
    await expect(roomUserIds(gateway, room)).resolves.toEqual(
      expect.arrayContaining([sharerId, peerId]),
    );

    await blocks.block(peerId, sharerId);
    await expect(roomUserIds(gateway, room)).resolves.toEqual([]);

    // Simulate a stale cross-instance room membership after the block eviction.
    // Fanout must still depend on current authorization, never on convo:*.
    gateway.server.in(`user:${peerId}`).socketsJoin(room);
    await expect(roomUserIds(gateway, room)).resolves.toEqual([peerId]);

    const peerUpdates: LocationShareUpdateEvent[] = [];
    const unsubscribe = peer.on<LocationShareUpdateEvent>('location:share:update', (event) => {
      peerUpdates.push(event);
    });

    await expect(
      sharer.emitWithAck<AckResult<{ updatedAt: string }>>('location:share:update', {
        sessionId,
        location,
      }),
    ).resolves.toEqual({ ok: true, data: { updatedAt } });

    await sleep(100);
    unsubscribe();

    expect(locationUpdate).toHaveBeenCalledWith(sharerId, sessionId, location);
    expect(peerUpdates).toEqual([]);
    await expect(roomUserIds(gateway, room)).resolves.toEqual([peerId]);
  });

  it('rolls back a room join when membership is revoked between the two authorization checks', async () => {
    blocked = false;
    getRecipientIds.mockReset()
      .mockResolvedValueOnce([sharerId, peerId])
      .mockResolvedValueOnce([]);

    const peer = new SocketIoWireClient(socketUrl);
    clients.push(peer);
    await peer.connect(peerId);
    const room = `convo:${conversationId}`;
    // Clear any intentionally stale room memberships from earlier scenarios.
    gateway.server.in(`user:${peerId}`).socketsLeave(room);

    try {
      await expect(
        peer.emitWithAck<AckResult<{ joined: true }>>('conversation:join', { conversationId }),
      ).resolves.toEqual({ ok: false, code: 'chat.forbidden', message: 'Not a participant' });
      await expect(roomUserIds(gateway, room)).resolves.not.toContain(peerId);
      expect(getRecipientIds).toHaveBeenCalledTimes(2);
    } finally {
      getRecipientIds.mockImplementation(async (): Promise<string[]> =>
        blocked ? [] : [sharerId, peerId],
      );
    }
  });

  it('prunes a previously joined stale socket on denied rejoin after revocation', async () => {
    blocked = false;
    getRecipientIds.mockImplementation(async (): Promise<string[]> =>
      blocked ? [] : [sharerId, peerId],
    );
    const peer = new SocketIoWireClient(socketUrl);
    clients.push(peer);
    await peer.connect(peerId);
    const room = `convo:${conversationId}`;
    // Earlier integration cases deliberately leave stale sockets in the room.
    gateway.server.in(`user:${peerId}`).socketsLeave(room);

    try {
      await expect(
        peer.emitWithAck<AckResult<{ joined: true }>>('conversation:join', { conversationId }),
      ).resolves.toEqual({ ok: true, data: { joined: true } });
      await expect(roomUserIds(gateway, room)).resolves.toContain(peerId);

      // Simulate a failed remote eviction: DB authorization changes, but the
      // already-connected socket stays subscribed until it tries to rejoin.
      blocked = true;
      await expect(
        peer.emitWithAck<AckResult<{ joined: true }>>('conversation:join', { conversationId }),
      ).resolves.toEqual({ ok: false, code: 'chat.forbidden', message: 'Not a participant' });

      await expect(roomUserIds(gateway, room)).resolves.not.toContain(peerId);
      const stillConnected = await gateway.server.in(`user:${peerId}`).fetchSockets();
      expect(stillConnected.some((socket) => socket.id.length > 0)).toBe(true);
    } finally {
      blocked = false;
    }
  });

  it('cleans up room membership if the post-join authorization query fails', async () => {
    blocked = false;
    getRecipientIds.mockReset()
      .mockResolvedValueOnce([sharerId, peerId])
      .mockRejectedValueOnce(new Error('temporary authorization lookup failure'));

    const peer = new SocketIoWireClient(socketUrl);
    clients.push(peer);
    await peer.connect(peerId);
    const room = `convo:${conversationId}`;
    gateway.server.in(`user:${peerId}`).socketsLeave(room);

    try {
      const response = await peer.emitWithAck<AckResult<{ joined: true }>>(
        'conversation:join', { conversationId },
      );
      expect(response.ok).toBe(false);
      await expect(roomUserIds(gateway, room)).resolves.not.toContain(peerId);
      expect(getRecipientIds).toHaveBeenCalledTimes(2);
    } finally {
      getRecipientIds.mockImplementation(async (): Promise<string[]> =>
        blocked ? [] : [sharerId, peerId],
      );
    }
  });

  const clusterTest = process.env.NEXUS_DISPOSABLE_SOCKET_REHEARSAL === '1' ? it : it.skip;
  clusterTest('delivers ordinary chat across Redis only to the current epoch of a remote passive recipient', async () => {
    const channel = 'nexus-qa-chat-epoch-' + randomUUID();
    const previousMode = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    const nodes: Awaited<ReturnType<typeof createNode>>[] = [];
    const peers: SocketIoWireClient[] = [];
    try {
      blocked = false;
      epochByUser.set(peerId, 0);
      const first = await createNode(channel);
      nodes.push(first);
      const second = await createNode(channel);
      nodes.push(second);
      const sender = new SocketIoWireClient(first.url);
      const stale = new SocketIoWireClient(second.url);
      const renewed = new SocketIoWireClient(second.url);
      peers.push(sender, stale, renewed);
      const staleMessages: ChatMessageEvent[] = [], renewedMessages: ChatMessageEvent[] = [];
      stale.on<ChatMessageEvent>('chat:message', message => staleMessages.push(message));
      renewed.on<ChatMessageEvent>('chat:message', message => renewedMessages.push(message));
      await Promise.all([sender.connect(sharerId), stale.connect(peerId)]);
      await expect(sender.emitWithAck('conversation:join', {conversationId})).resolves.toMatchObject({ok:true});
      // No revocation hint: stale and renewed sockets must coexist at delivery time.
      epochByUser.set(peerId, 1);
      await renewed.connect(peerId + ':1');
      await waitFor(async () => (await second.gateway.server.local.in('user:' + peerId).fetchSockets()).length === 2);
      await expect(roomUserIds(first.gateway, 'user:' + peerId)).resolves.toEqual([peerId, peerId]);
      await expect(sender.emitWithAck('chat:send', {
        conversationId, body:'QA remote current credential only', clientMessageId:randomUUID(),
      })).resolves.toMatchObject({ok:true});
      await waitFor(async () => renewedMessages.length === 1);
      await sleep(100);
      expect(staleMessages).toEqual([]);
      expect(renewedMessages).toEqual([lifecycleStart.message]);
      expect((await second.gateway.server.local.in('user:' + peerId).fetchSockets()).length).toBe(2);
    } finally {
      epochByUser.delete(peerId);
      blocked = false;
      await Promise.allSettled(peers.map(client => client.close()));
      try {
        for (const node of nodes.reverse()) await node.app.close();
      } finally {
        if (previousMode === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
        else process.env.SOCKET_IO_REDIS_ADAPTER = previousMode;
      }
    }
  });

  clusterTest('delivers payload-free privacy invalidation across Redis only to current recipients', async () => {
    const subject = randomUUID();
    const localId = randomUUID();
    const remoteId = randomUUID();
    const excludedId = randomUUID();
    const channel = 'nexus-qa-presence-' + randomUUID();
    const first = await createNode(channel);
    try {
      const second = await createNode(channel);
      const local = new SocketIoWireClient(first.url);
      const remote = new SocketIoWireClient(second.url);
      const excluded = new SocketIoWireClient(second.url);
      const localEvents: unknown[] = [];
      const remoteEvents: unknown[] = [];
      const excludedEvents: unknown[] = [];
      const cleanup = [
        local.on<unknown>('friend:presence:invalidated', event => localEvents.push(event)),
        remote.on<unknown>('friend:presence:invalidated', event => remoteEvents.push(event)),
        excluded.on<unknown>('friend:presence:invalidated', event => excludedEvents.push(event)),
      ];
      try {
        await Promise.all([local.connect(localId), remote.connect(remoteId), excluded.connect(excludedId)]);
        await expect(roomUserIds(first.gateway, 'user:' + remoteId)).resolves.toEqual([remoteId]);
        invalidationRecipients = [localId, remoteId];
        first.app.get(PresencePrivacyNotifier).notify(subject);
        await waitFor(async () => localEvents.length === 1 && remoteEvents.length === 1);
        expect(localEvents).toEqual([undefined]);
        expect(remoteEvents).toEqual([undefined]);
        invalidationRecipients = [localId];
        first.app.get(PresencePrivacyNotifier).notify(subject);
        await waitFor(async () => localEvents.length === 2);
        // An authorized remote delivery following revocation proves the transport is live.
        invalidationRecipients = [remoteId];
        first.app.get(PresencePrivacyNotifier).notify(randomUUID());
        await waitFor(async () => remoteEvents.length >= 2);
        expect(remoteEvents).toEqual([undefined, undefined]);
        invalidationLookupFails = true;
        first.app.get(PresencePrivacyNotifier).notify(subject);
        await sleep(100);
        expect(localEvents).toHaveLength(2);
        expect(remoteEvents).toHaveLength(2);
        expect(excludedEvents).toEqual([]);
      } finally {
        invalidationRecipients = [];
        invalidationLookupFails = false;
        cleanup.forEach(off => off());
        try {
          await Promise.all([local.close(), remote.close(), excluded.close()]);
          await sleep(50);
        } finally { await second.app.close(); }
      }
    } finally { await first.app.close(); }
  });

  clusterTest('loses neutral hints while transport stays healthy and reauthorizes subsequent hints', async () => {
    const subject = randomUUID();
    const localId = randomUUID();
    const remoteId = randomUUID();
    const channel = 'nexus-qa-presence-loss-' + randomUUID();
    const first = await createNode(channel);
    try {
      const second = await createNodeWithRedisClients(channel);
      const local = new SocketIoWireClient(first.url);
      const remote = new SocketIoWireClient(second.url);
      const localEvents: unknown[] = [];
      const remoteEvents: unknown[] = [];
      const markers: string[] = [];
      const cleanup = [
        local.on<unknown>('friend:presence:invalidated', event => localEvents.push(event)),
        remote.on<unknown>('friend:presence:invalidated', event => remoteEvents.push(event)),
        remote.on<{ userId: string }>('friend:presence', event => markers.push(event.userId)),
      ];
      try {
        await Promise.all([local.connect(localId), remote.connect(remoteId)]);
        await expect(roomUserIds(first.gateway, 'user:' + remoteId)).resolves.toEqual([remoteId]);
        const notifier = first.app.get(PresencePrivacyNotifier);
        invalidationRecipients = [localId, remoteId];
        notifier.notify(subject);
        await waitFor(async () => localEvents.length === 1 && remoteEvents.length === 1);

        const restoreHints = suppressRedisHints(second.subscriber);
        try {
        expect(second.subscriber.status).toBe('ready');
        notifier.notify(subject);
        await waitFor(async () => localEvents.length === 2);
        // Keep the second node's transport live while its Redis subscription is absent.
        const marker = randomUUID();
        second.gateway.server.local.to('user:' + remoteId).emit('friend:presence', { userId: marker, online: false });
        await waitFor(async () => markers.includes(marker));
        expect(remoteEvents).toEqual([undefined]);
        await expect(second.gateway.server.local.in('user:' + remoteId).fetchSockets()).resolves.toHaveLength(1);

        // Model a committed membership/block change in the shared authorization fixture.
        // Pub/Sub is not durable; a new hint must use the current recipient snapshot.
        invalidationRecipients = [localId];
        } finally { restoreHints(); }
        await waitFor(async () => (await roomUserIds(first.gateway, 'user:' + remoteId)).includes(remoteId));
        notifier.notify(subject);
        await waitFor(async () => localEvents.length === 3);
        // A subsequent positive delivery to the remote socket proves the adapter recovered.
        invalidationRecipients = [remoteId];
        notifier.notify(randomUUID());
        await waitFor(async () => remoteEvents.length >= 2);
        expect(remoteEvents).toEqual([undefined, undefined]);
        expect(localEvents).toEqual([undefined, undefined, undefined]);
      } finally {
        invalidationRecipients = [];
        cleanup.forEach(off => off());
        try {
          await Promise.all([local.close(), remote.close()]);
          await sleep(50);
        } finally { await second.app.close(); }
      }
    } finally { await first.app.close(); }
  });

  clusterTest('reauthorizes opaque location hints at the remote node before precise delivery', async () => {
    blocked = false;
    const previousMode = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    const channel = 'nexus-qa-location-destination-' + randomUUID();
    let first: Awaited<ReturnType<typeof createNode>> | undefined;
    let second: Awaited<ReturnType<typeof createNode>> | undefined;
    let sharer: SocketIoWireClient | undefined;
    let peer: SocketIoWireClient | undefined;
    let release!: () => void;
    try {
      first = await createNode(channel);
      second = await createNode(channel);
      sharer = new SocketIoWireClient(first.url);
      peer = new SocketIoWireClient(second.url);
      const updates: LocationShareUpdateEvent[] = [];
      peer.on<LocationShareUpdateEvent>('location:share:update', event => updates.push(event));
      await Promise.all([sharer.connect(sharerId), peer.connect(peerId)]);
      const emitHint = jest.spyOn(first.gateway.server, 'serverSideEmit');
      const read = jest.spyOn(second.app.get(LocationShareService), 'findUpdateForDelivery');
      await expect(sharer.emitWithAck('location:share:update', { sessionId, location })).resolves.toMatchObject({ok:true});
      await waitFor(async () => updates.length === 1);
      expect(emitHint).toHaveBeenCalledWith('location:delivery-hint', { conversationId, sessionId, updatedAt });
      expect(updates[0]).toEqual({ conversationId, sessionId, location, updatedAt });
      let entered!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; });
      const resume = new Promise<void>(resolve => { release = resolve; });
      read.mockImplementationOnce(async () => {
        entered();
        await resume;
        return blocked ? null : { event: { conversationId, sessionId, location, updatedAt }, credentialVersion: 0 };
      });
      await expect(sharer.emitWithAck('location:share:update', { sessionId, location })).resolves.toMatchObject({ok:true});
      await Promise.race([started, sleep(2000).then(() => { throw new Error('Remote authorization did not start'); })]);
      blocked = true;
      release();
      await sleep(100);
      expect(updates).toHaveLength(1);
      // Restore authorization and send a positive marker via the same opaque path.
      blocked = false;
      await expect(sharer.emitWithAck('location:share:update', { sessionId, location })).resolves.toMatchObject({ok:true});
      await waitFor(async () => updates.length === 2);
    } finally {
      release?.();
      blocked = false;
      await Promise.all([sharer?.close(), peer?.close()]);
      await sleep(50);
      try { await second?.app.close(); } finally { await first?.app.close(); }
      if (previousMode === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
      else process.env.SOCKET_IO_REDIS_ADAPTER = previousMode;
    }
  });

  clusterTest('fences start, chat message and terminal delivery at the remote node using opaque lifecycle hints', async () => {
    blocked = false;
    const previousMode = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    const channel = 'nexus-qa-location-lifecycle-' + randomUUID();
    let first: Awaited<ReturnType<typeof createNode>> | undefined;
    let second: Awaited<ReturnType<typeof createNode>> | undefined;
    let sharer: SocketIoWireClient | undefined;
    let peer: SocketIoWireClient | undefined;
    let release: (() => void) | undefined;
    try {
      first = await createNode(channel);
      second = await createNode(channel);
      sharer = new SocketIoWireClient(first.url);
      peer = new SocketIoWireClient(second.url);
      const starts: LocationShareStartedEvent[] = [];
      const messages: ChatMessageEvent[] = [];
      const stops: LocationShareEndedEvent[] = [];
      peer.on<LocationShareStartedEvent>('location:share:started', event => starts.push(event));
      peer.on<ChatMessageEvent>('chat:message', event => messages.push(event));
      peer.on<LocationShareEndedEvent>('location:share:ended', event => stops.push(event));
      await Promise.all([sharer.connect(sharerId),peer.connect(peerId)]);
      await expect(sharer.emitWithAck('conversation:join',{conversationId})).resolves.toMatchObject({ok:true});
      const hint = jest.spyOn(first.gateway.server,'serverSideEmit');
      const startPayload = {conversationId,duration:'15m',location};
      await expect(sharer.emitWithAck('location:share:start',startPayload)).resolves.toMatchObject({ok:true});
      await waitFor(async () => starts.length===1 && messages.length===1);
      expect(hint).toHaveBeenCalledWith('location:lifecycle-hint',{kind:'started',conversationId,sessionId,messageId});
      expect(starts[0]).toEqual(lifecycleStart);
      expect(messages[0]).toEqual(lifecycleStart.message);
      await expect(sharer.emitWithAck('location:share:stop',{sessionId})).resolves.toMatchObject({ok:true});
      await waitFor(async () => stops.length===1);
      expect(hint).toHaveBeenCalledWith('location:lifecycle-hint',{kind:'ended',conversationId,sessionId,endedAt:updatedAt});
      expect(stops[0]).toEqual(lifecycleEnd);

      const remote = second.app.get(LocationShareService);
      for (const kind of ['started','ended'] as const) {
        let entered!: () => void;
        const reached = new Promise<void>(resolve => { entered=resolve; });
        const resume = new Promise<void>(resolve => { release=resolve; });
        if (kind==='started') {
          jest.spyOn(remote,'findStartForDelivery').mockImplementationOnce(async () => { entered(); await resume; return blocked?null:{event:lifecycleStart,credentialVersion:0}; });
          await expect(sharer.emitWithAck('location:share:start',startPayload)).resolves.toMatchObject({ok:true});
        } else {
          jest.spyOn(remote,'findEndedForDelivery').mockImplementationOnce(async () => { entered(); await resume; return blocked?null:{event:lifecycleEnd,credentialVersion:0}; });
          await expect(sharer.emitWithAck('location:share:stop',{sessionId})).resolves.toMatchObject({ok:true});
        }
        await Promise.race([reached,sleep(2000).then(()=>{throw new Error('Remote lifecycle authorization did not start');})]);
        blocked=true;
        release?.();
        await sleep(100);
        expect(starts).toHaveLength(1);
        expect(messages).toHaveLength(1);
        expect(stops).toHaveLength(1);
        blocked=false;
      }
    } finally {
      release?.();
      blocked=false;
      await Promise.all([sharer?.close(),peer?.close()]);
      await sleep(50);
      try { await second?.app.close(); } finally { await first?.app.close(); }
      if (previousMode===undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
      else process.env.SOCKET_IO_REDIS_ADAPTER=previousMode;
    }
  });

  clusterTest('withholds location fanout when authorization is revoked during pending persistence', async () => {
    blocked = false;
    const channel = 'nexus-qa-location-fence-' + randomUUID();
    const first = await createNode(channel);
    const previousMode = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    try {
      const second = await createNode(channel);
      const sharer = new SocketIoWireClient(first.url);
      const peer = new SocketIoWireClient(second.url);
      const updates: LocationShareUpdateEvent[] = [];
      const remove = peer.on<LocationShareUpdateEvent>('location:share:update', event => updates.push(event));
      let entered!: () => void;
      let release!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; });
      const resume = new Promise<void>(resolve => { release = resolve; });
      const update = jest.spyOn(first.app.get(LocationShareService), 'update');
      try {
        await Promise.all([sharer.connect(sharerId), peer.connect(peerId)]);
        const join = { conversationId };
        for (const client of [sharer, peer]) {
          await expect(client.emitWithAck('conversation:join', join))
            .resolves.toEqual({ ok: true, data: { joined: true } });
        }
        await expect(roomUserIds(first.gateway, 'convo:' + conversationId)).resolves.toEqual([sharerId, peerId]);
        update.mockImplementationOnce(async () => {
          entered();
          await resume;
          return { conversationId, updatedAt };
        });
        const pending = sharer.emitWithAck<AckResult<{ updatedAt: string }>>('location:share:update', { sessionId, location });
        try {
          await Promise.race([started, pending.then(() => { throw new Error('Location operation completed before the barrier'); })]);
          // Leave the remote room membership deliberately stale; only the current
          // authorization query can suppress the fanout after persistence resumes.
          blocked = true;
        } finally {
          release();
          await expect(pending).resolves.toEqual({ ok: true, data: { updatedAt } });
        }
        await expect(roomUserIds(first.gateway, 'convo:' + conversationId)).resolves.toEqual([sharerId, peerId]);
        const marker = { sessionId: randomUUID(), conversationId, location, updatedAt };
        first.gateway.server.to('user:' + peerId).emit('location:share:update', marker);
        await waitFor(async () => updates.some(event => event.sessionId === marker.sessionId));
        expect(updates).toEqual([marker]);
      } finally {
        release();
        update.mockRestore();
        remove();
        try {
          await Promise.all([sharer.close(), peer.close()]);
          await sleep(50);
        } finally { await second.app.close(); }
      }
    } finally {
      blocked = false;
      try { await first.app.close(); } finally {
        if (previousMode === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
        else process.env.SOCKET_IO_REDIS_ADAPTER = previousMode;
      }
    }
  });

  clusterTest('delivers post-commit revocation hints through Redis and preserves the renewed epoch', async () => {
    const subject = randomUUID();
    const otherSubject = randomUUID();
    const channel = 'nexus-qa-socket-' + randomUUID();
    const previousMode = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    const first = await createNode(channel);
    try {
      const second = await createNode(channel);
      const oldA = new SocketIoWireClient(first.url);
      const oldB = new SocketIoWireClient(second.url);
      const renewed = new SocketIoWireClient(second.url);
      const unaffected = new SocketIoWireClient(second.url);
      try {
        await Promise.all([oldA.connect(subject), oldB.connect(subject), unaffected.connect(otherSubject)]);
        await expect(roomUserIds(first.gateway, `user:${subject}`)).resolves.toEqual([subject, subject]);
        epochByUser.set(subject, 1);
        await renewed.connect(`${subject}:1`);
        first.app.get(SessionRevocationNotifier).notify(subject);
        await waitFor(async () =>
          (await first.gateway.server.local.in(`user:${subject}`).fetchSockets()).length === 0
          && (await second.gateway.server.local.in(`user:${subject}`).fetchSockets()).length === 1,
        );
        await expect(renewed.emitWithAck('event:join', { eventId: randomUUID() })).resolves.toEqual({ ok: true, data: { joined: true } });
        await expect(second.gateway.server.local.in(`user:${otherSubject}`).fetchSockets()).resolves.toHaveLength(1);
      } finally {
        epochByUser.delete(subject);
        try {
          await Promise.all([oldA, oldB, renewed, unaffected].map(client => client.close()));
          await sleep(50);
        } finally {
          await second.app.close();
        }
      }
    } finally {
      if (previousMode === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
      else process.env.SOCKET_IO_REDIS_ADAPTER = previousMode;
      await first.app.close();
    }
  });

  clusterTest('rejects stale session handshakes and evicts idle sockets on two nodes without Redis delivery', async () => {
    const subject = randomUUID();
    const otherSubject = randomUUID();
    const channel = 'nexus-qa-socket-' + randomUUID();
    const previousMode = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    const first = await createNode(channel);
    try {
      const second = await createNodeWithRedisClients(channel);
      const oldA = new SocketIoWireClient(first.url);
      const oldB = new SocketIoWireClient(second.url);
      const oldInbound = new SocketIoWireClient(second.url);
      const unaffected = new SocketIoWireClient(second.url);
      const reconnect = new SocketIoWireClient(first.url);
      const renewed = new SocketIoWireClient(first.url);
      const outbound: LocationShareUpdateEvent[] = [];
      const removeListener = oldB.on<LocationShareUpdateEvent>('location:share:update', event => outbound.push(event));
      try {
        await Promise.all([oldA.connect(subject), oldB.connect(subject), oldInbound.connect(subject), unaffected.connect(otherSubject)]);
        await expect(roomUserIds(first.gateway, `user:${subject}`)).resolves.toEqual([subject, subject, subject]);

        const restoreHints = suppressRedisHints(second.subscriber);
        try {
        expect(second.subscriber.status).toBe('ready');
        // Simulate a committed change and lose the actual Redis notification.
        epochByUser.set(subject, 1);
        first.app.get(SessionRevocationNotifier).notify(subject);
        await waitFor(async () => (await first.gateway.server.local.in(`user:${subject}`).fetchSockets()).length === 0);
        await expect(second.gateway.server.local.in(`user:${subject}`).fetchSockets()).resolves.toHaveLength(2);
        await expect(oldInbound.emitWithAck('event:join', { eventId: randomUUID() })).rejects.toThrow();
        await expect(reconnect.connect(subject)).rejects.toThrow('namespace connect failed');

        await renewed.connect(`${subject}:1`);
        await Promise.all([first.gateway.sweepSessionSockets(), second.gateway.sweepSessionSockets()]);
        await expect(first.gateway.server.local.in(`user:${subject}`).fetchSockets()).resolves.toHaveLength(1);
        await expect(second.gateway.server.local.in(`user:${subject}`).fetchSockets()).resolves.toHaveLength(0);
        await expect(second.gateway.server.local.in(`user:${otherSubject}`).fetchSockets()).resolves.toHaveLength(1);

        second.gateway.server.local.to(`user:${subject}`).emit('location:share:update', { sessionId, conversationId, location, updatedAt });
        await sleep(100);
        expect(outbound).toEqual([]);

        } finally { restoreHints(); }
        await expect(renewed.emitWithAck('event:join', { eventId: randomUUID() })).resolves.toEqual({ ok: true, data: { joined: true } });

        sessionDbUnavailable = true;
        await Promise.all([first.gateway.sweepSessionSockets(), second.gateway.sweepSessionSockets()]);
        await expect(first.gateway.server.local.fetchSockets()).resolves.toHaveLength(0);
        await expect(second.gateway.server.local.fetchSockets()).resolves.toHaveLength(0);
      } finally {
        sessionDbUnavailable = false;
        epochByUser.delete(subject);
        removeListener();
        try {
          await Promise.all([oldA, oldB, oldInbound, unaffected, reconnect, renewed].map(client => client.close()));
          await sleep(50);
        } finally {
          await second.app.close();
        }
      }
    } finally {
      if (previousMode === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
      else process.env.SOCKET_IO_REDIS_ADAPTER = previousMode;
      await first.app.close();
    }
  });

  clusterTest('evicts a peer connected to the second Redis-backed Socket.IO node after a block', async () => {
    blocked = false;
    const channel = 'nexus-qa-socket-' + randomUUID();
    const first = await createNode(channel);
    const previousMode = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    try {
      const second = await createNode(channel);
      const sharer = new SocketIoWireClient(first.url);
      const peer = new SocketIoWireClient(second.url);
      const updates: LocationShareUpdateEvent[] = [];
      const unsubscribe = peer.on<LocationShareUpdateEvent>('location:share:update', (update) => {
        updates.push(update);
      });
      const room = `convo:${conversationId}`;
      const join = { conversationId };
      const update = { sessionId, location };
      try {
        await Promise.all([sharer.connect(sharerId), peer.connect(peerId)]);
        for (const client of [sharer, peer]) {
          await expect(client.emitWithAck<AckResult<{ joined: true }>>('conversation:join', join))
            .resolves.toEqual({ ok: true, data: { joined: true } });
        }
        expect((await first.gateway.server.local.in(room).fetchSockets()).map(socket => socket.data.userId))
          .toEqual([sharerId]);
        expect((await second.gateway.server.local.in(room).fetchSockets()).map(socket => socket.data.userId))
          .toEqual([peerId]);
        await expect(roomUserIds(first.gateway, room)).resolves.toEqual([sharerId, peerId]);

        await expect(sharer.emitWithAck<AckResult<{ updatedAt: string }>>('location:share:update', update))
          .resolves.toEqual({ ok: true, data: { updatedAt } });
        await waitFor(async () => updates.length === 1);

        await first.blocks.block(peerId, sharerId);
        await waitFor(async () => (await second.gateway.server.local.in(room).fetchSockets()).length === 0);
        await expect(roomUserIds(first.gateway, room)).resolves.toEqual([]);
        await expect(peer.emitWithAck<AckResult<{ joined: true }>>('conversation:join', join))
          .resolves.toMatchObject({ ok: false, code: 'chat.forbidden' });

        await expect(sharer.emitWithAck<AckResult<{ updatedAt: string }>>('location:share:update', update))
          .resolves.toEqual({ ok: true, data: { updatedAt } });
        await sleep(100);
        expect(updates).toHaveLength(1);
      } finally {
        unsubscribe();
        try {
          await Promise.all([sharer.close(), peer.close()]);
          await sleep(50);
        } finally {
          await second.app.close();
        }
      }
    } finally {
      blocked = false;
      try { await first.app.close(); } finally {
        if (previousMode === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
        else process.env.SOCKET_IO_REDIS_ADAPTER = previousMode;
      }
    }
  });

  clusterTest('withholds location and removes stale membership on rejoin when Redis misses a block eviction', async () => {
    blocked = false;
    const channel = 'nexus-qa-socket-' + randomUUID();
    const first = await createNode(channel);
    const previousMode = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    try {
      const second = await createNodeWithRedisClients(channel);
      const sharer = new SocketIoWireClient(second.url);
      const peer = new SocketIoWireClient(second.url);
      const room = `convo:${conversationId}`;
      const join = { conversationId };
      const updates: LocationShareUpdateEvent[] = [];
      const unsubscribe = peer.on<LocationShareUpdateEvent>('location:share:update', (update) => {
        updates.push(update);
      });
      try {
        await Promise.all([sharer.connect(sharerId), peer.connect(peerId)]);
        for (const client of [sharer, peer]) {
          await expect(client.emitWithAck<AckResult<{ joined: true }>>('conversation:join', join))
            .resolves.toEqual({ ok: true, data: { joined: true } });
        }
        await expect(roomUserIds(first.gateway, room)).resolves.toEqual([sharerId, peerId]);

        const restoreHints = suppressRedisHints(second.subscriber);
        try {
        expect(second.subscriber.status).toBe('ready');
        await first.blocks.block(peerId, sharerId);

        const localUserIds = async () => (await second.gateway.server.local.in(room).fetchSockets())
          .map(socket => socket.data.userId).sort();
        await expect(localUserIds()).resolves.toEqual([sharerId, peerId]);
        await expect(sharer.emitWithAck<AckResult<{ updatedAt: string }>>('location:share:update', {
          sessionId,
          location,
        })).resolves.toEqual({ ok: true, data: { updatedAt } });

        // A direct local test message proves the peer can still receive packets.
        // Its arrival also lets us check the earlier update without a fixed wait.
        const marker = { sessionId: randomUUID(), conversationId, location, updatedAt };
        second.gateway.server.local.to(`user:${peerId}`).emit('location:share:update', marker);
        await waitFor(async () => updates.some(update => update.sessionId === marker.sessionId));
        expect(updates).toEqual([marker]);

        await expect(peer.emitWithAck<AckResult<{ joined: true }>>('conversation:join', join))
          .resolves.toMatchObject({ ok: false, code: 'chat.forbidden' });
        await expect(localUserIds()).resolves.toEqual([sharerId]);

        } finally { restoreHints(); }
        await waitFor(async () => (await roomUserIds(first.gateway, `user:${peerId}`)).includes(peerId));
        await expect(roomUserIds(first.gateway, room)).resolves.toEqual([sharerId]);
      } finally {
        unsubscribe();
        try {
          await Promise.all([sharer.close(), peer.close()]);
          await sleep(50);
        } finally {
          await second.app.close();
        }
      }
    } finally {
      blocked = false;
      try { await first.app.close(); } finally {
        if (previousMode === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
        else process.env.SOCKET_IO_REDIS_ADAPTER = previousMode;
      }
    }
  });

  clusterTest('isolates active transports after subscriber failure and rejects new connections until restart', async () => {
    const channel = 'nexus-qa-isolation-' + randomUUID();
    const node = await createNodeWithRedisClients(channel);
    const existing = new SocketIoWireClient(node.url);
    const expectUpgradeRefused = async () => {
      const url = new URL(node.url);
      url.protocol = 'http:';
      const status = await new Promise<number | undefined>((resolve, reject) => {
        const request = get(url, {
          headers: {
            Connection: 'Upgrade',
            Upgrade: 'websocket',
            'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
            'Sec-WebSocket-Version': '13',
          },
        }, response => {
          response.resume();
          resolve(response.statusCode);
        });
        request.once('upgrade', (_response, socket) => {
          socket.destroy();
          reject(new Error('Unexpected successful WebSocket upgrade'));
        });
        request.once('error', reject);
        request.setTimeout(2_000, () => request.destroy(new Error('WebSocket upgrade timed out')));
      });
      expect(status).toBe(400);
    };
    let replacement: Awaited<ReturnType<typeof createNode>> | undefined;
    try {
      await existing.connect(peerId);
      await waitFor(async () => (await node.gateway.server.local.fetchSockets()).length === 1);
      const ended = once(node.subscriber, 'end');
      node.subscriber.disconnect();
      await ended;
      await waitFor(async () => (await node.gateway.server.local.fetchSockets()).length === 0);
      await expectUpgradeRefused();
      await node.subscriber.connect();
      await expectUpgradeRefused();
      replacement = await createNode(channel);
      const fresh = new SocketIoWireClient(replacement.url);
      try {
        await fresh.connect(peerId);
        await waitFor(async () => (await replacement!.gateway.server.local.fetchSockets()).length === 1);
      } finally { await fresh.close(); }
    } finally {
      try { await existing.close(); }
      finally {
        try { await replacement?.app.close(); } finally { await node.app.close(); }
      }
    }
  });

  clusterTest('closes the NestJS node with an active socket while both Redis clients are offline', async () => {
    const node = await createNodeWithRedisClients('nexus-qa-socket-' + randomUUID());
    const client = new SocketIoWireClient(node.url);
    const presence = node.app.get(PresenceService);
    try {
      await client.connect(peerId);
      await expect(roomUserIds(node.gateway, `user:${peerId}`)).resolves.toEqual([peerId]);

      const clients = [node.publisher, node.subscriber];
      const disconnected = Promise.all(clients.map(redis => once(redis, 'end')));
      for (const redis of clients) redis.disconnect();
      await disconnected;
    } finally {
      try {
        await node.app.close();
      } finally {
        await client.close();
      }
    }

    expect(presence.markOffline).not.toHaveBeenCalled();
  });

  clusterTest('completes NestJS SIGTERM shutdown with an active socket and Redis offline', async () => {
    const child = fork(resolve(__dirname, '../../scripts/qa-socket-sigterm.cjs'), [], {
      execArgv: ['--unhandled-rejections=strict'],
    });
    const deadline = AbortSignal.timeout(15_000);
    const exited = once(child, 'exit', { signal: deadline });
    try {
      expect(await Promise.race([
        once(child, 'message', { signal: deadline }),
        exited,
      ])).toEqual(['ready for SIGTERM']);

      const shutdown = once(child, 'message', { signal: deadline });
      if (!child.kill('SIGTERM')) throw new Error('Socket.IO fixture exited before SIGTERM was sent');
      expect(await Promise.race([shutdown, exited])).toEqual(['shutdown complete']);
      expect(await exited).toEqual([null, 'SIGTERM']);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  }, 20_000);

});

/** Drop incoming Pub/Sub messages without changing Redis connection health. */
function suppressRedisHints(subscriber: Redis): () => void {
  const emit = subscriber.emit.bind(subscriber);
  const spy = jest.spyOn(subscriber, 'emit').mockImplementation((event, ...args) => {
    if (event === 'message' || event === 'messageBuffer' || event === 'pmessage' || event === 'pmessageBuffer') return false;
    return emit(event, ...args);
  });
  return () => spy.mockRestore();
}

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 2_000;
  do {
    if (await condition()) return;
    await sleep(25);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for the Redis adapter to propagate the event');
}

async function roomUserIds(gateway: RealtimeGateway, room: string): Promise<string[]> {
  const sockets = await gateway.server.in(room).fetchSockets();
  return sockets.map((socket) => socket.data.userId).sort();
}
