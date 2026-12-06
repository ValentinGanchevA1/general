import { RealtimeGateway } from './realtime.gateway';

describe('Canonical credential sweep regressions', () => {
  const subject = '11111111-1111-4111-8111-111111111111';
  function setup() {
    const epoch = { subject, version: 3, expiresAt: Math.floor(Date.now()/1000)+60 };
    const sockets = [
      { data: { userId: subject, sessionEpoch: epoch }, disconnect: jest.fn() },
      { data: { userId: subject, sessionEpoch: { ...epoch, version: 2 } }, disconnect: jest.fn() },
      { data: { userId: subject, sessionEpoch: { ...epoch, expiresAt: 1 } }, disconnect: jest.fn() },
      { data: { userId: subject }, disconnect: jest.fn() },
    ];
    const query = jest.fn().mockResolvedValue([{ id: subject, auth_version: 3 }]);
    const local = { fetchSockets: jest.fn().mockResolvedValue(sockets), disconnectSockets: jest.fn() };
    const logger = { warn: jest.fn() };
    const gateway = Object.assign(Object.create(RealtimeGateway.prototype), { server: { local }, db: { query }, logger,
      sessionSweepRunning: false, locationDeliveryStopped: false }) as RealtimeGateway;
    return { gateway, sockets, query, local, logger };
  }
  it('evicts stale, expired and absent epochs independently of age gate', async () => {
    const old = process.env.NEXUS_REQUIRE_ADULT_AGE;
    process.env.NEXUS_REQUIRE_ADULT_AGE = 'false';
    try {
      const h = setup();
      await h.gateway.sweepSessionSockets();
      expect(h.sockets[0]!.disconnect).not.toHaveBeenCalled();
      for (const socket of h.sockets.slice(1)) expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(h.query).toHaveBeenCalledTimes(1);
    } finally { if (old === undefined) delete process.env.NEXUS_REQUIRE_ADULT_AGE; else process.env.NEXUS_REQUIRE_ADULT_AGE = old; }
  });
  it('disconnects locally and redacts DB failures', async () => {
    const h = setup();
    h.query.mockRejectedValueOnce(new Error('private driver detail'));
    await h.gateway.sweepSessionSockets();
    expect(h.local.disconnectSockets).toHaveBeenCalledWith(true);
    expect(h.logger.warn).toHaveBeenCalledWith('Socket session verification unavailable; disconnecting local sockets');
    expect(JSON.stringify(h.logger.warn.mock.calls)).not.toContain('private driver detail');
  });
  it('prevents overlapping sweeps and fails closed during overlap', async () => {
    const h = setup();
    await Promise.all([h.gateway.sweepSessionSockets(), h.gateway.sweepSessionSockets()]);
    expect(h.local.fetchSockets).toHaveBeenCalledTimes(1);
    expect(h.local.disconnectSockets).toHaveBeenCalledWith(true);
    await h.gateway.sweepSessionSockets();
    expect(h.local.fetchSockets).toHaveBeenCalledTimes(2);
  });
});
