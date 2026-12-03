import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { connectRedisForStartup, createRedisClient } from './redis-client';
import { shouldUseSocketIoRedisAdapter } from '../realtime/socket-io-redis.config';

async function expectClosed(client: ReturnType<typeof createRedisClient>): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (client.status !== 'end' && Date.now() < deadline) {
    await new Promise<void>(resolve => setTimeout(resolve, 10));
  }
  expect(client.status).toBe('end');
}

describe('Redis startup safety', () => {
  it('fails closed on a refused loopback connection', async () => {
    const server = createServer();
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    await new Promise<void>(resolve => server.close(() => resolve()));
    const client = createRedisClient({ lazyConnect: true, retryStrategy: () => null }, { REDIS_HOST: '127.0.0.1', REDIS_PORT: String(port) });
    try {
      await expect(connectRedisForStartup([client], 500)).rejects.toThrow('required dependency unavailable');
      await expectClosed(client);
    } finally { client.disconnect(); }
  });

  it.each(['auth', 'tls'] as const)('rejects a loopback %s failure without exposing details', async mode => {
    const sockets = new Set<import('node:net').Socket>();
    const server = createServer(socket => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.resume();
      socket.on('error', () => undefined);
      socket.once('data', () => socket.end(mode === 'auth' ? '-WRONGPASS invalid credentials\r\n' : 'not a TLS record'));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const client = createRedisClient({
      lazyConnect: true, retryStrategy: () => null,
      ...(mode === 'auth' ? { password: randomBytes(16).toString('hex') } : { tls: { rejectUnauthorized: true } }),
    }, { REDIS_HOST: '127.0.0.1', REDIS_PORT: String(port) });
    try {
      await expect(connectRedisForStartup([client], 500)).rejects.toThrow('required dependency unavailable');
      await expectClosed(client);
    } finally {
      client.disconnect();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
  it('rejects missing production configuration and disabled adapter', () => {
    expect(() => createRedisClient({}, { NODE_ENV: 'production' })).toThrow('Redis production configuration is required');
    expect(() => shouldUseSocketIoRedisAdapter({ NODE_ENV: 'production', SOCKET_IO_REDIS_ADAPTER: 'off' })).toThrow('cannot be disabled');
  });

  it('bounds a real loopback TCP peer that never answers Redis commands', async () => {
    const sockets = new Set<import('node:net').Socket>();
    const server = createServer(socket => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      socket.resume();
      socket.on('error', () => undefined);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const client = createRedisClient({ lazyConnect: true }, { REDIS_HOST: '127.0.0.1', REDIS_PORT: String(port) });
    try {
      await expect(connectRedisForStartup([client], 150)).rejects.toThrow('required dependency unavailable');
      await expectClosed(client);
    } finally {
      client.disconnect();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('never includes raw error text in connection logs', () => {
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const client = createRedisClient({ lazyConnect: true }, { REDIS_HOST: '127.0.0.1' });
    try {
      client.emit('error', new Error('synthetic-sensitive-marker'));
      client.emit('error', new Error('synthetic-sensitive-marker'));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith('Redis connection error; connection details withheld');
    } finally { client.disconnect(); spy.mockRestore(); }
  });
});
