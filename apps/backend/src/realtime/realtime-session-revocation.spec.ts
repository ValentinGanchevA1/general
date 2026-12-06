import 'reflect-metadata';

import { RealtimeGateway } from './realtime.gateway';

describe('RealtimeGateway — idle credential epoch revocation', () => {
  const subject = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  function socket(version?: number, expiresAt = Math.floor(Date.now() / 1000) + 60) {
    return { data: { userId: subject, sessionEpoch: { subject, version, expiresAt } }, disconnect: jest.fn() };
  }

  function setup(sockets: ReturnType<typeof socket>[]) {
    const local = { fetchSockets: jest.fn().mockResolvedValue(sockets), disconnectSockets: jest.fn() };
    const query = jest.fn().mockResolvedValue([{ id: subject, auth_version: 2 }]);
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    Object.assign(gateway, {
      server: { local },
      db: { query },
      logger: { warn: jest.fn() },
      sessionSweepTimer: null,
      sessionSweepWatchdog: null,
      sessionSweepRunning: false,
      ageSweepTimer: null,
    });
    return { gateway, local, query };
  }

  it('evicts stale, expired and unverified sockets while keeping the current epoch', async () => {
    const current = socket(2);
    const stale = socket(1);
    const expired = socket(2, 1);
    const missing = socket();
    const { gateway, query, local } = setup([current, stale, expired, missing]);
    await gateway.sweepSessionSockets();
    expect(query).toHaveBeenCalledWith(expect.stringContaining('auth_version'), [[subject]]);
    expect(current.disconnect).not.toHaveBeenCalled();
    for (const rejected of [stale, expired, missing]) expect(rejected.disconnect).toHaveBeenCalledWith(true);
    expect(local.disconnectSockets).not.toHaveBeenCalled();
  });

  it('rejects a socket whose canonical epoch is bound to another subject', async () => {
    const wrong = socket(2);
    wrong.data.sessionEpoch.subject = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const { gateway, query } = setup([wrong]);
    await gateway.sweepSessionSockets();
    expect(wrong.disconnect).toHaveBeenCalledWith(true);
    expect(query).not.toHaveBeenCalled();
  });

  it('does not apply a late sweep result after teardown', async () => {
    const current = socket(2);
    const { gateway, query, local } = setup([current]);
    let finish!: (rows: Array<{ id: string; auth_version: number }>) => void;
    query.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = gateway.sweepSessionSockets();
    await Promise.resolve();
    gateway.onModuleDestroy();
    finish([]);
    await pending;
    expect(current.disconnect).not.toHaveBeenCalled();
    expect(local.disconnectSockets).not.toHaveBeenCalled();
  });

  it('disconnects deleted accounts', async () => {
    const current = socket(2);
    const { gateway, query } = setup([current]);
    query.mockResolvedValueOnce([]);
    await gateway.sweepSessionSockets();
    expect(current.disconnect).toHaveBeenCalledWith(true);
  });

  it('fails closed on database failure', async () => {
    const { gateway, query, local } = setup([socket(2)]);
    query.mockRejectedValueOnce(new Error('database unavailable'));
    await gateway.sweepSessionSockets();
    expect(local.disconnectSockets).toHaveBeenCalledWith(true);
  });

  it('fails closed within the query deadline without overlapping a hung read', async () => {
    jest.useFakeTimers();
    const { gateway, query, local } = setup([socket(2)]);
    let finish: ((rows: Array<{ id: string; auth_version: number }>) => void) | undefined;
    query.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    try {
      const pending = gateway.sweepSessionSockets();
      await Promise.resolve();
      expect(query).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(2_000);
      expect(local.disconnectSockets).toHaveBeenCalledWith(true);
      await gateway.sweepSessionSockets();
      expect(query).toHaveBeenCalledTimes(1);
      finish?.([{ id: subject, auth_version: 2 }]);
      await pending;
    } finally {
      gateway.onModuleDestroy();
      jest.useRealTimers();
    }
  });

  it('does not query the database without connected sockets', async () => {
    const { gateway, query } = setup([]);
    await gateway.sweepSessionSockets();
    expect(query).not.toHaveBeenCalled();
  });
});

