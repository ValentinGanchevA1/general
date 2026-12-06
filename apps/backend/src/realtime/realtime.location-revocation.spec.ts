import { RealtimeGateway } from './realtime.gateway';

const conversationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const sharerId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const peerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const location = { lat: 43.21357, lng: 27.93461 };

interface Delivered {
  event: string;
  payload: unknown;
}

const originalEnv = process.env;
beforeEach(() => { process.env = { ...originalEnv, NEXUS_REQUIRE_UGC_TERMS: 'false', NEXUS_REQUIRE_ADULT_AGE: 'false' }; });
afterEach(() => { process.env = originalEnv; });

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

  function fixture() {
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    const updatedAt = '2026-10-28T10:00:00.000Z';
    const sessionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const sockets = [
      ['sender-phone', sharerId, 2], ['peer-phone', peerId, 2],
      ['peer-tablet', peerId, 2], ['peer-stale', peerId, 1],
    ].map(([id, userId, version]) => ({
      id: String(id), rooms: new Set(['convo:' + conversationId]),
      data: { userId: String(userId), sessionEpoch: { subject: String(userId), version: Number(version), expiresAt: Math.floor(Date.now()/1000)+60 } },
      disconnect: jest.fn(),
    }));
    const received = new Map<string, Delivered[]>(sockets.map(s => [s.id, []]));
    const to = jest.fn((id: string) => ({
      emit: (event: string, payload: unknown) => received.get(id)?.push({ event, payload }),
    }));
    const getRecipientIds = jest.fn().mockResolvedValue([sharerId, peerId]);
    const findUpdateForDelivery = jest.fn().mockResolvedValue({ event: { conversationId, sessionId, updatedAt, location }, credentialVersion: 2 });
    const findEndedForDelivery = jest.fn().mockResolvedValue({ event: { conversationId, sessionId, endedAt: updatedAt, reason: 'blocked' }, credentialVersion: 2 });
    Object.assign(gateway, {
      chatRealtimeAccess: { getRecipientIds },
      locationShare: { update: jest.fn().mockResolvedValue({ conversationId, updatedAt }), findUpdateForDelivery, findEndedForDelivery },
      server: { local: { in: jest.fn().mockReturnValue({ fetchSockets: jest.fn().mockResolvedValue(sockets) }), to }, serverSideEmit: jest.fn() },
      locationDeliveriesInFlight: 0, locationDeliveryStopped: false,
      logger: { error: jest.fn(), warn: jest.fn() },
    });
    const update = () => gateway.onLocationShareUpdate({ data: { userId: sharerId } } as never, { sessionId, location });
    const end = () => gateway.emitLocationShareEnded(conversationId, sessionId, 'blocked', updatedAt);
    return { update, end, updatedAt, getRecipientIds, to, received, sockets, findUpdateForDelivery, findEndedForDelivery };
  }

  it('does not deliver precise updates to blocked peer sockets retaining stale conversation rooms', async () => {
    const h = fixture();
    h.getRecipientIds.mockResolvedValue([sharerId]);
    expect(await h.update()).toEqual({ ok: true, data: { updatedAt: h.updatedAt } });
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to.mock.calls).toEqual([['sender-phone']]);
    expect(h.received.get('sender-phone')).toEqual([{ event: 'location:share:update', payload: expect.objectContaining({ location }) }]);
    expect(h.received.get('peer-phone')).toEqual([]);
    expect(h.received.get('peer-tablet')).toEqual([]);
  });

  it('emits no precise location when all recipients lose conversation access', async () => {
    const h = fixture();
    h.getRecipientIds.mockResolvedValue([]);
    expect(await h.update()).toMatchObject({ ok: true });
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to).not.toHaveBeenCalled();
  });

  it('fails closed without emitting GPS if recipient authorization fails', async () => {
    const h = fixture();
    h.getRecipientIds.mockRejectedValue(new Error('authorization database unavailable'));
    expect(await h.update()).toMatchObject({ ok: false });
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to).not.toHaveBeenCalled();
  });

  it('does not leak ended-session metadata to a revoked peer via stale rooms', async () => {
    const h = fixture();
    h.getRecipientIds.mockResolvedValue([sharerId]);
    await h.end();
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to.mock.calls).toEqual([['sender-phone']]);
    expect(h.received.get('peer-phone')).toEqual([]);
    expect(h.received.get('peer-tablet')).toEqual([]);
  });

  it('fails closed on ended-session recipient authorization failure', async () => {
    const h = fixture();
    h.getRecipientIds.mockRejectedValue(new Error('database unavailable'));
    await expect(h.end()).rejects.toThrow('database unavailable');
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to).not.toHaveBeenCalled();
  });

  it('delivers to both current devices of an authorized peer without using conversation rooms', async () => {
    const h = fixture();
    expect(await h.update()).toMatchObject({ ok: true });
    expect(h.getRecipientIds).toHaveBeenCalledWith(conversationId, true);
    expect(h.to.mock.calls).toEqual([['sender-phone'], ['peer-phone'], ['peer-tablet']]);
    expect(h.sockets[3]!.disconnect).toHaveBeenCalledWith(true);
    expect(h.received.get('peer-stale')).toEqual([]);
  });

  it('drops delivery when destination snapshot authorization is revoked', async () => {
    const h = fixture();
    h.findUpdateForDelivery.mockResolvedValue(null);
    expect(await h.update()).toMatchObject({ ok: true });
    expect(h.to).not.toHaveBeenCalled();
  });
});
