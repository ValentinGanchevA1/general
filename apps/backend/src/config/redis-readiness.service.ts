import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from './redis.provider';
import { shouldUseSocketIoRedisAdapter } from '../realtime/socket-io-redis.config';

@Injectable()
export class RedisReadinessService {
  private pendingProbe: Promise<boolean> | undefined;
  private adapterProbe: (() => boolean) | undefined;

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  setAdapterProbe(probe: () => boolean): void {
    this.adapterProbe = probe;
  }

  probe(): Promise<boolean> {
    if (!this.isReady()) return Promise.resolve(false);
    if (this.pendingProbe) return this.pendingProbe;
    this.pendingProbe = this.pingWithDeadline().finally(() => { this.pendingProbe = undefined; });
    return this.pendingProbe;
  }

  private async pingWithDeadline(): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.redis.ping().then(result => result === 'PONG' && this.isReady()),
        new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 500); }),
      ]);
    } catch {
      return false;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  isReady(): boolean {
    if (this.redis.status !== 'ready') return false;
    return !shouldUseSocketIoRedisAdapter() || this.adapterProbe?.() === true;
  }
}
