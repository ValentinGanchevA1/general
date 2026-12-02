import { Logger } from '@nestjs/common';
import Redis, { type RedisOptions } from 'ioredis';

export type RedisEnvironment = Readonly<Record<string, string | undefined>>;

const DEFAULT_REDIS_PORT = 6379;
export const REDIS_STARTUP_DEADLINE_MS = 15_000;
const redisLogger = new Logger('RedisConnection');

export function attachRedisErrorLogging(client: Redis): void {
  let lastLog = -Infinity;
  client.on('error', () => {
    const now = Date.now();
    if (now - lastLog < 30_000) return;
    lastLog = now;
    redisLogger.error('Redis connection error; connection details withheld');
  });
}

// Deadline covers TCP, TLS, authentication and readiness, not just connectTimeout.
export async function connectRedisForStartup(clients: readonly Redis[], deadlineMs = REDIS_STARTUP_DEADLINE_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(clients.map(async (client) => {
        await client.connect();
        if (await client.ping() !== 'PONG') throw new Error('Redis readiness failed');
      })),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Redis startup deadline exceeded')), deadlineMs);
      }),
    ]);
  } catch {
    for (const client of clients) {
      // A stalled peer may never finish a graceful TCP close.
      const stream = client.connector.stream;
      client.disconnect();
      stream?.destroy();
    }
    throw new Error('Redis startup failed; required dependency unavailable');
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function hasExplicitRedisConfiguration(env: RedisEnvironment = process.env): boolean {
  return Boolean(env.REDIS_URL?.trim() || env.REDIS_HOST?.trim());
}

export function createRedisClient(
  options: RedisOptions = {},
  env: RedisEnvironment = process.env,
): Redis {
  const url = env.REDIS_URL?.trim();
  const redisOptions: RedisOptions = {
    lazyConnect: false,
    maxRetriesPerRequest: 3,
    connectTimeout: 5_000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
    ...options,
  };

  if (env.NODE_ENV === 'production' && !hasExplicitRedisConfiguration(env)) {
    throw new Error('Redis production configuration is required');
  }
  let client: Redis;
  try {
    client = url ? new Redis(url, redisOptions) : new Redis({
      host: env.REDIS_HOST?.trim() || 'localhost',
      port: parseRedisPort(env.REDIS_PORT),
      ...redisOptions,
    });
  } catch {
    throw new Error('Invalid Redis connection configuration');
  }
  attachRedisErrorLogging(client);
  return client;
}

function parseRedisPort(rawPort: string | undefined): number {
  if (!rawPort?.trim()) return DEFAULT_REDIS_PORT;

  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('REDIS_PORT must be an integer between 1 and 65535');
  }
  return port;
}