describe('RealtimeGateway — subject hints and privacy boundaries', () => {
  const subject = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const peer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  type Client = Parameters<RealtimeGateway['onConversationJoin']>[0];
  const conversationId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  function setup() {
    const room = 'convo:' + conversationId;
    const client = {
      data: { userId: subject, rooms: new Set<string>() },
      rooms: new Set<string>(),
      join: jest.fn().mockResolvedValue(undefined),
      leave: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn(),
    };
    const getRecipientIds = jest.fn().mockResolvedValue([subject, peer]);
    const canView = jest.fn().mockResolvedValue(true);
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const updatedAt = '2026-12-03T00:00:00Z';
    const update = jest.fn().mockResolvedValue({ conversationId, updatedAt });
    const start = jest.fn();
    const startEvent = { session: { id: conversationId, conversationId }, message: { id: subject, conversationId, body: 'fixture', location: null } };
    const findStartForDelivery = jest.fn().mockResolvedValue({ event: startEvent, credentialVersion: 2 });
    const event = { conversationId, sessionId: conversationId, updatedAt, location: { lat: 43.2, lng: 27.9 } };
    const findUpdateForDelivery = jest.fn().mockResolvedValue({ event, credentialVersion: 2 });
    const localSocket = { id: 'peer-socket', data: { userId: peer, sessionEpoch: { subject: peer, version: 2,
      expiresAt: Math.floor(Date.now() / 1000) + 60 } }, disconnect: jest.fn() };
    const fetchSockets = jest.fn().mockResolvedValue([localSocket]);
    const local = { in: jest.fn().mockReturnValue({ fetchSockets }), to };
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    Object.assign(gateway, { chatRealtimeAccess: { getRecipientIds }, eventRoomAccess: { canView },
      locationShare: { start, update, findUpdateForDelivery, findStartForDelivery }, server: { to, local },
      pushToOfflineParticipants: jest.fn().mockResolvedValue(undefined),
      locationDeliveriesInFlight: 0, locationDeliveryStopped: false, logger: { error: jest.fn(), warn: jest.fn() } });
    return { gateway, client, socket: client as unknown as Client, room, getRecipientIds, canView, emit, to, start, update, findUpdateForDelivery, findStartForDelivery, startEvent, localSocket, fetchSockets };
  }

  it('removes a stale conversation subscription when authorization is denied', async () => {
    const h = setup();
    h.client.data.rooms.add(h.room);
    h.getRecipientIds.mockResolvedValueOnce([peer]);
    expect(await h.gateway.onConversationJoin(h.socket, { conversationId })).toMatchObject({ ok: false, code: 'chat.forbidden' });
    expect(h.client.join).not.toHaveBeenCalled();
    expect(h.client.leave).toHaveBeenCalledWith(h.room);
    expect(h.client.data.rooms.has(h.room)).toBe(false);
  });

  it('rolls back a conversation join if access changes during adapter join', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([subject]).mockResolvedValueOnce([peer]);
    expect(await h.gateway.onConversationJoin(h.socket, { conversationId })).toMatchObject({ ok: false });
    expect(h.client.join).toHaveBeenCalledWith(h.room);
    expect(h.client.leave).toHaveBeenCalledWith(h.room);
    expect(h.client.data.rooms.has(h.room)).toBe(false);
  });

  it('disconnects when a revoked event join cannot be rolled back', async () => {
    const h = setup();
    h.canView.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    h.client.leave.mockRejectedValueOnce(new Error('adapter unavailable'));
    expect(await h.gateway.onEventJoin(h.socket, { eventId: conversationId })).toMatchObject({ ok: false });
    expect(h.client.disconnect).toHaveBeenCalledWith(true);
  });

  it('rejects location sharing start outside the conversation room', async () => {
    const h = setup();
    const payload = { conversationId } as Parameters<RealtimeGateway['onLocationShareStart']>[1];
    expect(await h.gateway.onLocationShareStart(h.socket, payload)).toMatchObject({ ok: false, code: 'chat.forbidden' });
    expect(h.start).not.toHaveBeenCalled();
    expect(h.to).not.toHaveBeenCalled();
  });

  it.each(['authorized','revoked','stale epoch'] as const)('fences both started and chat message events for %s', async mode => {
    const h = setup();
    h.client.rooms.add(h.room);
    h.start.mockResolvedValueOnce(h.startEvent);
    h.getRecipientIds.mockResolvedValueOnce([peer]);
    if (mode === 'revoked') h.findStartForDelivery.mockResolvedValueOnce(null);
    if (mode === 'stale epoch') h.localSocket.data.sessionEpoch.version = 1;
    expect(await h.gateway.onLocationShareStart(h.socket, { conversationId, duration:'15m', location:{lat:43.2,lng:27.9} })).toMatchObject({ok:true});
    expect(h.findStartForDelivery).toHaveBeenCalledWith(conversationId, conversationId, peer, subject);
    if (mode === 'authorized') {
      expect(h.to.mock.calls).toEqual([['peer-socket']]);
      expect(h.emit.mock.calls).toEqual([['location:share:started',h.startEvent],['chat:message',h.startEvent.message]]);
    } else {
      expect(h.emit).not.toHaveBeenCalled();
      if (mode === 'stale epoch') expect(h.localSocket.disconnect).toHaveBeenCalledWith(true);
    }
  });

  it('routes location updates only to fresh DM-authorized recipients', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([peer]);
    const payload = { sessionId: conversationId, location: { lat: 43.2, lng: 27.9 } } as Parameters<RealtimeGateway['onLocationShareUpdate']>[1];
    expect(await h.gateway.onLocationShareUpdate(h.socket, payload)).toMatchObject({ ok: true });
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to).toHaveBeenCalledTimes(1);
    expect(h.to).toHaveBeenCalledWith('peer-socket');
    expect(h.findUpdateForDelivery).toHaveBeenCalledWith(conversationId, conversationId, peer, '2026-12-03T00:00:00Z');
    expect(h.emit).toHaveBeenCalledWith('location:share:update', expect.objectContaining({ sessionId: conversationId }));
  });

  it.each(['revoked', 'stale epoch', 'database error'] as const)('drops destination location delivery for %s', async reason => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([peer]);
    if (reason === 'revoked') h.findUpdateForDelivery.mockResolvedValueOnce(null);
    if (reason === 'stale epoch') h.localSocket.data.sessionEpoch.version = 1;
    if (reason === 'database error') h.findUpdateForDelivery.mockRejectedValueOnce(new Error('unavailable'));
    const payload = { sessionId: conversationId, location: { lat: 43.2, lng: 27.9 } };
    expect(await h.gateway.onLocationShareUpdate(h.socket, payload)).toMatchObject({ ok: true });
    expect(h.emit).not.toHaveBeenCalled();
    if (reason === 'stale epoch') expect(h.localSocket.disconnect).toHaveBeenCalledWith(true);
  });

  it('evicts a stale location socket while still delivering to renewed sockets for the same recipient', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([peer]);
    const stale = {
      id: 'stale-socket', data: { ...h.localSocket.data, sessionEpoch: { ...h.localSocket.data.sessionEpoch, version: 1 } }, disconnect: jest.fn(),
    };
    const secondCurrent = {
      id: 'second-current-socket', data: { ...h.localSocket.data }, disconnect: jest.fn(),
    };
    const unrelated = {
      id: 'unrelated-socket', data: { ...h.localSocket.data, userId: subject }, disconnect: jest.fn(),
    };
    h.fetchSockets.mockResolvedValueOnce([stale, h.localSocket, unrelated, secondCurrent]);
    const payload = { sessionId: conversationId, location: { lat: 43.2, lng: 27.9 } };
    expect(await h.gateway.onLocationShareUpdate(h.socket, payload)).toMatchObject({ ok: true });
    expect(stale.disconnect).toHaveBeenCalledWith(true);
    expect(h.localSocket.disconnect).not.toHaveBeenCalled();
    expect(secondCurrent.disconnect).not.toHaveBeenCalled();
    expect(h.to.mock.calls).toEqual([['peer-socket'], ['second-current-socket']]);
    expect(h.emit).toHaveBeenCalledTimes(2);
    expect(h.findUpdateForDelivery).toHaveBeenCalledTimes(1);
  });

  it('rechecks socket expiry after the authorized location snapshot is read', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([peer]);
    h.findUpdateForDelivery.mockImplementationOnce(async () => {
      h.localSocket.data.sessionEpoch.expiresAt = 1;
      return {
        credentialVersion: 2,
        event: { conversationId, sessionId: conversationId, updatedAt: '2026-12-03T00:00:00Z', location: { lat: 43.2, lng: 27.9 } },
      };
    });
    const payload = { sessionId: conversationId, location: { lat: 43.2, lng: 27.9 } };
    expect(await h.gateway.onLocationShareUpdate(h.socket, payload)).toMatchObject({ ok: true });
    expect(h.localSocket.disconnect).toHaveBeenCalledWith(true);
    expect(h.to).not.toHaveBeenCalled();
    expect(h.emit).not.toHaveBeenCalled();
  });

  it('never falls back to room broadcast when location authorization fails', async () => {
    const h = setup();
    h.getRecipientIds.mockRejectedValueOnce(new Error('authorization unavailable'));
    const payload = { sessionId: conversationId, location: { lat: 43.2, lng: 27.9 } } as Parameters<RealtimeGateway['onLocationShareUpdate']>[1];
    expect(await h.gateway.onLocationShareUpdate(h.socket, payload)).toMatchObject({ ok: false });
    expect(h.to).not.toHaveBeenCalled();
  });

  it('subject hint evicts stale sockets, retains renewed ones and fails closed on DB error', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const expiry = Math.floor(Date.now() / 1000) + 60;
    const old = { data: { userId: subject, sessionEpoch: { subject, version: 1, expiresAt: expiry } }, disconnect: jest.fn() };
    const fresh = { data: { userId: subject, sessionEpoch: { subject, version: 2, expiresAt: expiry } }, disconnect: jest.fn() };
    const localRoom = { fetchSockets: jest.fn().mockResolvedValue([old, fresh]), disconnectSockets: jest.fn() };
    const query = jest.fn().mockResolvedValue([{ id: subject, auth_version: 2 }]);
    const inRoom = jest.fn().mockReturnValue(localRoom);
    Object.assign(gateway, { server: { local: { in: inRoom } }, db: { query }, sessionSubjectChecks: new Set<string>() });
    const recheck = (gateway as unknown as { recheckSessionSubject(subject: unknown): Promise<void> }).recheckSessionSubject.bind(gateway);
    await recheck('invalid-subject');
    expect(inRoom).not.toHaveBeenCalled();
    await recheck(subject);
    expect(inRoom).toHaveBeenCalledWith('user:' + subject);
    expect(old.disconnect).toHaveBeenCalledWith(true);
    expect(fresh.disconnect).not.toHaveBeenCalled();
    query.mockRejectedValueOnce(new Error('offline'));
    await recheck(subject);
    expect(localRoom.disconnectSockets).toHaveBeenCalledWith(true);
  });
});

