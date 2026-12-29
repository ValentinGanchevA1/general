import 'reflect-metadata';
import { RealtimeGateway } from './realtime.gateway';

const subject = '11111111-1111-4111-8111-111111111111';

function harness() {
  const sessionEpoch = { subject, version: 3, expiresAt: Math.floor(Date.now() / 1000) + 3600 };
  const sockets = [
    { data: { userId: subject, sessionEpoch }, disconnect: jest.fn() },
    { data: { userId: subject, sessionEpoch: { ...sessionEpoch, version: 2 } }, disconnect: jest.fn() },
    { data: { userId: subject, sessionEpoch: { ...sessionEpoch, expiresAt: 1 } }, disconnect: jest.fn() },
    { data: { userId: subject }, disconnect: jest.fn() },
  ];
  const query = jest.fn().mockResolvedValue([{ id: subject, auth_version: 3 }]);
  const local = { fetchSockets: jest.fn().mockResolvedValue(sockets), disconnectSockets: jest.fn() };
  const logger = { warn: jest.fn() };
  const gateway = Object.assign(Object.create(RealtimeGateway.prototype), {
    server: { local }, db: { query }, logger,
  }) as RealtimeGateway;
  return { gateway, sockets, query, local, logger };
}

describe('RealtimeGateway credential sweep', () => {
  it('evicts stale, expired and missing sessions independently of the age gate', async () => {
    const old = process.env.NEXUS_REQUIRE_ADULT_AGE;
    process.env.NEXUS_REQUIRE_ADULT_AGE = 'false';
    try {
      const { gateway, sockets, query } = harness();
      await gateway.sweepSessionSockets();
      expect(sockets[0]!.disconnect).not.toHaveBeenCalled();
      for (const socket of sockets.slice(1)) expect(socket.disconnect).toHaveBeenCalledWith(true);
      expect(query).toHaveBeenCalledTimes(1);
    } finally {
      if (old === undefined) delete process.env.NEXUS_REQUIRE_ADULT_AGE;
      else process.env.NEXUS_REQUIRE_ADULT_AGE = old;
    }
  });

  it('disconnects local sockets on database failure without logging driver details', async () => {
    const { gateway, query, local, logger } = harness();
    query.mockRejectedValueOnce(new Error('private driver detail'));
    await gateway.sweepSessionSockets();
    expect(local.disconnectSockets).toHaveBeenCalledWith(true);
    expect(logger.warn).toHaveBeenCalledWith('Socket session verification unavailable; disconnecting local sockets');
  });

  it('disconnects local sockets when a sweep overlaps without starting another check', async () => {
    const { gateway, local } = harness();
    await Promise.all([gateway.sweepSessionSockets(), gateway.sweepSessionSockets()]);
    expect(local.fetchSockets).toHaveBeenCalledTimes(1);
    expect(local.disconnectSockets).toHaveBeenCalledWith(true);
    await gateway.sweepSessionSockets();
    expect(local.fetchSockets).toHaveBeenCalledTimes(2);
  });
});
