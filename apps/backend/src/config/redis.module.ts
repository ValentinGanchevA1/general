import { Global, Module, Inject, type OnApplicationShutdown } from '@nestjs/common';
import { RedisReadinessService } from './redis-readiness.service';
import type Redis from 'ioredis';
import { REDIS_CLIENT, redisProvider } from './redis.provider';

@Global()
@Module({
  providers: [redisProvider, RedisReadinessService],
  exports: [redisProvider, RedisReadinessService],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  onApplicationShutdown(): void {
    this.redis.disconnect();
  }
}
