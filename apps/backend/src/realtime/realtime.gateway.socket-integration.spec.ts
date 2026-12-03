import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import type { AddressInfo } from 'node:net';

import type { AckResult, EventPollDelta, LocationShareUpdateEvent } from '@g88/shared';

import { RealtimeGateway } from './realtime.gateway';
import { EventRoomAccessService } from './event-room-access.service';
import { RealtimeEmitterService } from './realtime-emitter.service';
import { WsJwtGuard } from './ws-jwt.guard';
import { AdultEligibilityService } from '../modules/auth/adult-eligibility.service';
import { UgcTermsAcceptanceService } from '../modules/auth/ugc-terms-acceptance.service';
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

const NAMESPACE = '/realtime';
const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sharerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const peerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const sessionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const location = { lat: 43.21357, lng: 27.93461 };
const updatedAt = '2026-10-28T20:00:00.000Z';

interface WireMessageEvent {
  data: unknown;
}

interface WireCloseEvent {
  code: number;
  reason: string;
}

interface WireWebSocket {
  onmessage: ((event: WireMessageEvent) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: WireCloseEvent) => void) | null;
  send(data: string): void;
  close(): void;
}

type WireWebSocketConstructor = new (url: string) => WireWebSocket;

interface AckWaiter {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Minimal Engine.IO v4 + Socket.IO v4 websocket client for integration tests.
 * It deliberately covers only namespace connect, event ACKs and server events,
 * keeping the backend test independent from a sibling workspace client package.
 */
class SocketIoWireClient {
  private socket: WireWebSocket | null = null;
  private nextAckId = 1;
  private readonly ackWaiters = new Map<number, AckWaiter>();
  private readonly eventHandlers = new Map<string, Set<(payload: unknown) => void>>();
  private connectResolve: (() => void) | null = null;
  private connectReject: ((error: Error) => void) | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;

  constructor(private readonly url: string) {}

