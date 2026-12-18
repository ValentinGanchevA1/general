import { randomUUID, createHash } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import Redis from 'ioredis';
import type { DataSource } from 'typeorm';
import type { DeleteAccountRequest, IssueDeletionChallengeResponse } from '@g88/shared';
import type { PasswordResetMailer } from '../auth/password-reset-mailer';
import { DeletionChallengeService } from './deletion-challenge.service';
import { UsersController } from './users.controller';
import type { UsersService } from './users.service';

const enabled = process.env.NEXUS_DISPOSABLE_DELETION_CHALLENGE === '1';
const suite = enabled ? describe : describe.skip;

suite('REM-02.1-A disposable deletion challenge lifecycle', () => {
  jest.setTimeout(15000);
  let redis: Redis;
  let peer: Redis;
  let service: DeletionChallengeService;
  let second: DeletionChallengeService;
  let user: string;
  let other: string;
  let epoch: number;
  let eligible: boolean;
  let code: string;
  let send: jest.Mock;
  const keys = (id: string) => ['challenge', 'cooldown', 'rate'].map(s => 'account:delete:{' + id + '}:' + s);
  const challenge = () => keys(user)[0]!;
  const cooldown = () => keys(user)[1]!;
  const rate = () => keys(user)[2]!;
  const wrong = () => code === '00000000' ? '11111111' : '00000000';

  beforeAll(async () => {
    // No environment-derived Redis URL or credentials. CI supplies a dedicated loopback service.
    const options = { host: '127.0.0.1', port: 6379, lazyConnect: true, retryStrategy: () => null, enableOfflineQueue: false, connectTimeout: 2000, commandTimeout: 2000 };
    redis = new Redis(options);
    peer = new Redis(options);
    await Promise.all([redis.connect(), peer.connect()]);
    expect(await redis.ping()).toBe('PONG');
  });
  beforeEach(() => {
    user = randomUUID();
    other = randomUUID();
    epoch = 1;
    eligible = true;
    code = '';
    send = jest.fn(async (_email: string, value: string) => { code = value; });
    const db = { query: jest.fn(async (_sql: string, params: string[]) =>
      eligible && [user, other].includes(params[0]!) ? [{ email: 'fixture@example.invalid', auth_version: epoch }] : []) } as unknown as DataSource;
    const mailer = { assertConfigured: jest.fn(), digest: (value: string) => createHash('sha256').update(value).digest('hex'), send } as unknown as PasswordResetMailer;
    service = new DeletionChallengeService(db, redis, mailer);
    second = new DeletionChallengeService(db, peer, mailer);
  });
  afterEach(async () => {
    if (redis?.status === 'ready') await redis.del(...keys(user), ...keys(other));
  });
  afterAll(() => {
    redis?.disconnect();
    peer?.disconnect();
  });

  it('DC-01 issues a valid challenge and consumes it', async () => {
    const result: IssueDeletionChallengeResponse = await service.issue(user);
    expect(result.expiresIn).toBe(300);
    expect(code).toMatch(/^\d{8}$/);
    expect(send).toHaveBeenCalledWith('fixture@example.invalid', code, 'account-deletion');
    expect(await service.consume(user, epoch, result.challengeId, code)).toBe(true);
    expect(await redis.exists(challenge())).toBe(0);
  });
  it('DC-02 enforces expiration with real Redis TTL', async () => {
    const r = await service.issue(user);
    const ttl = await redis.pttl(challenge());
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300000);
    expect(ttl).toBeGreaterThan(290000);
    // Accelerate the clock boundary without mocking Redis expiration.
    await redis.pexpire(challenge(), 20);
    const deadline = Date.now() + 2000;
    while (await redis.exists(challenge())) {
      if (Date.now() >= deadline) throw new Error('Redis expiration did not occur');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    expect(await service.consume(user, epoch, r.challengeId, code)).toBe(false);
  });
  it('DC-03 enforces issuance cooldown', async () => {
    await service.issue(user);
    expect(await redis.ttl(cooldown())).toBeGreaterThanOrEqual(55);
    expect(await redis.ttl(cooldown())).toBeLessThanOrEqual(60);
    await expect(service.issue(user)).rejects.toMatchObject({ status: 429 });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('DC-04 enforces hourly issuance limit', async () => {
    for (let i = 0; i < 5; i++) {
      await service.issue(user);
      await redis.del(cooldown());
    }
    expect(await redis.get(rate())).toBe('5');
    expect(await redis.ttl(rate())).toBeGreaterThan(3500);
    expect(await redis.ttl(rate())).toBeLessThanOrEqual(3600);
    await expect(service.issue(user)).rejects.toMatchObject({ status: 429 });
    expect(send).toHaveBeenCalledTimes(5);
  });
  it('DC-05 locks after five wrong codes', async () => {
    const r = await service.issue(user);
    for (let i = 0; i < 5; i++) expect(await service.consume(user, epoch, r.challengeId, wrong())).toBe(false);
    expect(await redis.hget(challenge(), 'attempts')).toBe('5');
    expect(await service.consume(user, epoch, r.challengeId, code)).toBe(false);
  });
  it('DC-06 isolates users', async () => {
    const r = await service.issue(user);
    expect(await service.consume(other, epoch, r.challengeId, code)).toBe(false);
    expect(await service.consume(user, epoch, r.challengeId, code)).toBe(true);
  });
  it('DC-07 binds credential epoch', async () => {
    const r = await service.issue(user);
    epoch++;
    expect(await service.consume(user, 1, r.challengeId, code)).toBe(false);
    expect(await service.consume(user, epoch, r.challengeId, code)).toBe(false);
  });
  it('DC-08 binds challenge ID', async () => {
    const r = await service.issue(user);
    expect(await service.consume(user, epoch, randomUUID(), code)).toBe(false);
    expect(await service.consume(user, epoch, r.challengeId, code)).toBe(true);
  });
  it('DC-09 consumes exactly once across two connections', async () => {
    const r = await service.issue(user);
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
      (i % 2 ? service : second).consume(user, epoch, r.challengeId, code)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await redis.exists(challenge())).toBe(0);
  });
  it('DC-10 rejects replay', async () => {
    const r = await service.issue(user);
    expect(await service.consume(user, epoch, r.challengeId, code)).toBe(true);
    expect(await second.consume(user, epoch, r.challengeId, code)).toBe(false);
  });
  it('DC-11 invalidates replaced challenge', async () => {
    const first = await service.issue(user);
    const old = code;
    await redis.del(cooldown());
    const next = await service.issue(user);
    expect(next.challengeId).not.toBe(first.challengeId);
    expect(await service.consume(user, epoch, first.challengeId, old)).toBe(false);
    expect(await service.consume(user, epoch, next.challengeId, code)).toBe(true);
  });
  it('DC-12 invalidates failed delivery', async () => {
    send.mockRejectedValueOnce(new Error('synthetic delivery failure'));
    await expect(service.issue(user)).rejects.toMatchObject({ status: 503 });
    expect(await redis.exists(challenge())).toBe(0);
  });
  it('DC-13 refuses consumption until delivery completes', async () => {
    let release!: () => void;
    let entered!: () => void;
    const reached = new Promise<void>(resolve => { entered = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    send.mockImplementationOnce(async (_email: string, value: string) => {
      code = value;
      entered();
      await held;
    });
    const pending = service.issue(user);
    try {
      await reached;
      const id = await redis.hget(challenge(), 'id');
      expect(id).not.toBeNull();
      expect(await second.consume(user, epoch, id!, code)).toBe(false);
    } finally {
      release();
      await pending;
    }
    const r = await pending;
    expect(await service.consume(user, epoch, r.challengeId, code)).toBe(true);
  });
  it('DC-14 fails closed when Redis connection is unavailable', async () => {
    const r = await service.issue(user);
    const disconnected = new Redis({ host: '127.0.0.1', port: 6379, lazyConnect: true, enableOfflineQueue: false, retryStrategy: () => null });
    disconnected.disconnect();
    // Replace only the Redis dependency; account and mock mail remain identical.
    const unavailable = Object.create(service) as DeletionChallengeService;
    Object.defineProperty(unavailable, 'redis', { value: disconnected });
    await expect(unavailable.consume(user, epoch, r.challengeId, code)).rejects.toThrow();
    await expect(unavailable.issue(user)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await service.consume(user, epoch, r.challengeId, code)).toBe(true);
  });
  it('DC-15 refuses ineligible account', async () => {
    eligible = false;
    await expect(service.issue(user)).rejects.toMatchObject({ status: 401 });
    await expect(service.consume(user, epoch, randomUUID(), '12345678')).rejects.toMatchObject({ status: 401 });
    expect(send).not.toHaveBeenCalled();
    expect(await redis.exists(challenge())).toBe(0);
  });
  it('DC-16 validates shared DTO and forwards controller parameters', async () => {
    const deleteAccount = jest.fn().mockResolvedValue(undefined);
    const controller = new UsersController({ deleteAccount } as unknown as UsersService, {} as ConstructorParameters<typeof UsersController>[1], service);
    const result: IssueDeletionChallengeResponse = await controller.issueDeletionChallenge(user);
    const request: DeleteAccountRequest = { confirm: 'DELETE', challengeId: result.challengeId, deletionCode: code };
    const types = Reflect.getMetadata('design:paramtypes', UsersController.prototype, 'deleteAccount') as Function[];
    const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
    const dto = await pipe.transform(request, { type: 'body', metatype: types[1] as new () => object });
    await controller.deleteAccount(user, dto, 123);
    expect(deleteAccount).toHaveBeenCalledWith(user, 'DELETE', undefined, 123, result.challengeId, code);
    await expect(pipe.transform({ ...request, deletionCode: 'bad' }, { type: 'body', metatype: types[1] as new () => object })).rejects.toMatchObject({ status: 400 });
    await expect(pipe.transform({ ...request, challengeId: 'bad' }, { type: 'body', metatype: types[1] as new () => object })).rejects.toMatchObject({ status: 400 });
  });
});
