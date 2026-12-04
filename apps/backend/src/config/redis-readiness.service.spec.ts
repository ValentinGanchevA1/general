import { Test } from '@nestjs/testing';
import { REDIS_CLIENT } from './redis.provider';
import { RedisReadinessService } from './redis-readiness.service';

describe('Redis runtime readiness', () => {
  it('requires both primary and adapter connection state in production', async () => {
    const previous = process.env.SOCKET_IO_REDIS_ADAPTER;
    process.env.SOCKET_IO_REDIS_ADAPTER = 'enabled';
    const redis = { status: 'ready' };
    const module = await Test.createTestingModule({
      providers: [RedisReadinessService, { provide: REDIS_CLIENT, useValue: redis }],
    }).compile();
    try {
      const service = module.get(RedisReadinessService);
      expect(service.isReady()).toBe(false);
      let adapterReady = true;
      service.setAdapterProbe(() => adapterReady);
      expect(service.isReady()).toBe(true);
      adapterReady = false;
      expect(service.isReady()).toBe(false);
      adapterReady = true;
      redis.status = 'reconnecting';
      expect(service.isReady()).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.SOCKET_IO_REDIS_ADAPTER;
      else process.env.SOCKET_IO_REDIS_ADAPTER = previous;
      await module.close();
    }
  });
});