  connect(token: string): Promise<void> {
    const WebSocketCtor = (
      globalThis as unknown as { WebSocket: WireWebSocketConstructor }
    ).WebSocket;
    if (!WebSocketCtor) {
      return Promise.reject(new Error('Node WebSocket is unavailable'));
    }

    return new Promise<void>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
      this.connectTimer = setTimeout(() => {
        this.failConnect(new Error('Timed out connecting Socket.IO test client'));
      }, 3_000);

      const socket = new WebSocketCtor(this.url);
      this.socket = socket;
      socket.onmessage = (event) => this.handleTransportMessage(String(event.data), token);
      socket.onerror = () => this.failConnect(new Error('Socket.IO test websocket failed'));
      socket.onclose = (event) => {
        if (!this.intentionalClose) {
          const error = new Error(
            `Socket.IO test websocket closed unexpectedly (${event.code} ${event.reason})`,
          );
          this.failConnect(error);
          this.rejectOutstandingAcks(error);
        }
      };
    });
  }

  emitWithAck<T>(event: string, payload: unknown): Promise<T> {
    const socket = this.requireSocket();
    const ackId = this.nextAckId++;
    const packet = `42${NAMESPACE},${ackId}${JSON.stringify([event, payload])}`;

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ackWaiters.delete(ackId);
        reject(new Error(`Timed out waiting for ${event} ACK`));
      }, 3_000);
      this.ackWaiters.set(ackId, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      socket.send(packet);
    });
  }

  on<T>(event: string, handler: (payload: T) => void): () => void {
    const wrapped = (payload: unknown): void => handler(payload as T);
    const handlers = this.eventHandlers.get(event) ?? new Set<(payload: unknown) => void>();
    handlers.add(wrapped);
    this.eventHandlers.set(event, handlers);
    return () => handlers.delete(wrapped);
  }

  close(): void {
    this.intentionalClose = true;
    this.clearConnectTimer();
    this.rejectOutstandingAcks(new Error('Socket.IO test client closed'));
    this.socket?.close();
    this.socket = null;
  }

  private handleTransportMessage(raw: string, token: string): void {
    for (const frame of raw.split('\x1e')) {
      if (frame === '2') {
        this.requireSocket().send('3');
        continue;
      }
      if (frame.startsWith('0')) {
        this.requireSocket().send(`40${NAMESPACE},${JSON.stringify({ token })}`);
        continue;
      }
      if (!frame.startsWith('4')) continue;
      this.handleSocketIoPacket(frame.slice(1));
    }
  }

  private handleSocketIoPacket(packet: string): void {
    const connectPrefix = `0${NAMESPACE},`;
    if (packet.startsWith(connectPrefix)) {
      this.clearConnectTimer();
      const resolve = this.connectResolve;
      this.connectResolve = null;
      this.connectReject = null;
      resolve?.();
      return;
    }

    const connectErrorPrefix = `4${NAMESPACE},`;
    if (packet.startsWith(connectErrorPrefix)) {
      this.failConnect(new Error(`Socket.IO namespace connect failed: ${packet}`));
      return;
    }

    const ackPrefix = `3${NAMESPACE},`;
    if (packet.startsWith(ackPrefix)) {
      this.handleAck(packet.slice(ackPrefix.length));
      return;
    }

    const eventPrefix = `2${NAMESPACE},`;
    if (packet.startsWith(eventPrefix)) {
      this.handleEvent(packet.slice(eventPrefix.length));
    }
  }

  private handleAck(body: string): void {
    const match = /^(\d+)(\[.*\])$/s.exec(body);
    if (!match) return;
    const ackId = Number(match[1]);
    const payload = this.parseArray(match[2]);
    const waiter = this.ackWaiters.get(ackId);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    this.ackWaiters.delete(ackId);
    waiter.resolve(payload[0]);
  }

  private handleEvent(body: string): void {
    const payload = this.parseArray(body);
    const event = payload[0];
    if (typeof event !== 'string') return;
    const handlers = this.eventHandlers.get(event);
    if (!handlers) return;
    for (const handler of handlers) handler(payload[1]);
  }

  private parseArray(value: string | undefined): unknown[] {
    if (!value) return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  }

  private requireSocket(): WireWebSocket {
    if (!this.socket) throw new Error('Socket.IO test client is not connected');
    return this.socket;
  }

  private failConnect(error: Error): void {
    this.clearConnectTimer();
    const reject = this.connectReject;
    this.connectResolve = null;
    this.connectReject = null;
    reject?.(error);
  }

  private clearConnectTimer(): void {
    if (!this.connectTimer) return;
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }

  private rejectOutstandingAcks(error: Error): void {
    for (const waiter of this.ackWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.ackWaiters.clear();
  }
}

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
  let locationStart: jest.Mock;
  let locationUpdate: jest.Mock;
  let locationStop: jest.Mock;
  let termsAcceptance: jest.Mock<Promise<boolean>, [string]>;
  let getRecipientIds: jest.Mock<Promise<string[]>, [string, boolean?]>;
  const clients: SocketIoWireClient[] = [];

  beforeAll(async () => {
    locationStart = jest.fn();
    locationUpdate = jest.fn(async () => ({ conversationId, updatedAt }));
    locationStop = jest.fn(async () => ({ conversationId, endedAt: updatedAt }));
    termsAcceptance = jest.fn(async (_userId: string): Promise<boolean> => true);
    getRecipientIds = jest.fn(async (
      _conversationId: string,
      _dmOnly?: boolean,
    ): Promise<string[]> => blocked ? [] : [sharerId, peerId]);
    const dbQuery = jest.fn(async (sql: string, params?: unknown[]): Promise<unknown[]> => {
      if (sql.includes('deleted_at IS NULL AND auth_version = $2')) return [{ id: params?.[0] }];
      if (sql.includes('id = ANY($1::uuid[])') && Array.isArray(params?.[0])) {
        return (params[0] as string[]).map(id => ({ id, auth_version: 0 }));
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
        { provide: AdultEligibilityService, useValue: { assertEligible: jest.fn(async () => undefined) } },
        { provide: UgcTermsAcceptanceService, useValue: { hasCurrentAcceptance: termsAcceptance } },
        BlocksService,
        {
          provide: PresenceService,
          useValue: { markOffline: jest.fn(async () => undefined) },
        },
        {
          provide: DiscoveryPresencePublisher,
          useValue: { clear: jest.fn(), publishHeartbeat: jest.fn() },
        },
        { provide: ChatService, useValue: {} },
        { provide: ChatRealtimeAccessService, useValue: { getRecipientIds } },
        {
          provide: GroupConversationsService,
          useValue: { leaveSharedGroupsForBlock: jest.fn(async (): Promise<string[]> => []) },
        },
        { provide: LocationShareService, useValue: { start: locationStart, update: locationUpdate, stop: locationStop } },
        { provide: NotificationsService, useValue: {} },
        { provide: ChallengesService, useValue: { increment: jest.fn(async () => undefined) } },
        { provide: FriendsService, useValue: friends },
        {
          provide: JwtService,
          useValue: { verify: jest.fn((token: string) => ({ sub: token, exp: Math.floor(Date.now() / 1000) + 3600 })) },
        },
        { provide: getDataSourceToken(), useValue: { query: dbQuery } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    gateway = app.get(RealtimeGateway);
    blocks = app.get(BlocksService);

    const httpServer = app.getHttpServer() as { address(): AddressInfo | string | null };
    const address = httpServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected an ephemeral TCP address for Socket.IO integration test');
    }
    socketUrl = `ws://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=websocket`;
  });

  afterAll(async () => {
    for (const client of clients) client.close();
    await sleep(25);
    await app.close();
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
      host.close();
      revokedViewer.close();
      await sleep(40);
    }
  });

  it.each(['missing', 'unavailable'] as const)(
    'denies live location start/update when Terms are %s, but permits stop',
    async (scenario) => {
      const previous = process.env.NEXUS_REQUIRE_UGC_TERMS;
      process.env.NEXUS_REQUIRE_UGC_TERMS = 'true';
      blocked = false;
      locationStart.mockClear();
      locationUpdate.mockClear();
      locationStop.mockClear();
      termsAcceptance.mockClear();
      if (scenario === 'missing') {
        termsAcceptance.mockResolvedValue(false);
      } else {
        termsAcceptance.mockRejectedValue(new Error('Terms lookup unavailable'));
      }
      const sharer = new SocketIoWireClient(socketUrl);
      const peer = new SocketIoWireClient(socketUrl);
      clients.push(sharer, peer);
      const deliveries: unknown[] = [];
      const offStarted = peer.on('location:share:started', (event) => deliveries.push(event));
      const offUpdated = peer.on('location:share:update', (event) => deliveries.push(event));
      const offChat = peer.on('chat:message', (event) => deliveries.push(event));
      try {
        await Promise.all([sharer.connect(sharerId), peer.connect(peerId)]);
        await expect(sharer.emitWithAck('conversation:join', { conversationId }))
          .resolves.toEqual({ ok: true, data: { joined: true } });
        const code = scenario === 'missing'
          ? 'legal.terms_acceptance_required'
          : 'legal.terms_acceptance_unavailable';
        await expect(sharer.emitWithAck('location:share:start', {
          conversationId, duration: '15m', location,
        })).resolves.toMatchObject({ ok: false, code });
        await expect(sharer.emitWithAck('location:share:update', {
          sessionId, location,
        })).resolves.toMatchObject({ ok: false, code });
        expect(locationStart).not.toHaveBeenCalled();
        expect(locationUpdate).not.toHaveBeenCalled();
        expect(termsAcceptance.mock.calls).toEqual([[sharerId], [sharerId]]);
        await expect(sharer.emitWithAck('location:share:stop', { sessionId }))
          .resolves.toEqual({ ok: true, data: { ended: true } });
        expect(locationStop).toHaveBeenCalledWith(sharerId, sessionId);
        expect(termsAcceptance).toHaveBeenCalledTimes(2);
        await sleep(70);
        expect(deliveries).toEqual([]);

        termsAcceptance.mockResolvedValue(true);
        await expect(sharer.emitWithAck('location:share:update', { sessionId, location }))
          .resolves.toEqual({ ok: true, data: { updatedAt } });
        expect(locationUpdate).toHaveBeenCalledWith(sharerId, sessionId, location);
      } finally {
        offStarted();
        offUpdated();
        offChat();
        sharer.close();
        peer.close();
        termsAcceptance.mockReset().mockResolvedValue(true);
        if (previous === undefined) delete process.env.NEXUS_REQUIRE_UGC_TERMS;
        else process.env.NEXUS_REQUIRE_UGC_TERMS = previous;
      }
    },
  );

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

});

async function roomUserIds(gateway: RealtimeGateway, room: string): Promise<string[]> {
  const sockets = await gateway.server.in(room).fetchSockets();
  return sockets.map((socket) => socket.data.userId).sort();
}
