import { RealtimeGateway } from './realtime.gateway';

const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sharerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const peerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const sessionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const updatedAt = '2026-10-28T10:00:00.000Z';
const location = { lat: 43.21357, lng: 27.93461 };

function credentialSocket(id: string, userId: string) {
  return { id, data: { userId, sessionEpoch: { subject: userId, version: 0, expiresAt: Math.floor(Date.now() / 1000) + 3600 } } };
}

function credentialFixture(to: jest.Mock, sockets = [
  credentialSocket('sender-phone', sharerId),
  credentialSocket('peer-phone', peerId),
  credentialSocket('peer-tablet', peerId),
]) {
  return {
    server: { local: { to, in: jest.fn().mockReturnValue({ fetchSockets: jest.fn().mockResolvedValue(sockets) }) } },
    locationDeliveriesInFlight: 0,
    db: { query: jest.fn(async (_sql: string, params: [string[]]) => params[0].map(id => ({ id, auth_version: 0 }))) },
    logger: { error: jest.fn(), warn: jest.fn() },
  };
}

function updateSnapshot() {
  return jest.fn().mockResolvedValue({
    event: { conversationId, sessionId, location, updatedAt }, credentialVersion: 0,
  });
}

interface Delivered {
  event: string;
  payload: unknown;
}

describe('RealtimeGateway live location multi-socket revocation', () => {
  it('rejects conversation rejoin after a block or participant removal', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const join = jest.fn();
    const leave = jest.fn();
    const client = { data: { userId: peerId, rooms: new Set<string>() }, join, leave };
    const getRecipientIds = jest.fn().mockResolvedValue([sharerId]);
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      logger: { error: jest.fn() },
    });

    await expect(gateway.onConversationJoin(client as never, { conversationId }))
      .resolves.toMatchObject({ ok: false, code: 'chat.forbidden' });
    expect(join).not.toHaveBeenCalled();
    expect(client.data.rooms.size).toBe(0);
    expect(getRecipientIds).toHaveBeenCalledWith(conversationId, false);

    getRecipientIds.mockResolvedValue([]);
    await expect(gateway.onConversationJoin(client as never, { conversationId }))
      .resolves.toMatchObject({ ok: false, code: 'chat.forbidden' });
    expect(join).not.toHaveBeenCalled();
    expect(leave).toHaveBeenCalledTimes(2);
    expect(leave).toHaveBeenCalledWith(`convo:${conversationId}`);
  });

  it('removes a stale tracked subscription even when the first access check fails', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const room = `convo:${conversationId}`;
    const rooms = new Set([room, `user:${peerId}`]);
    const trackedRooms = new Set([room]);
    const leave = jest.fn(async (target: string): Promise<void> => {
      rooms.delete(target);
    });
    const client = { rooms, data: { userId: peerId, rooms: trackedRooms }, leave };
    const getRecipientIds = jest.fn().mockRejectedValue(new Error('authorization query unavailable'));
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      logger: { error: jest.fn() },
    });

    await expect(gateway.onConversationJoin(client as never, { conversationId }))
      .resolves.toMatchObject({ ok: false });
    expect(leave).toHaveBeenCalledWith(room);
    expect(rooms.has(room)).toBe(false);
    expect(trackedRooms.has(room)).toBe(false);
    expect(rooms.has(`user:${peerId}`)).toBe(true);
  });

  it('does not deliver precise updates to blocked peer sockets retaining stale conversation rooms', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const received = new Map<string, Delivered[]>();
    const sockets = [
      { id: 'sender-phone', rooms: new Set([`user:${sharerId}`, `convo:${conversationId}`]) },
      { id: 'peer-phone', rooms: new Set([`user:${peerId}`, `convo:${conversationId}`]) },
      { id: 'peer-tablet', rooms: new Set([`user:${peerId}`, `convo:${conversationId}`]) },
    ];
    for (const socket of sockets) received.set(socket.id, []);

    const getRecipientIds = jest.fn().mockResolvedValue([sharerId]);
    const update = jest.fn().mockResolvedValue({
      conversationId,
      updatedAt: '2026-10-28T10:00:00.000Z',
    });
    const to = jest.fn((room: string) => ({
      emit: (event: string, payload: unknown) => {
        for (const socket of sockets) {
          if (socket.id === room || socket.rooms.has(room)) received.get(socket.id)!.push({ event, payload });
        }
      },
    }));
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      locationShare: { update, findUpdateForDelivery: updateSnapshot() },
      ...credentialFixture(to),
    });

    const result = await gateway.onLocationShareUpdate(
      { data: { userId: sharerId } } as never,
      { sessionId: sessionId, location },
    );
    expect(result).toEqual({ ok: true, data: { updatedAt: '2026-10-28T10:00:00.000Z' } });
    expect(getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith('sender-phone');
    expect(received.get('sender-phone')).toEqual([
      { event: 'location:share:update', payload: expect.objectContaining({ location }) },
    ]);
    expect(received.get('peer-phone')).toEqual([]);
    expect(received.get('peer-tablet')).toEqual([]);
  });

  it('emits no precise location when all recipients lose conversation access', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const to = jest.fn().mockReturnValue({ emit: jest.fn() });
    const getRecipientIds = jest.fn().mockResolvedValue([]);
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      locationShare: { update: jest.fn().mockResolvedValue({ conversationId, updatedAt }), findUpdateForDelivery: updateSnapshot() },
      ...credentialFixture(to),
    });
    await expect(gateway.onLocationShareUpdate(
      { data: { userId: sharerId } } as never,
      { sessionId: sessionId, location },
    )).resolves.toMatchObject({ ok: true });
    expect(getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(to).not.toHaveBeenCalled();
  });

  it('fails closed without emitting GPS if recipient authorization fails', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const to = jest.fn().mockReturnValue({ emit: jest.fn() });
    const getRecipientIds = jest.fn().mockRejectedValue(new Error('authorization database unavailable'));
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      locationShare: { update: jest.fn().mockResolvedValue({ conversationId, updatedAt }), findUpdateForDelivery: updateSnapshot() },
      ...credentialFixture(to),
    });
    await expect(gateway.onLocationShareUpdate(
      { data: { userId: sharerId } } as never,
      { sessionId: sessionId, location },
    )).resolves.toMatchObject({ ok: false });
    expect(getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(to).not.toHaveBeenCalled();
  });

  it('does not leak ended-session metadata to a revoked peer via stale rooms', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const to = jest.fn().mockReturnValue({ emit: jest.fn() });
    const getRecipientIds = jest.fn().mockResolvedValue([sharerId]);
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      locationShare: { findEndedForDelivery: jest.fn().mockResolvedValue({
        event: { conversationId, sessionId, endedAt: updatedAt, reason: 'blocked' }, credentialVersion: 0,
      }) },
      ...credentialFixture(to),
    });

    await gateway.emitLocationShareEnded(conversationId, sessionId, 'blocked', updatedAt);
    expect(getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith('sender-phone');
    expect(to).not.toHaveBeenCalledWith('peer-phone');
    expect(to).not.toHaveBeenCalledWith('peer-tablet');
  });

  it('fails closed on ended-session recipient authorization failure', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const to = jest.fn().mockReturnValue({ emit: jest.fn() });
    const getRecipientIds = jest.fn().mockRejectedValue(new Error('database unavailable'));
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      server: { to },
    });
    await expect(gateway.emitLocationShareEnded(conversationId, sessionId, 'expired', updatedAt))
      .rejects.toThrow('database unavailable');
    expect(getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(to).not.toHaveBeenCalled();
  });

  it('delivers to both devices of an authorized peer without using conversation rooms', async () => {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const to = jest.fn().mockReturnValue({ emit: jest.fn() });
    const getRecipientIds = jest.fn().mockResolvedValue([sharerId, peerId]);
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      locationShare: { update: jest.fn().mockResolvedValue({ conversationId, updatedAt }), findUpdateForDelivery: updateSnapshot() },
      ...credentialFixture(to),
    });
    await expect(gateway.onLocationShareUpdate(
      { data: { userId: sharerId } } as never,
      { sessionId: sessionId, location },
    )).resolves.toMatchObject({ ok: true });
    expect(getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(to.mock.calls.map(([room]: [string]) => room)).toEqual([
      'sender-phone',
      'peer-phone',
      'peer-tablet',
    ]);
  });
});