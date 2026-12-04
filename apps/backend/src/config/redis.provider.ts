import { type FactoryProvider } from '@nestjs/common';
import Redis from 'ioredis';
import { connectRedisForStartup, createRedisClient } from './redis-client';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

export const redisProvider: FactoryProvider<Redis> = {
  provide: REDIS_CLIENT,
  useFactory: async () => {
    if (process.env.NODE_ENV !== 'production') return createRedisClient();
    const client = createRedisClient({ lazyConnect: true });
    await connectRedisForStartup([client]);
    return client;
  },
};