describe('RealtimeGateway — outbound authorization regressions', () => {
  const subject = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const peer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const eventId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  function setup() {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const fetchSockets = jest.fn().mockResolvedValue([
      { id: 'allowed-socket', data: { userId: subject, sessionEpoch: { subject: subject, version: 2, expiresAt: Math.floor(Date.now()/1000)+60 } }, disconnect: jest.fn() },
      { id: 'revoked-socket', data: { userId: peer, sessionEpoch: { subject: peer, version: 2, expiresAt: Math.floor(Date.now()/1000)+60 } }, disconnect: jest.fn() },
    ]);
    const inRoom = jest.fn().mockReturnValue({ fetchSockets });
    const authorizedViewerIds = jest.fn().mockResolvedValue(new Set([subject]));
    const getRecipientIds = jest.fn().mockResolvedValue([subject]);
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const findEndedForDelivery = jest.fn().mockResolvedValue({
      credentialVersion:2, event:{ conversationId:eventId, sessionId:eventId, reason:'blocked', endedAt:'2026-12-03T00:00:00Z' },
    });
    Object.assign(gateway, { server: { to, in: inRoom, local:{in:inRoom,to} }, eventRoomAccess: { authorizedViewerIds },
      locationShare:{findEndedForDelivery}, locationDeliveriesInFlight:0, locationDeliveryStopped:false,
      chatRealtimeAccess: { getRecipientIds }, logger: { error: jest.fn(), warn: jest.fn() } });
    return { gateway, emit, to, fetchSockets, inRoom, authorizedViewerIds, getRecipientIds };
  }

  it('sends poll deltas to authorized sockets, not stale event rooms', async () => {
    const h = setup();
    const delta = { eventId } as Parameters<RealtimeGateway['emitEventPoll']>[0];
    await h.gateway.emitEventPoll(delta);
    expect(h.inRoom).toHaveBeenCalledWith('event:' + eventId);
    expect(h.authorizedViewerIds).toHaveBeenCalledWith(eventId, [subject, peer], undefined);
    expect(h.to).toHaveBeenCalledTimes(1);
    expect(h.to).toHaveBeenCalledWith('allowed-socket');
    expect(h.emit).toHaveBeenCalledWith('event:poll', delta);
  });

  it('passes question author and question ID restrictions to recipient authorization', async () => {
    const h = setup();
    const question = { eventId, userId: peer } as Parameters<RealtimeGateway['emitEventQuestion']>[0];
    const upvote = { eventId, questionId: 'question-1' } as Parameters<RealtimeGateway['emitEventQuestionUpvote']>[0];
    await h.gateway.emitEventQuestion(question);
    await h.gateway.emitEventQuestionUpvote(upvote);
    expect(h.authorizedViewerIds).toHaveBeenNthCalledWith(1, eventId, [subject, peer], { authorId: peer });
    expect(h.authorizedViewerIds).toHaveBeenNthCalledWith(2, eventId, [subject, peer], { questionId: 'question-1' });
    expect(h.to.mock.calls).toEqual([['allowed-socket'], ['allowed-socket']]);
  });

  it('drops event deltas if authorization fails or there are no sockets', async () => {
    const h = setup();
    const delta = { eventId } as Parameters<RealtimeGateway['emitEventPoll']>[0];
    h.authorizedViewerIds.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(h.gateway.emitEventPoll(delta)).resolves.toBeUndefined();
    h.fetchSockets.mockResolvedValueOnce([]);
    await h.gateway.emitEventPoll(delta);
    expect(h.authorizedViewerIds).toHaveBeenCalledTimes(1);
    expect(h.to).not.toHaveBeenCalled();
  });

  it('routes location revocation only to freshly authorized DM recipients', async () => {
    const h = setup();
    await h.gateway.emitLocationShareEnded(eventId, eventId, 'blocked', '2026-12-03T00:00:00Z');
    expect(h.getRecipientIds).toHaveBeenCalledWith(eventId, true);
    expect(h.to.mock.calls).toEqual([['allowed-socket']]);
    expect(h.emit).toHaveBeenCalledWith('location:share:ended', expect.objectContaining({ reason: 'blocked', sessionId: eventId }));
  });

  it('does not disclose location revocation when recipient lookup fails', async () => {
    const h = setup();
    h.getRecipientIds.mockRejectedValueOnce(new Error('authorization unavailable'));
    await expect(h.gateway.emitLocationShareEnded(eventId, eventId, 'blocked', '2026-12-03T00:00:00Z')).rejects.toThrow();
    expect(h.to).not.toHaveBeenCalled();
  });
});

