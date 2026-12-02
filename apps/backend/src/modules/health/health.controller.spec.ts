import { Test } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { RedisReadinessService } from '../../config/redis-readiness.service';

describe('HealthController', () => {
  it('keeps liveness independent of Redis and readiness fail-closed', async () => {
    const probe = jest.fn().mockResolvedValue(false);
    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: RedisReadinessService, useValue: { probe } }],
    }).compile();
    try {
      const controller = module.get(HealthController);
      const res = controller.check();
      expect(res.status).toBe('ok');
      expect(res.uptime).toBeGreaterThanOrEqual(0);
      expect(new Date(res.timestamp).toISOString()).toBe(res.timestamp);
      expect(probe).not.toHaveBeenCalled();
      await expect(controller.ready()).rejects.toThrow('Redis not ready');
      probe.mockResolvedValue(true);
      expect(await controller.ready()).toEqual({ status: 'ok' });
    } finally { await module.close(); }
  });
});
