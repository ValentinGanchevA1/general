import 'reflect-metadata';
import { JwtService } from '@nestjs/jwt';
import { GUARDS_METADATA } from '@nestjs/common/constants';

import { RealtimeGateway } from './realtime.gateway';
import { DiscoverySubscriptionGateway } from './discovery-subscription.gateway';
import { WsJwtGuard } from './ws-jwt.guard';

describe('RealtimeGateway — age checked before joining rooms', () => {
  const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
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

  const claims = () => ({ sub: userId, email: 'test@example.test', auth_version: 2, exp: Math.floor(Date.now() / 1000) + 60 });
  const jwt = { verify: jest.fn(claims) };
  const query = jest.fn();
  const eligibility = {
    assertEligible: jest.fn<Promise<void>, [string]>(),
  };
  const logger = { log: jest.fn() };

  function gateway(): RealtimeGateway {
    // Isolate handleConnection without constructing unrelated chat/event services.
    return Object.assign(Object.create(RealtimeGateway.prototype) as RealtimeGateway, {
      jwt: jwt as unknown as JwtService,
      adultEligibility: eligibility,
      db: { query },
      logger,
    });
  }

  function socket() {
    return {
      id: 'sid-1',
      handshake: { auth: { token: 'valid-token' } },
      data: { userId: '', rooms: new Set<string>() },
      disconnect: jest.fn(),
      join: jest.fn(),
    };
  }

  beforeEach(() => {
    process.env[key] = 'true';
    jwt.verify.mockReset().mockImplementation(claims);
    query.mockReset().mockResolvedValue([{ id: userId }]);
    eligibility.assertEligible.mockReset().mockResolvedValue(undefined);
    logger.log.mockClear();
  });

  afterAll(() => {
    if (initial === undefined) delete process.env[key];
    else process.env[key] = initial;
  });

  it('blocks unknown DOB before user-room join', async () => {
    eligibility.assertEligible.mockRejectedValueOnce(new Error('age missing'));
    const client = socket();
    const instance = gateway();
    await expect(instance.authorizeHandshake(client as never)).rejects.toThrow('age missing');
    instance.handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
    expect(eligibility.assertEligible).toHaveBeenCalledWith(userId);
  });

  it('does not join a room if the age database is unavailable', async () => {
    eligibility.assertEligible.mockRejectedValueOnce(new Error('database unavailable'));
    const client = socket();
    const instance = gateway();
    await expect(instance.authorizeHandshake(client as never)).rejects.toThrow('database unavailable');
    instance.handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
  });

  it('joins the authenticated user room only after eligibility succeeds', async () => {
    const client = socket();
    const instance = gateway();
    await instance.authorizeHandshake(client as never);
    instance.handleConnection(client as never);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('auth_version = $2'), [userId, 2]);
    expect(eligibility.assertEligible).toHaveBeenCalledWith(userId);
    expect(client.join).toHaveBeenCalledWith(`user:${userId}`);
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('requires the current epoch even when the adult flag is disabled', async () => {
    delete process.env[key];
    const client = socket();
    const instance = gateway();
    await instance.authorizeHandshake(client as never);
    instance.handleConnection(client as never);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('auth_version = $2'), [userId, 2]);
    expect(eligibility.assertEligible).not.toHaveBeenCalled();
    expect(client.join).toHaveBeenCalledWith(`user:${userId}`);
  });

  it('rejects a stale epoch before connection even with age checks disabled', async () => {
    delete process.env[key];
    query.mockResolvedValueOnce([]);
    const client = socket();
    const instance = gateway();
    await expect(instance.authorizeHandshake(client as never)).rejects.toThrow();
    instance.handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
  });

  it('rejects an access token without a finite future expiry', async () => {
    jwt.verify.mockReturnValueOnce({ ...claims(), exp: 0 });
    const client = socket();
    await expect(gateway().authorizeHandshake(client as never)).rejects.toThrow('Unauthorized');
    expect(query).not.toHaveBeenCalled();
    expect(client.join).not.toHaveBeenCalled();
  });

  it('disconnects invalid JWTs before accessing age eligibility', async () => {
    jwt.verify.mockImplementationOnce(() => { throw new Error('invalid token'); });
    const client = socket();
    const instance = gateway();
    await expect(instance.authorizeHandshake(client as never)).rejects.toThrow('invalid token');
    instance.handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(query).not.toHaveBeenCalled();
    expect(eligibility.assertEligible).not.toHaveBeenCalled();
    expect(client.join).not.toHaveBeenCalled();
  });
});
