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
