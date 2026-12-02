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
    expect(socket.data.userId).toBe('11111111-1111-4111-8111-111111111111');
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

  describe('verification update delivery', () => {
    const subject = '11111111-1111-4111-8111-111111111111';
    const update = { id: 'verification-1', userId: 'user-1', status: 'pending' } as const;

    function recipient(version: number, expiresAt = Math.floor(Date.now() / 1000) + 60) {
      return { data: { userId: subject, sessionEpoch: { subject, version, expiresAt } }, emit: jest.fn() };
    }

    it('sends only to room recipients whose individual session is current', async () => {
      const current = recipient(3);
      const stale = recipient(2);
      const expired = recipient(3, 1);
      const missing = { data: { userId: subject }, emit: jest.fn() };
      const fetchSockets = jest.fn().mockResolvedValue([current, stale, expired, missing]);
      const inRoom = jest.fn().mockReturnValue({ fetchSockets });
      gateway.server = { in: inRoom } as unknown as IdVerificationGateway['server'];
      query.mockResolvedValueOnce([{ id: subject, auth_version: 3 }]);

      await gateway.emitVerificationUpdate(update);

      expect(inRoom).toHaveBeenCalledWith('admins');
      expect(current.emit).toHaveBeenCalledWith('verification:updated', update);
      for (const socket of [stale, expired, missing]) expect(socket.emit).not.toHaveBeenCalled();
    });

    it('drops delivery if the adapter or database is unavailable', async () => {
      const current = recipient(3);
      const fetchSockets = jest.fn().mockRejectedValueOnce(new Error('adapter')).mockResolvedValue([current]);
      gateway.server = { in: () => ({ fetchSockets }) } as unknown as IdVerificationGateway['server'];
      query.mockRejectedValueOnce(new Error('database'));

      await gateway.emitVerificationUpdate(update);
      await gateway.emitVerificationUpdate(update);

      expect(current.emit).not.toHaveBeenCalled();
      expect(query).toHaveBeenCalledTimes(1);
    });
  });
});
