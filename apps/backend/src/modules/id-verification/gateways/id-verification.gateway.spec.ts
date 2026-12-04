import type { JwtService } from '@nestjs/jwt';
import type { Socket } from 'socket.io';
import type { DataSource } from 'typeorm';

import { IdVerificationGateway } from './id-verification.gateway';

interface SocketHarness {
  socket: Socket;
  join: jest.Mock;
  disconnect: jest.Mock;
}

function createSocket(token?: string): SocketHarness {
  const join = jest.fn().mockResolvedValue(undefined);
  const disconnect = jest.fn();
  const socket = {
    handshake: { auth: token ? { token } : {} },
    connected: true,
    data: {},
    join,
    disconnect,
  } as unknown as Socket;
  return { socket, join, disconnect };
}

describe('IdVerificationGateway admin authorization', () => {
  const originalAdminIds = process.env.ADMIN_USER_IDS;
  const originalJwtSecret = process.env.JWT_SECRET;
  let verify: jest.Mock;
  let query: jest.Mock;
  let gateway: IdVerificationGateway;

  beforeEach(() => {
    process.env.ADMIN_USER_IDS = '11111111-1111-4111-8111-111111111111';
    process.env.JWT_SECRET = 'test-secret';
    verify = jest.fn();
    query = jest.fn().mockResolvedValue([{ id: '11111111-1111-4111-8111-111111111111' }]);
    gateway = new IdVerificationGateway({ verify } as unknown as JwtService, { query } as unknown as DataSource);
  });

  afterEach(() => {
    if (originalAdminIds === undefined) delete process.env.ADMIN_USER_IDS;
    else process.env.ADMIN_USER_IDS = originalAdminIds;
    if (originalJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalJwtSecret;
  });

  it('disconnects clients with no token', async () => {
    const { socket, join, disconnect } = createSocket();

    await gateway.handleConnection(socket);

    expect(verify).not.toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('disconnects clients with an invalid JWT', async () => {
    verify.mockImplementation(() => {
      throw new Error('invalid token');
    });
    const { socket, join, disconnect } = createSocket('bad-token');

    await gateway.handleConnection(socket);

    expect(join).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('disconnects authenticated users who are not admins', async () => {
    verify.mockReturnValue({ sub: '22222222-2222-4222-8222-222222222222', exp: Math.floor(Date.now() / 1000) + 3600 });
    const { socket, join, disconnect } = createSocket('valid-token');

    await gateway.handleConnection(socket);

    expect(join).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  it('joins only configured admins to the admins room', async () => {
    verify.mockReturnValue({ sub: '11111111-1111-4111-8111-111111111111', exp: Math.floor(Date.now() / 1000) + 3600 });
    const { socket, join, disconnect } = createSocket('valid-token');

    await gateway.handleConnection(socket);

    expect(verify).toHaveBeenCalledWith('valid-token', { secret: 'test-secret' });
    expect(join).toHaveBeenCalledWith('admins');
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('rejects a revoked admin before joining the admin room', async () => {
    verify.mockReturnValue({ sub: '11111111-1111-4111-8111-111111111111', auth_version: 2, exp: Math.floor(Date.now() / 1000) + 3600 });
    query.mockResolvedValueOnce([]);
    const { socket, join, disconnect } = createSocket('valid-token');
    await gateway.handleConnection(socket);
    expect(join).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledWith(true);
  });

  const update = { id: 'verification-1', userId: 'user-1', status: 'pending' as const };

  function deliveryHarness() {
    const subject = '11111111-1111-4111-8111-111111111111';
    const sessionEpoch = { subject, version: 3, expiresAt: Math.floor(Date.now() / 1000) + 3600 };
    const sockets = [
      { id: 'current', data: { userId: subject, sessionEpoch }, disconnect: jest.fn() },
      { id: 'stale', data: { userId: subject, sessionEpoch: { ...sessionEpoch, version: 2 } }, disconnect: jest.fn() },
      { id: 'expired', data: { userId: subject, sessionEpoch: { ...sessionEpoch, expiresAt: 1 } }, disconnect: jest.fn() },
      { id: 'missing', data: {}, disconnect: jest.fn() },
      { id: 'mismatched', data: { userId: '22222222-2222-4222-8222-222222222222', sessionEpoch }, disconnect: jest.fn() },
    ];
    query.mockResolvedValue([{ id: subject, auth_version: 3 }]);
    const roomEmit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit: roomEmit });
    const room = { fetchSockets: jest.fn().mockResolvedValue(sockets), disconnectSockets: jest.fn() };
    gateway.server = { to, in: jest.fn().mockReturnValue(room), local: { in: jest.fn().mockReturnValue(room) } } as unknown as IdVerificationGateway['server'];
    return { sockets, to, roomEmit, room };
  }

  it('delivers only to current authorized admin sockets, not the broad room', async () => {
    const { to, roomEmit } = deliveryHarness();
    await gateway.deliverVerificationUpdate(update);
    expect(to).toHaveBeenCalledTimes(1);
    expect(to).toHaveBeenCalledWith('current');
    expect(roomEmit).toHaveBeenCalledWith('verification:updated', update);
  });

  it('denies delivery after admin allowlist removal', async () => {
    const { to } = deliveryHarness();
    process.env.ADMIN_USER_IDS = '';
    await gateway.deliverVerificationUpdate(update);
    expect(to).not.toHaveBeenCalled();
  });

  it('denies delivery when credential storage fails', async () => {
    const { to } = deliveryHarness();
    query.mockRejectedValueOnce(new Error('private database detail'));
    await gateway.deliverVerificationUpdate(update);
    expect(to).not.toHaveBeenCalled();
  });

  it('drops delivery when the adapter cannot enumerate recipients', async () => {
    const { to, room } = deliveryHarness();
    room.fetchSockets.mockRejectedValueOnce(new Error('adapter failed'));
    await gateway.deliverVerificationUpdate(update);
    expect(to).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it('evicts stale, expired and missing admin sessions', async () => {
    const { sockets } = deliveryHarness();
    await gateway.sweepAdminSessions();
    expect(sockets[0]!.disconnect).not.toHaveBeenCalled();
    for (const socket of sockets.slice(1)) expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('disconnects local admin room on credential lookup outage', async () => {
    const { room } = deliveryHarness();
    query.mockRejectedValueOnce(new Error('private database detail'));
    await gateway.sweepAdminSessions();
    expect(room.disconnectSockets).toHaveBeenCalledWith(true);
  });
});
