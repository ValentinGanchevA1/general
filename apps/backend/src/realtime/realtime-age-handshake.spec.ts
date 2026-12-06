import 'reflect-metadata';
import { JwtService } from '@nestjs/jwt';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { RealtimeGateway } from './realtime.gateway';
import { DiscoverySubscriptionGateway } from './discovery-subscription.gateway';
import { WsJwtGuard } from './ws-jwt.guard';

describe('RealtimeGateway — age checked before joining rooms', () => {
  const key = 'NEXUS_REQUIRE_ADULT_AGE';
  const initial = process.env[key];

  it('protects every gateway event with the class-level WS authorization guard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, RealtimeGateway) as unknown[] | undefined;
    expect(guards).toContain(WsJwtGuard);
    // Subscription lifecycle is implemented in a separate gateway and must
    // retain its method guards as well.
    for (const method of ['onSubscribe', 'onUnsubscribe'] as const) {
      const methodGuards = Reflect.getMetadata(
        GUARDS_METADATA,
        DiscoverySubscriptionGateway.prototype[method],
      ) as unknown[] | undefined;
      expect(methodGuards).toContain(WsJwtGuard);
    }
  });

  const jwt = {
    verify: jest.fn(() => ({ sub: '11111111-1111-4111-8111-111111111111', email: 'test@example.test', exp: Math.floor(Date.now() / 1000) + 3600 })),
  };
  const eligibility = {
    assertEligible: jest.fn<Promise<void>, [string]>(),
  };
  const logger = { log: jest.fn() };
  const query = jest.fn();

  function gateway(): RealtimeGateway {
    // Isolate handleConnection without constructing unrelated chat/event services.
    return Object.assign(Object.create(RealtimeGateway.prototype) as RealtimeGateway, {
      jwt: jwt as unknown as JwtService,
      adultEligibility: eligibility,
      sessionDb: { query },
      logger,
    });
  }

  function socket() {
    return {
      id: 'sid-1',
      connected: true,
      handshake: { auth: { token: 'valid-token' } },
      data: { userId: '', rooms: new Set<string>(), sessionEpoch: undefined as unknown },
      disconnect: jest.fn(),
      join: jest.fn(),
    };
  }

  beforeEach(() => {
    process.env[key] = 'true';
    jwt.verify.mockReset().mockReturnValue({ sub: '11111111-1111-4111-8111-111111111111', email: 'test@example.test', exp: Math.floor(Date.now() / 1000) + 3600 });
    eligibility.assertEligible.mockReset().mockResolvedValue(undefined);
    logger.log.mockClear();
    query.mockReset().mockResolvedValue([{ id: '11111111-1111-4111-8111-111111111111' }]);
  });

  afterAll(() => {
    if (initial === undefined) delete process.env[key];
    else process.env[key] = initial;
  });

  it('blocks unknown DOB before user-room join', async () => {
    eligibility.assertEligible.mockRejectedValueOnce(new Error('age missing'));
    const client = socket();
    await gateway().handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
    expect(eligibility.assertEligible).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
  });

  it('does not join a room if the age database is unavailable', async () => {
    eligibility.assertEligible.mockRejectedValueOnce(new Error('database unavailable'));
    const client = socket();
    await gateway().handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
  });

  it('joins the authenticated user room only after eligibility succeeds', async () => {
    const client = socket();
    await gateway().handleConnection(client as never);
    expect(eligibility.assertEligible).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
    expect(client.join).toHaveBeenCalledWith('user:11111111-1111-4111-8111-111111111111');
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(client.data.sessionEpoch).toMatchObject({ subject: '11111111-1111-4111-8111-111111111111', version: 0 });
  });

  it('keeps prior behavior when the adult flag is disabled', async () => {
    delete process.env[key];
    const client = socket();
    await gateway().handleConnection(client as never);
    expect(eligibility.assertEligible).not.toHaveBeenCalled();
    expect(client.join).toHaveBeenCalledWith('user:11111111-1111-4111-8111-111111111111');
  });

  it('rejects stale epoch even when the adult flag is disabled', async () => {
    delete process.env[key];
    query.mockResolvedValueOnce([]);
    const client = socket();
    await gateway().handleConnection(client as never);
    expect(client.join).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(eligibility.assertEligible).not.toHaveBeenCalled();
  });

  it('disconnects if the epoch changes while the room join is pending', async () => {
    const client = socket();
    query.mockResolvedValueOnce([{ id: '11111111-1111-4111-8111-111111111111' }]).mockResolvedValueOnce([]);
    await gateway().handleConnection(client as never);
    expect(client.join).toHaveBeenCalledTimes(1);
    expect(client.data.sessionEpoch).toBeUndefined();
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('disconnects invalid JWTs before accessing age eligibility', async () => {
    jwt.verify.mockImplementationOnce(() => { throw new Error('invalid token'); });
    const client = socket();
    await gateway().handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(eligibility.assertEligible).not.toHaveBeenCalled();
    expect(client.join).not.toHaveBeenCalled();
  });
});
