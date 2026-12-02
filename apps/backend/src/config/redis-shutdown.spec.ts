import { Test } from '@nestjs/testing';
import { RedisModule } from './redis.module';
import { REDIS_CLIENT } from './redis.provider';

describe('Redis provider shutdown', () => {
  it('disconnects the injected client when Nest closes', async () => {
    const disconnect = jest.fn();
    const module = await Test.createTestingModule({ imports: [RedisModule] })
      .overrideProvider(REDIS_CLIENT).useValue({ disconnect }).compile();
    await module.init();
    await module.close();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
