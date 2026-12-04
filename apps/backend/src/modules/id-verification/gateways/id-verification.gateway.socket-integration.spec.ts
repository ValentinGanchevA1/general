import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { VerificationUpdatedEvent } from '@g88/shared';
import { RedisIoAdapter } from '../../../realtime/redis-io.adapter';
import { SocketIoWireClient } from '../../../realtime/socket-io-wire-test-client';
import { SessionRevocationNotifier } from '../../auth/session-revocation-notifier';
import { IdVerificationGateway } from './id-verification.gateway';

const clusterTest = process.env.NEXUS_DISPOSABLE_SOCKET_REHEARSAL === '1' ? it : it.skip;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
/** Drop incoming Pub/Sub messages without changing Redis connection health. */
function suppressRedisHints(subscriber: Redis): () => void {
  const emit = subscriber.emit.bind(subscriber);
  const spy = jest.spyOn(subscriber, 'emit').mockImplementation((event, ...args) => {
    if (event === 'message' || event === 'messageBuffer' || event === 'pmessage' || event === 'pmessageBuffer') return false;
    return emit(event, ...args);
  });
  return () => spy.mockRestore();
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 3000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(25);
  }
  throw new Error('Admin cluster condition not met');
}

describe('Admin namespace real Redis Socket.IO revocation', () => {
  jest.setTimeout(40_000);
  clusterTest('revokes both nodes, preserves renewed sessions and falls back when a Redis hint is lost', async () => {
    const subject = randomUUID(), other = randomUUID();
    const epochs = new Map<string, number>([[subject, 0], [other, 0]]);
    const channel = 'nexus-qa-admin-' + randomUUID();
    const previous = { ADMIN_USER_IDS: process.env.ADMIN_USER_IDS, JWT_SECRET: process.env.JWT_SECRET,
      SOCKET_IO_REDIS_ADAPTER: process.env.SOCKET_IO_REDIS_ADAPTER };
    process.env.ADMIN_USER_IDS = [subject, other].join(',');
    process.env.JWT_SECRET = randomUUID();
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    const jwt = new JwtService({ secret: process.env.JWT_SECRET });
    const sign = (sub: string, auth_version: number) => jwt.sign({ sub, auth_version }, { expiresIn: 60 });
    const apps: INestApplication[] = [];
    const clients: SocketIoWireClient[] = [];
    async function node() {
      const module = await Test.createTestingModule({ providers: [
        IdVerificationGateway, SessionRevocationNotifier, { provide: JwtService, useValue: jwt },
        { provide: getDataSourceToken(), useValue: { query: async (sql: string, args: readonly unknown[]) => {
          if (sql.includes('auth_version = $2')) {
            const id = args[0];
            return typeof id === 'string' && epochs.has(id) && epochs.get(id) === args[1] ? [{ id }] : [];
          }
          if (sql.includes('id = ANY')) {
            const ids = args[0];
            if (!Array.isArray(ids)) throw new Error('Missing fixture subjects');
            return ids.filter((id): id is string => typeof id === 'string' && epochs.has(id))
              .map(id => ({ id, auth_version: epochs.get(id) }));
          }
          throw new Error('Unexpected SQL');
        } } },
      ] }).compile();
      const app = module.createNestApplication();
      apps.push(app);
      const adapter = new RedisIoAdapter(app);
      const duplicate = jest.spyOn(Redis.prototype, 'duplicate');
      let subscriber: Redis;
      try {
        await adapter.connectToRedis({ REDIS_URL: 'redis://127.0.0.1:6379/15',
          SOCKET_IO_REDIS_ADAPTER: 'enabled', SOCKET_IO_REDIS_CHANNEL_PREFIX: channel });
        const candidate: unknown = duplicate.mock.results[0]?.value;
        if (!(candidate instanceof Redis)) throw new Error('Missing Redis subscriber');
        subscriber = candidate;
      } finally { duplicate.mockRestore(); }
      app.useWebSocketAdapter(adapter);
      await app.listen(0, '127.0.0.1');
      const address = app.getHttpServer().address() as AddressInfo;
      return { app, subscriber, gateway: app.get(IdVerificationGateway),
        url: 'ws://127.0.0.1:' + address.port + '/socket.io/?EIO=4&transport=websocket' };
    }
    function client(url: string) {
      const c = new SocketIoWireClient(url, '/admin');
      clients.push(c);
      return c;
    }
    try {
      const a = await node(), b = await node();
      const oldA = client(a.url), oldB = client(b.url), unaffected = client(b.url);
      const renewed = client(b.url);
      const oldToken = sign(subject, 0);
      await Promise.all([oldA.connect(oldToken), oldB.connect(oldToken), unaffected.connect(sign(other, 0))]);
      await waitFor(async () => (await b.gateway.server.local.in('admins').fetchSockets()).length === 2);
      const received: VerificationUpdatedEvent[] = [], revoked: VerificationUpdatedEvent[] = [];
      const renewedEvents: VerificationUpdatedEvent[] = [];
      unaffected.on<VerificationUpdatedEvent>('verification:updated', event => received.push(event));
      oldB.on<VerificationUpdatedEvent>('verification:updated', event => revoked.push(event));
      const update = { id: randomUUID(), userId: subject, status: 'pending' } as const;
      a.gateway.emitVerificationUpdate(update);
      await waitFor(async () => received.length === 1 && revoked.length === 1);
      epochs.set(subject, 1);
      renewed.on<VerificationUpdatedEvent>('verification:updated', event => renewedEvents.push(event));
      await renewed.connect(sign(subject, 1));
      await waitFor(async () => (await b.gateway.server.local.in('admins').fetchSockets()).length === 3);
      // Before any revocation hint, both nodes must independently reject stale recipients.
      a.gateway.emitVerificationUpdate(update);
      await waitFor(async () => received.length === 2 && renewedEvents.length === 1);
      expect(revoked).toHaveLength(1);
      a.app.get(SessionRevocationNotifier).notify(subject);
      await waitFor(async () => (await a.gateway.server.local.in('admins').fetchSockets()).length === 0
        && (await b.gateway.server.local.in('admins').fetchSockets()).length === 2);
      await expect(client(a.url).connect(oldToken)).rejects.toThrow('namespace connect failed');
      a.gateway.emitVerificationUpdate(update);
      await waitFor(async () => received.length === 3 && renewedEvents.length === 2);
      expect(renewedEvents).toEqual([update, update]);
      expect(revoked).toHaveLength(1);
      const restoreHints = suppressRedisHints(b.subscriber);
      try {
      expect(b.subscriber.status).toBe('ready');
      epochs.set(subject, 2);
      a.app.get(SessionRevocationNotifier).notify(subject);
      // The lost hint must not be confused with a successful remote eviction.
      await expect(b.gateway.server.local.in('admins').fetchSockets()).resolves.toHaveLength(2);
      const fallbackStartedAt = Date.now();
      // Do not call sweepSessions: prove the production interval runs without a hint.
      await waitFor(async () => (await b.gateway.server.local.in('admins').fetchSockets()).length === 1, 12_500);
      expect(Date.now() - fallbackStartedAt).toBeLessThanOrEqual(12_500);
      await expect(client(b.url).connect(sign(subject, 1))).rejects.toThrow('namespace connect failed');
      await expect(client(a.url).connect(sign(subject, 1))).rejects.toThrow('namespace connect failed');
      const reconnected = client(b.url);
      const reconnectedEvents: VerificationUpdatedEvent[] = [];
      reconnected.on<VerificationUpdatedEvent>('verification:updated', event => reconnectedEvents.push(event));
      await reconnected.connect(sign(subject, 2));
      await waitFor(async () => (await b.gateway.server.local.in('admins').fetchSockets()).length === 2);
      // Even with the Redis subscriber offline, a fresh local admin session must receive
      // updates, while both revoked epochs remain excluded.
      const postReconnectUpdate = { id: randomUUID(), userId: subject, status: 'pending' } as const;
      b.gateway.emitVerificationUpdate(postReconnectUpdate);
      await waitFor(async () => received.length === 4 && reconnectedEvents.length === 1);
      expect(reconnectedEvents).toEqual([postReconnectUpdate]);
      expect(received[3]).toEqual(postReconnectUpdate);
      expect(revoked).toHaveLength(1);
      expect(renewedEvents).toEqual([update, update]);
      } finally { restoreHints(); }
    } finally {
      await Promise.allSettled(clients.map(c => c.close()));
      for (const app of apps.reverse()) await app.close();
      for (const key of Object.keys(previous) as Array<keyof typeof previous>) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });
});
