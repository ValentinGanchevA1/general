import 'reflect-metadata';

import { RealtimeGateway } from './realtime.gateway';

describe('RealtimeGateway — idle credential epoch revocation', () => {
  const subject = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  function socket(version?: number, expiresAt = Math.floor(Date.now() / 1000) + 60) {
    return { data: { userId: subject, credentialVersion: version, credentialExpiresAt: expiresAt }, disconnect: jest.fn() };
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
    const update = jest.fn().mockResolvedValue({ conversationId, updatedAt: '2026-12-03T00:00:00Z' });
    const start = jest.fn();
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    Object.assign(gateway, { chatRealtimeAccess: { getRecipientIds }, eventRoomAccess: { canView },
      locationShare: { start, update }, server: { to }, logger: { error: jest.fn(), warn: jest.fn() } });
    return { gateway, client, socket: client as unknown as Client, room, getRecipientIds, canView, emit, to, start, update };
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

  it('routes location updates only to fresh DM-authorized recipients', async () => {
    const h = setup();
    h.getRecipientIds.mockResolvedValueOnce([peer]);
    const payload = { sessionId: conversationId, location: { lat: 43.2, lng: 27.9 } } as Parameters<RealtimeGateway['onLocationShareUpdate']>[1];
    expect(await h.gateway.onLocationShareUpdate(h.socket, payload)).toMatchObject({ ok: true });
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to).toHaveBeenCalledTimes(1);
    expect(h.to).toHaveBeenCalledWith('user:' + peer);
    expect(h.emit).toHaveBeenCalledWith('location:share:update', expect.objectContaining({ sessionId: conversationId }));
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
    const old = { data: { userId: subject, credentialVersion: 1, credentialExpiresAt: expiry }, disconnect: jest.fn() };
    const fresh = { data: { userId: subject, credentialVersion: 2, credentialExpiresAt: expiry }, disconnect: jest.fn() };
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
      { id: 'allowed-socket', data: { userId: subject } },
      { id: 'revoked-socket', data: { userId: peer } },
    ]);
    const inRoom = jest.fn().mockReturnValue({ fetchSockets });
    const authorizedViewerIds = jest.fn().mockResolvedValue(new Set([subject]));
    const getRecipientIds = jest.fn().mockResolvedValue([subject]);
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    Object.assign(gateway, { server: { to, in: inRoom }, eventRoomAccess: { authorizedViewerIds },
      chatRealtimeAccess: { getRecipientIds }, logger: { error: jest.fn() } });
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
    await h.gateway.emitLocationShareEnded(eventId, 'session-1', 'blocked', '2026-12-03T00:00:00Z');
    expect(h.getRecipientIds).toHaveBeenCalledWith(eventId, true);
    expect(h.to.mock.calls).toEqual([['user:' + subject]]);
    expect(h.emit).toHaveBeenCalledWith('location:share:ended', expect.objectContaining({ reason: 'blocked', sessionId: 'session-1' }));
  });

  it('does not disclose location revocation when recipient lookup fails', async () => {
    const h = setup();
    h.getRecipientIds.mockRejectedValueOnce(new Error('authorization unavailable'));
    await expect(h.gateway.emitLocationShareEnded(eventId, 'session-1', 'blocked', '2026-12-03T00:00:00Z')).rejects.toThrow();
    expect(h.to).not.toHaveBeenCalled();
  });
});
