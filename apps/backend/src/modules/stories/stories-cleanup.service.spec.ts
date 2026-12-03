import type { StoryOperationsDatabase } from '../../config/story-operations-database';
import type { S3Service } from '../../common/s3.service';
import { StoriesCleanupService } from './stories-cleanup.service';

describe('StoriesCleanupService lifecycle', () => {
  let service: StoriesCleanupService;
  let query: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    query = jest.fn().mockResolvedValue([]);
    const operations = { get: async () => ({ query }) } as unknown as StoryOperationsDatabase;
    const s3 = { deleteObjectsByKeys: jest.fn().mockResolvedValue(undefined) } as unknown as S3Service;
    service = new StoriesCleanupService(operations, s3);
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  it('cancels the staggered startup before it can create a recurring sweep', async () => {
    service.onModuleInit();
    expect(jest.getTimerCount()).toBe(1);
    service.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(60_000 + 15 * 60_000);
    expect(query).not.toHaveBeenCalled();
  });

  it('clears the recurring sweep after startup and does not schedule duplicates', async () => {
    service.onModuleInit();
    service.onModuleInit();
    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(query).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(1);
    service.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(30 * 60_000);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
