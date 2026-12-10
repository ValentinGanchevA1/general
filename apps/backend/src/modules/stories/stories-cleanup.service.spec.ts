import type { DataSource } from 'typeorm';
import { StoriesCleanupService } from './stories-cleanup.service';

describe('StoriesCleanupService lifecycle', () => {
  let service: StoriesCleanupService;
  let query: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    query = jest.fn().mockResolvedValue([]);
    const db = { query } as unknown as DataSource;
    service = new StoriesCleanupService(db);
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

describe('StoriesCleanupService durable expiry boundary', () => {
  it('only marks a bounded, locked batch; no direct storage operation', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new StoriesCleanupService({ query } as unknown as DataSource);
    await service.sweep();
    expect(query).toHaveBeenCalledTimes(1);
    const sql = String(query.mock.calls[0][0]);
    expect(sql).toContain('LIMIT 200 FOR UPDATE SKIP LOCKED');
    expect(sql).toContain('UPDATE public.stories');
    expect(sql).not.toContain('media_url');
    expect(sql).not.toContain('story_storage_cleanup_outbox');
  });

  it('keeps the expiry scheduler retryable after a rejected transaction', async () => {
    const query = jest.fn().mockRejectedValueOnce(new Error('synthetic-private-marker')).mockResolvedValueOnce([]);
    const service = new StoriesCleanupService({ query } as unknown as DataSource);
    await expect(service.sweep()).resolves.toBeUndefined();
    await expect(service.sweep()).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(2);
  });
});