describe('RealtimeGateway — presence, chat and notification privacy', () => {
  const subject = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const peer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const revoked = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const conversationId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  type Client = Parameters<RealtimeGateway['onChatSend']>[0];
  function setup() {
    const room = 'convo:' + conversationId;
    const client = {
      id: 'socket-1', data: { userId: subject, rooms: new Set<string>([room]), friendPresenceAnnounced: false },
      rooms: new Set<string>([room]), join: jest.fn().mockResolvedValue(undefined),
      leave: jest.fn().mockResolvedValue(undefined), disconnect: jest.fn(),
    };
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const fetchSockets = jest.fn().mockResolvedValue([]);
    const query = jest.fn().mockResolvedValue([{ id: peer, auth_version: 2 }]);
    const inRoom = jest.fn().mockReturnValue({ fetchSockets });
    const getRecipientIds = jest.fn().mockResolvedValue([subject, peer]);
    const notifyMessageFrom = jest.fn().mockResolvedValue(undefined);
    const listAuthorizedPresenceRecipients = jest.fn().mockResolvedValue([]);
    const markOffline = jest.fn().mockResolvedValue(undefined);
    const clear = jest.fn();
    const heartbeat = jest.fn().mockResolvedValue({ cellId: 'new', prevCellId: 'old', lat: 43.213456, lng: 27.934567 });
    const publishHeartbeat = jest.fn().mockResolvedValue(undefined);
    const message = { conversationId, body: 'fixture' };
    const persist = jest.fn().mockResolvedValue(message);
    const increment = jest.fn().mockResolvedValue(undefined);
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    Object.assign(gateway, { db: { query }, server: { to, in: inRoom }, chatRealtimeAccess: { getRecipientIds },
      notifications: { notifyMessageFrom }, friends: { listAuthorizedPresenceRecipients },
      presence: { markOffline, heartbeat }, discoveryPresence: { clear, publishHeartbeat },
      chat: { persist }, challenges: { increment }, logger: { error: jest.fn(), warn: jest.fn(), log: jest.fn() } });
    return { gateway, client, socket: client as unknown as Client, room, emit, to, fetchSockets, inRoom,
      getRecipientIds, notifyMessageFrom, listAuthorizedPresenceRecipients, markOffline, clear, heartbeat,
      publishHeartbeat, message, persist, increment, query };
  }

  it('sends only neutral invalidation to current authorized friendship recipients', async () => {
    const h = setup();
    const listPresenceInvalidationRecipients = jest.fn().mockResolvedValue([peer]);
    Object.assign(h.gateway, { friends: { listPresenceInvalidationRecipients } });
    const invalidate = (h.gateway as unknown as { invalidateFriendPresence(id: string): Promise<void> }).invalidateFriendPresence.bind(h.gateway);
    await invalidate(subject);
    expect(listPresenceInvalidationRecipients).toHaveBeenCalledWith(subject);
    expect(h.to.mock.calls).toEqual([['user:' + peer]]);
    expect(h.emit.mock.calls).toEqual([['friend:presence:invalidated']]);
    h.emit.mockClear();
    listPresenceInvalidationRecipients.mockRejectedValueOnce(new Error('unavailable'));
    await invalidate(subject);
    expect(h.emit).not.toHaveBeenCalled();
  });

  it('does not announce online presence when the user opted out', async () => {
    const h = setup();
    const notify = (h.gateway as unknown as { notifyFriendsPresence(id: string, online: boolean): Promise<void> }).notifyFriendsPresence.bind(h.gateway);
    await notify(subject, true);
    expect(h.listAuthorizedPresenceRecipients).toHaveBeenCalledTimes(1);
    expect(h.listAuthorizedPresenceRecipients).toHaveBeenCalledWith(subject);
    expect(h.to).not.toHaveBeenCalled();
  });

  it('does not disclose offline presence after a privacy opt-out', async () => {
    const h = setup();
    h.client.data.friendPresenceAnnounced = true;
    await h.gateway.handleDisconnect(h.socket);
    await Promise.resolve();
    expect(h.markOffline).toHaveBeenCalledWith(subject);
    expect(h.listAuthorizedPresenceRecipients).toHaveBeenCalledTimes(1);
    expect(h.listAuthorizedPresenceRecipients).toHaveBeenCalledWith(subject);
    expect(h.to).not.toHaveBeenCalled();
  });

  it('announces offline presence to current friends only when privacy allows it', async () => {
    const h = setup();
    h.listAuthorizedPresenceRecipients.mockResolvedValueOnce([peer]);
    const notify = (h.gateway as unknown as { notifyFriendsPresence(id: string, online: boolean): Promise<void> }).notifyFriendsPresence.bind(h.gateway);
    await notify(subject, false);
    expect(h.to.mock.calls).toEqual([['user:' + peer]]);
    expect(h.emit).toHaveBeenCalledWith('friend:presence', { userId: subject, online: false });
  });

  it('fails closed when the friend privacy lookup fails', async () => {
    const h = setup();
    h.listAuthorizedPresenceRecipients.mockRejectedValueOnce(new Error('privacy lookup failed'));
    const notify = (h.gateway as unknown as { notifyFriendsPresence(id: string, online: boolean): Promise<void> }).notifyFriendsPresence.bind(h.gateway);
    await notify(subject, true);
    expect(h.to).not.toHaveBeenCalled();
  });

  it('announces allowed presence only to returned friend IDs', async () => {
    const h = setup();
    h.listAuthorizedPresenceRecipients.mockResolvedValueOnce([peer]);
    const notify = (h.gateway as unknown as { notifyFriendsPresence(id: string, online: boolean): Promise<void> }).notifyFriendsPresence.bind(h.gateway);
    await notify(subject, true);
    expect(h.to.mock.calls).toEqual([['user:' + peer]]);
    expect(h.emit).toHaveBeenCalledWith('friend:presence', { userId: subject, online: true });
  });

  it('uses only the final authorized snapshot after concurrent privacy or membership changes', async () => {
    const h = setup();
    let allowed = [peer, revoked];
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    h.listAuthorizedPresenceRecipients.mockImplementationOnce(async () => {
      entered();
      await resume;
      return [...allowed];
    });
    const notify = (h.gateway as unknown as { notifyFriendsPresence(id: string, online: boolean): Promise<void> }).notifyFriendsPresence.bind(h.gateway);
    const pending = notify(subject, true);
    await started;
    try {
      allowed = [peer];
    } finally {
      release();
      await pending;
    }
    expect(h.listAuthorizedPresenceRecipients).toHaveBeenCalledTimes(1);
    expect(h.to.mock.calls).toEqual([['user:' + peer]]);
    expect(h.emit).toHaveBeenCalledWith('friend:presence', { userId: subject, online: true });
    expect(h.to).not.toHaveBeenCalledWith('user:' + revoked);
  });

  it('isolates legacy cell broadcasts while retaining cell subscriptions and viewer-safe discovery', async () => {
    const h = setup();
    h.client.data.rooms.add('cell:old');
    const payload = { location: { lat: 43.213456, lng: 27.934567 } } as Parameters<RealtimeGateway['onPresenceUpdate']>[1];
    expect(await h.gateway.onPresenceUpdate(h.socket, payload)).toMatchObject({ ok: true, data: { cellId: 'new' } });
    expect(h.client.leave).toHaveBeenCalledWith('cell:old');
    expect(h.client.data.rooms.has('cell:old')).toBe(false);
    expect(h.client.data.rooms.has('cell:new')).toBe(true);
    expect(h.client.data.rooms.has(h.room)).toBe(true);
    expect(h.emit.mock.calls.some(args => args[0] === 'presence:delta')).toBe(false);
    expect(h.to).not.toHaveBeenCalledWith('cell:old');
    expect(h.to).not.toHaveBeenCalledWith('cell:new');
    expect(h.publishHeartbeat).toHaveBeenCalledWith(subject, { lat: 43.213456, lng: 27.934567 });
  });

  it('does not emit presence when heartbeat fails', async () => {
    const h = setup();
    h.heartbeat.mockRejectedValueOnce(new Error('heartbeat unavailable'));
    const payload = { location: { lat: 43.2, lng: 27.9 } } as Parameters<RealtimeGateway['onPresenceUpdate']>[1];
    expect(await h.gateway.onPresenceUpdate(h.socket, payload)).toMatchObject({ ok: false, code: 'presence.failed' });
    expect(h.to).not.toHaveBeenCalled();
    expect(h.publishHeartbeat).not.toHaveBeenCalled();
  });

  it('rejects chat before persistence without the conversation subscription', async () => {
    const h = setup();
    h.client.rooms.clear();
    expect(await h.gateway.onChatSend(h.socket, { conversationId, body: 'fixture', clientMessageId: 'fixture-message' })).toMatchObject({ ok: false, code: 'chat.forbidden' });
    expect(h.persist).not.toHaveBeenCalled();
    expect(h.to).not.toHaveBeenCalled();
  });

  it('delivers persisted chat only to fresh recipients and never to stale conversation rooms', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([peer]).mockResolvedValueOnce([]);
    const expiresAt = Math.floor(Date.now() / 1000) + 60;
    const candidate = (id: string, userId: string, credentialVersion: number, credentialExpiresAt = expiresAt) =>
      ({ id, data: { userId, sessionEpoch: { subject: userId, version: credentialVersion, expiresAt: credentialExpiresAt } } });
    h.fetchSockets.mockResolvedValueOnce([
      candidate('current-peer', peer, 2),
      candidate('revoked-epoch', peer, 1),
      candidate('expired-peer', peer, 2, 1),
      candidate('unauthorized-user', revoked, 2),
      { id: 'missing-credential', data: { userId: peer } },
    ]);
    expect(await h.gateway.onChatSend(h.socket, { conversationId, body: 'fixture', clientMessageId: 'fixture-message' })).toMatchObject({ ok: true });
    expect(h.persist).toHaveBeenCalledWith(conversationId, subject, 'fixture');
    expect(h.inRoom).toHaveBeenCalledWith(['user:' + peer]);
    expect(h.query).toHaveBeenCalledWith(expect.stringContaining('auth_version'), [[peer]]);
    expect(h.to.mock.calls).toEqual([['current-peer']]);
    expect(h.emit.mock.calls).toEqual([['chat:message', h.message]]);
    expect(h.notifyMessageFrom).not.toHaveBeenCalled();
  });

  it('drops persisted chat realtime delivery on credential lookup outage', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([peer]).mockResolvedValueOnce([]);
    h.fetchSockets.mockResolvedValueOnce([{ id: 'peer-socket', data: {
      userId: peer, sessionEpoch: { subject: peer, version: 2, expiresAt: Math.floor(Date.now() / 1000) + 60 },
    } }]);
    h.query.mockRejectedValueOnce(new Error('credential database unavailable'));
    expect(await h.gateway.onChatSend(h.socket, { conversationId, body: 'fixture', clientMessageId: 'fixture-message' })).toMatchObject({ ok: true });
    expect(h.persist).toHaveBeenCalledTimes(1);
    expect(h.query).toHaveBeenCalledTimes(1);
    expect(h.to).not.toHaveBeenCalled();
    expect(h.emit).not.toHaveBeenCalled();
    expect(h.notifyMessageFrom).not.toHaveBeenCalled();
  });

  it('does not fall back to chat broadcast or push on failed recipient lookup', async () => {
    const h = setup();
    h.getRecipientIds.mockRejectedValueOnce(new Error('recipient lookup failed'));
    expect(await h.gateway.onChatSend(h.socket, { conversationId, body: 'fixture', clientMessageId: 'fixture-message' })).toMatchObject({ ok: false });
    expect(h.to).not.toHaveBeenCalled();
    expect(h.notifyMessageFrom).not.toHaveBeenCalled();
  });

  it('notifies only authorized offline peers, never sender, online peer or revoked peer', async () => {
    const h = setup();
    const offline = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    h.getRecipientIds.mockResolvedValueOnce([subject, peer, offline])
      .mockResolvedValueOnce([subject, peer, offline]);
    h.fetchSockets.mockResolvedValueOnce([{ id: 'online-socket' }]).mockResolvedValueOnce([]);
    const push = (h.gateway as unknown as { pushToOfflineParticipants(id: string, sender: string, body: string, dmOnly?: boolean): Promise<void> }).pushToOfflineParticipants.bind(h.gateway);
    await push(conversationId, subject, 'fixture', true);
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.inRoom.mock.calls).toEqual([['user:' + peer], ['user:' + offline]]);
    expect(h.notifyMessageFrom.mock.calls).toEqual([[offline, subject, 'fixture', conversationId]]);
    expect(h.notifyMessageFrom).not.toHaveBeenCalledWith(revoked, subject, 'fixture', conversationId);
  });

  it('does not push to a peer removed while the cluster presence lookup is pending', async () => {
    const h = setup();
    let currentRecipients = [subject, peer];
    h.getRecipientIds.mockImplementation(async () => [...currentRecipients]);
    let release!: (sockets: unknown[]) => void;
    let entered!: () => void;
    const lookupStarted = new Promise<void>(resolve => { entered = resolve; });
    h.fetchSockets.mockImplementationOnce(() => new Promise<unknown[]>(resolve => {
      release = resolve;
      entered();
    }));
    const push = (h.gateway as unknown as { pushToOfflineParticipants(id: string, sender: string, body: string, dmOnly?: boolean): Promise<void> }).pushToOfflineParticipants.bind(h.gateway);
    const delivery = push(conversationId, subject, 'fixture', true);
    await lookupStarted;
    try {
      currentRecipients = [subject];
    } finally {
      release([]);
      await delivery;
    }
    expect(h.getRecipientIds.mock.calls).toEqual([[conversationId, true], [conversationId, true]]);
    expect(h.notifyMessageFrom).not.toHaveBeenCalled();
  });

  it('does not push to any peer if the sender lost membership after the initial lookup', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([subject, peer]).mockResolvedValueOnce([peer]);
    const push = (h.gateway as unknown as { pushToOfflineParticipants(id: string, sender: string, body: string): Promise<void> }).pushToOfflineParticipants.bind(h.gateway);
    await push(conversationId, subject, 'fixture');
    expect(h.getRecipientIds).toHaveBeenCalledTimes(2);
    expect(h.notifyMessageFrom).not.toHaveBeenCalled();
  });

  it('fails closed when the final offline recipient authorization lookup fails', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([subject, peer]).mockRejectedValueOnce(new Error('authorization unavailable'));
    const push = (h.gateway as unknown as { pushToOfflineParticipants(id: string, sender: string, body: string): Promise<void> }).pushToOfflineParticipants.bind(h.gateway);
    await push(conversationId, subject, 'fixture');
    expect(h.getRecipientIds).toHaveBeenCalledTimes(2);
    expect(h.notifyMessageFrom).not.toHaveBeenCalled();
  });

  it('suppresses offline notification on recipient or cluster presence lookup failure', async () => {
    const h = setup();
    const push = (h.gateway as unknown as { pushToOfflineParticipants(id: string, sender: string, body: string): Promise<void> }).pushToOfflineParticipants.bind(h.gateway);
    h.getRecipientIds.mockRejectedValueOnce(new Error('authorization unavailable'));
    await push(conversationId, subject, 'fixture');
    expect(h.inRoom).not.toHaveBeenCalled();
    h.fetchSockets.mockRejectedValueOnce(new Error('cluster unavailable'));
    await push(conversationId, subject, 'fixture');
    expect(h.notifyMessageFrom).not.toHaveBeenCalled();
  });

  it('keeps presence when another socket is connected or cluster presence is unknown', async () => {
    const h = setup();
    h.fetchSockets.mockResolvedValueOnce([{ id: 'other-socket' }]).mockRejectedValueOnce(new Error('cluster unavailable'));
    await h.gateway.handleDisconnect(h.socket);
    await h.gateway.handleDisconnect(h.socket);
    expect(h.markOffline).not.toHaveBeenCalled();
    expect(h.clear).not.toHaveBeenCalled();
    expect(h.to).not.toHaveBeenCalled();
  });

  it('clears presence only after the last socket and suppresses unannounced friend status', async () => {
    const h = setup();
    h.fetchSockets.mockResolvedValueOnce([{ id: h.client.id }]);
    await h.gateway.handleDisconnect(h.socket);
    expect(h.markOffline).toHaveBeenCalledWith(subject);
    expect(h.clear).toHaveBeenCalledWith(subject);
    expect(h.to).not.toHaveBeenCalled();
  });
  it('skips a revoked offline recipient while continuing to a still-authorized peer', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([subject, revoked, peer])
      .mockResolvedValueOnce([subject, peer]).mockResolvedValueOnce([subject, peer]);
    const push = (h.gateway as unknown as { pushToOfflineParticipants(id: string, sender: string, body: string): Promise<void> }).pushToOfflineParticipants.bind(h.gateway);
    await push(conversationId, subject, 'fixture');
    expect(h.inRoom.mock.calls).toEqual([['user:' + revoked], ['user:' + peer]]);
    expect(h.getRecipientIds).toHaveBeenCalledTimes(3);
    expect(h.notifyMessageFrom.mock.calls).toEqual([[peer, subject, 'fixture', conversationId]]);
  });

  it('stops location sharing without broadcasting to a revoked recipient', async () => {
    const h = setup();
    const endedAt = '2026-12-04T00:00:00Z';
    const stop = jest.fn().mockResolvedValue({ conversationId, endedAt });
    const event = { sessionId: conversationId, conversationId, reason: 'stopped', endedAt };
    const findEndedForDelivery = jest.fn().mockResolvedValue({event,credentialVersion:2});
    const sockets = [subject,peer].map(userId=>({id:'local-'+userId,data:{userId,sessionEpoch:{subject:userId,version:2,expiresAt:Math.floor(Date.now()/1000)+60}},disconnect:jest.fn()}));
    Object.assign(h.gateway, { locationShare: { stop,findEndedForDelivery },
      locationDeliveriesInFlight:0, locationDeliveryStopped:false,
      server:{to:h.to,local:{to:h.to,in:jest.fn().mockReturnValue({fetchSockets:jest.fn().mockResolvedValue(sockets)})}} });
    h.getRecipientIds.mockResolvedValueOnce([subject]);
    const result = await h.gateway.onLocationShareStop(h.socket, { sessionId: conversationId });
    expect(result).toEqual({ ok: true, data: { ended: true } });
    expect(stop).toHaveBeenCalledWith(subject, conversationId);
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to.mock.calls).toEqual([['local-' + subject]]);
    expect(findEndedForDelivery).toHaveBeenCalledWith(conversationId,conversationId,subject,endedAt);
    expect(h.emit).toHaveBeenCalledWith('location:share:ended', event);
  });

  it('never broadcasts a location stop when final recipient authorization fails', async () => {
    const h = setup();
    const stop = jest.fn().mockResolvedValue({ conversationId, endedAt: '2026-12-04T00:00:00Z' });
    Object.assign(h.gateway, { locationShare: { stop } });
    h.getRecipientIds.mockRejectedValueOnce(new Error('authorization unavailable'));
    expect(await h.gateway.onLocationShareStop(h.socket, { sessionId: conversationId })).toMatchObject({ ok: false });
    expect(h.to).not.toHaveBeenCalled();
  });

});
