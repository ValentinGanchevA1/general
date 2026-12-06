import type { JwtService } from '@nestjs/jwt';
import type { DataSource } from 'typeorm';
import { SessionRevocationNotifier } from '../../auth/session-revocation-notifier';
import { IdVerificationGateway } from './id-verification.gateway';

const subject = '12345678-1234-4234-8234-123456789abc';
type Client = Parameters<IdVerificationGateway['handleConnection']>[0];

describe('IdVerificationGateway admin session security', () => {
  const savedIds = process.env.ADMIN_USER_IDS;
  const savedSecret = process.env.JWT_SECRET;
  const verify = jest.fn();
  const query = jest.fn();
  let gateway: IdVerificationGateway;
  let notifier: SessionRevocationNotifier;
  const exp = () => Math.floor(Date.now() / 1000) + 60;
  let nextSocketId = 0;
  function client(token: unknown = 'token') {
    const raw = { id: String(nextSocketId++), connected: true, rooms: new Set(['admins']), emit: jest.fn(), handshake: { auth: { token } }, data: {}, join: jest.fn(), disconnect: jest.fn() };
    return { raw, socket: raw as unknown as Client };
  }
  function server(sockets: Client[] = []) {
    const disconnectSockets = jest.fn();
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const use = jest.fn();
    const on = jest.fn();
    const off = jest.fn();
    gateway.server = { local: { fetchSockets: jest.fn().mockResolvedValue(sockets), disconnectSockets },
      sockets: new Map(sockets.map(socket => [socket.id, socket])), to, use, on, off, serverSideEmit: jest.fn() } as unknown as IdVerificationGateway['server'];
    return { disconnectSockets, emit, to, use, on, off };
  }
  beforeEach(() => {
    jest.resetAllMocks();
    process.env.ADMIN_USER_IDS = subject;
    process.env.JWT_SECRET = 'test-secret';
    verify.mockReturnValue({ sub: subject, auth_version: 2, exp: exp() });
    query.mockResolvedValue([{ id: subject, auth_version: 2 }]);
    notifier = new SessionRevocationNotifier();
    gateway = new IdVerificationGateway({ verify } as unknown as JwtService,
      { query } as unknown as DataSource, notifier);
  });
  afterEach(() => {
    gateway.onModuleDestroy();
    if (savedIds === undefined) delete process.env.ADMIN_USER_IDS;
    else process.env.ADMIN_USER_IDS = savedIds;
    if (savedSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = savedSecret;
    jest.useRealTimers();
  });
  it('joins only after epoch verification', async () => {
    const { raw, socket } = client();
    await gateway.authorizeHandshake(socket);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('auth_version = $2'), [subject, 2]);
    await gateway.handleConnection(socket);
    expect(raw.join).toHaveBeenCalledWith('admins');
  });
  it('rejects connection without verified data', async () => {
    const { raw, socket } = client();
    await gateway.handleConnection(socket);
    expect(raw.disconnect).toHaveBeenCalledWith(true);
    expect(raw.join).not.toHaveBeenCalled();
  });
  it.each([undefined, 0, 'bad', 1.5])('rejects invalid expiry %s', async expiry => {
    verify.mockReturnValue({ sub: subject, auth_version: 2, exp: expiry });
    await expect(gateway.authorizeHandshake(client().socket)).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it('rejects a credential revoked between handshake and room admission', async () => {
    const {raw, socket} = client();
    await gateway.authorizeHandshake(socket);
    query.mockResolvedValueOnce([]);
    await gateway.handleConnection(socket);
    expect(raw.join).not.toHaveBeenCalled();
    expect(raw.disconnect).toHaveBeenCalledWith(true);
  });

  it('rejects a credential revoked during room admission', async () => {
    const { raw, socket } = client();
    await gateway.authorizeHandshake(socket);
    raw.join.mockImplementationOnce(async () => { query.mockResolvedValueOnce([]); });
    await gateway.handleConnection(socket);
    expect(raw.join).toHaveBeenCalledWith('admins');
    expect(raw.disconnect).toHaveBeenCalledWith(true);
  });

  it('rejects mismatched canonical metadata and legacy unbound metadata', async () => {
    const { raw, socket } = client();
    await gateway.authorizeHandshake(socket);
    socket.data.userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    await gateway.handleConnection(socket);
    expect(raw.join).not.toHaveBeenCalled();
    expect(raw.disconnect).toHaveBeenCalledWith(true);
  });

  it('rejects admin allowlist removal during admission verification', async () => {
    const {raw, socket} = client();
    await gateway.authorizeHandshake(socket);
    query.mockImplementationOnce(async () => {
      process.env.ADMIN_USER_IDS = '';
      return [{id: subject}];
    });
    await gateway.handleConnection(socket);
    expect(raw.join).not.toHaveBeenCalled();
    expect(raw.disconnect).toHaveBeenCalledWith(true);
  });

  it('drops delivery after allowlist removal during recipient lookup', async () => {
    const {raw, socket} = client();
    await gateway.authorizeHandshake(socket);
    server([socket]);
    query.mockImplementationOnce(async () => {
      process.env.ADMIN_USER_IDS = '';
      return [{id: subject, auth_version: 2}];
    });
    gateway.emitVerificationUpdate({id: 'verification-1', userId: subject, status: 'pending'});
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(raw.emit).not.toHaveBeenCalled();
    expect(raw.disconnect).toHaveBeenCalledWith(true);
  });

  it('rejects non-admin', async () => {
    process.env.ADMIN_USER_IDS = '';
    await expect(gateway.authorizeHandshake(client().socket)).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it('rejects missing token', async () => {
    await expect(gateway.authorizeHandshake(client(null).socket)).rejects.toThrow();
    expect(verify).not.toHaveBeenCalled();
  });
  it('rejects invalid signature', async () => {
    verify.mockImplementation(() => { throw new Error('invalid'); });
    await expect(gateway.authorizeHandshake(client().socket)).rejects.toThrow();
  });
  it('rejects stale epoch or deleted account', async () => {
    query.mockResolvedValue([]);
    await expect(gateway.authorizeHandshake(client().socket)).rejects.toThrow();
  });
  it('rejects handshake on database failure', async () => {
    query.mockRejectedValue(new Error('database unavailable'));
    await expect(gateway.authorizeHandshake(client().socket)).rejects.toThrow();
  });
  it('evicts old epoch but retains renewed session', async () => {
    const old = client(), fresh = client();
    await gateway.authorizeHandshake(old.socket);
    verify.mockReturnValue({ sub: subject, auth_version: 3, exp: exp() });
    await gateway.authorizeHandshake(fresh.socket);
    query.mockResolvedValue([{ id: subject, auth_version: 3 }]);
    server([old.socket, fresh.socket]);
    await gateway.sweepSessions();
    expect(old.raw.disconnect).toHaveBeenCalledWith(true);
    expect(fresh.raw.disconnect).not.toHaveBeenCalled();
  });
  it('evicts removed admin', async () => {
    const {raw, socket} = client();
    await gateway.authorizeHandshake(socket);
    server([socket]);
    process.env.ADMIN_USER_IDS = '';
    await gateway.sweepSessions();
    expect(raw.disconnect).toHaveBeenCalledWith(true);
  });
  it('fails closed on database error', async () => {
    const {socket} = client();
    await gateway.authorizeHandshake(socket);
    const {disconnectSockets} = server([socket]);
    query.mockRejectedValue(new Error('offline'));
    await gateway.sweepSessions();
    expect(disconnectSockets).toHaveBeenCalledWith(true);
  });
  it('bounds a stalled verification', async () => {
    jest.useFakeTimers();
    const {socket} = client();
    await gateway.authorizeHandshake(socket);
    const {disconnectSockets} = server([socket]);
    let resolve!: (rows: Array<{id: string; auth_version: number}>) => void;
    query.mockReturnValue(new Promise(res => { resolve = res; }));
    const sweep = gateway.sweepSessions();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    jest.advanceTimersByTime(2000);
    expect(disconnectSockets).toHaveBeenCalledWith(true);
    resolve([]);
    await sweep;
  });
  it('installs middleware and removes revocation subscription on shutdown', () => {
    const {use, on, off} = server();
    gateway.afterInit();
    expect(use).toHaveBeenCalledTimes(1);
    expect(on).toHaveBeenCalledWith('auth:session-changed', expect.any(Function));
    gateway.onModuleDestroy();
    expect(off).toHaveBeenCalledWith('auth:session-changed', expect.any(Function));
  });
  it('revalidates each recipient before delivery and rejects stale epochs', async () => {
    const old = client(), fresh = client();
    await gateway.authorizeHandshake(old.socket);
    verify.mockReturnValue({ sub: subject, auth_version: 3, exp: exp() });
    await gateway.authorizeHandshake(fresh.socket);
    const {to} = server([old.socket, fresh.socket]);
    query.mockResolvedValue([{ id: subject, auth_version: 3 }]);
    const update = { id: 'verification-1', userId: subject, status: 'pending' } as const;
    gateway.emitVerificationUpdate(update);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(old.raw.disconnect).toHaveBeenCalledWith(true);
    expect(old.raw.emit).not.toHaveBeenCalled();
    expect(fresh.raw.emit).toHaveBeenCalledWith('verification:updated', update);
    expect(to).not.toHaveBeenCalled();
  });

  it('drops a recipient whose server-owned epoch changes during delivery lookup', async () => {
    const { raw, socket } = client();
    await gateway.authorizeHandshake(socket);
    server([socket]);
    query.mockImplementationOnce(async () => {
      socket.data.sessionEpoch = { ...socket.data.sessionEpoch, version: 3 };
      return [{ id: subject, auth_version: 2 }];
    });
    gateway.emitVerificationUpdate({ id: 'verification-1', userId: subject, status: 'pending' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(raw.emit).not.toHaveBeenCalled();
    expect(raw.disconnect).toHaveBeenCalledWith(true);
  });

  it('drops updates when recipient database validation fails', async () => {
    const {raw, socket} = client();
    await gateway.authorizeHandshake(socket);
    const {disconnectSockets} = server([socket]);
    query.mockRejectedValue(new Error('offline'));
    gateway.emitVerificationUpdate({ id: 'verification-1', userId: subject, status: 'pending' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(raw.emit).not.toHaveBeenCalled();
    expect(disconnectSockets).toHaveBeenCalledWith(true);
  });

  it('does not deliver to an expired or non-room recipient', async () => {
    const expired = client(), outside = client();
    await gateway.authorizeHandshake(expired.socket);
    await gateway.authorizeHandshake(outside.socket);
    expired.socket.data.sessionEpoch.expiresAt = 1;
    outside.raw.rooms.clear();
    server([expired.socket, outside.socket]);
    gateway.emitVerificationUpdate({ id: 'verification-1', userId: subject, status: 'pending' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(expired.raw.disconnect).toHaveBeenCalledWith(true);
    expect(expired.raw.emit).not.toHaveBeenCalled();
    expect(outside.raw.emit).not.toHaveBeenCalled();
  });

  it('drops a broadcast after the authorization watchdog expires', async () => {
    jest.useFakeTimers();
    const {raw, socket} = client();
    await gateway.authorizeHandshake(socket);
    const {disconnectSockets} = server([socket]);
    let resolve!: (rows: Array<{id: string; auth_version: number}>) => void;
    query.mockReturnValue(new Promise(res => { resolve = res; }));
    gateway.emitVerificationUpdate({ id: 'verification-1', userId: subject, status: 'pending' });
    jest.advanceTimersByTime(2000);
    expect(disconnectSockets).toHaveBeenCalledWith(true);
    resolve([{id: subject, auth_version: 2}]);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(raw.emit).not.toHaveBeenCalled();
  });

  it('bounds concurrent recipient checks and disconnects on overload', async () => {
    const {raw, socket} = client();
    await gateway.authorizeHandshake(socket);
    const {disconnectSockets} = server([socket]);
    query.mockClear();
    const pending: Array<(rows: Array<{id: string; auth_version: number}>) => void> = [];
    query.mockImplementation(() => new Promise(resolve => pending.push(resolve)));
    const update = { id: 'verification-1', userId: subject, status: 'pending' } as const;
    for (let i = 0; i < 9; i++) gateway.emitVerificationUpdate(update);
    expect(query).toHaveBeenCalledTimes(8);
    expect(disconnectSockets).toHaveBeenCalledWith(true);
    raw.connected = false;
    for (const resolve of pending) resolve([{ id: subject, auth_version: 2 }]);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(raw.emit).not.toHaveBeenCalled();
  });

  it('keeps authorized local delivery when Redis fanout throws', async () => {
    const previous = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    try {
      const {raw, socket} = client();
      await gateway.authorizeHandshake(socket);
      server([socket]);
      const fanout = jest.spyOn(gateway.server, 'serverSideEmit').mockImplementation(() => { throw new Error('Redis unavailable'); });
      const update = { id: 'verification-1', userId: subject, status: 'pending' } as const;
      expect(() => gateway.emitVerificationUpdate(update)).not.toThrow();
      await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
      expect(fanout).toHaveBeenCalledWith('admin:verification-update', update);
      expect(raw.emit).toHaveBeenCalledWith('verification:updated', update);
    } finally {
      if (previous === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
      else process.env.SOCKET_IO_REDIS_ADAPTER = previous;
    }
  });

  it('suppresses pending delivery if shutdown begins before epoch verification returns', async () => {
    const {raw, socket} = client();
    await gateway.authorizeHandshake(socket);
    server([socket]);
    let resolve!: (rows: Array<{id: string; auth_version: number}>) => void;
    query.mockReturnValueOnce(new Promise(res => { resolve = res; }));
    gateway.emitVerificationUpdate({ id: 'verification-1', userId: subject, status: 'pending' });
    gateway.onModuleDestroy();
    resolve([{id: subject, auth_version: 2}]);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(raw.emit).not.toHaveBeenCalled();
  });
});
