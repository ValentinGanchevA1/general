import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from './redis.provider';
import { shouldUseSocketIoRedisAdapter } from '../realtime/socket-io-redis.config';

@Injectable()
export class RedisReadinessService {
  private adapterProbe: (() => boolean) | undefined;

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  setAdapterProbe(probe: () => boolean): void {
    this.adapterProbe = probe;
  }

  isReady(): boolean {
    if (this.redis.status !== 'ready') return false;
    return !shouldUseSocketIoRedisAdapter() || this.adapterProbe?.() === true;
  }
}
