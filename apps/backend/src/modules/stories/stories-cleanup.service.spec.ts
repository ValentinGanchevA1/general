import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import type { S3Service } from '../../common/s3.service';
import { StoriesCleanupService } from './stories-cleanup.service';

describe('StoriesCleanupService lifecycle', () => {
  let service: StoriesCleanupService;
  let query: jest.Mock;

  beforeEach(() => {
    jest.useFakeTimers();
    query = jest.fn().mockResolvedValue([]);
    const db = { query } as unknown as DataSource;
    const s3 = { deleteObjectsByKeys: jest.fn().mockResolvedValue(undefined) } as unknown as S3Service;
    service = new StoriesCleanupService(db, s3);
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

describe('StoriesCleanupService PostgreSQL result handling', () => {
  const row = { id: 'expired', media_url: 'https://storage.invalid/stories/expired.mp4' };
  const makeService = (result: unknown) => {
    const db = { query: jest.fn().mockResolvedValue(result) } as unknown as DataSource;
    const deleteObjectsByKeys = jest.fn().mockResolvedValue(undefined);
    const s3 = { deleteObjectsByKeys } as unknown as S3Service;
    return { service: new StoriesCleanupService(db, s3), deleteObjectsByKeys };
  };

  it.each([
    { name: 'flat rows', result: [row] },
    { name: 'PostgreSQL tuple', result: [[row], 1] },
  ])('passes the media key from $name to storage', async ({ result }) => {
    const { service, deleteObjectsByKeys } = makeService(result);
    await service.sweep();
    expect(deleteObjectsByKeys.mock.calls).toEqual([[['stories/expired.mp4']]]);
  });

  it.each([
    { name: 'empty flat rows', result: [] },
    { name: 'empty PostgreSQL tuple', result: [[], 0] },
    { name: 'malformed PostgreSQL tuple', result: [[row], '1'] },
    { name: 'malformed mixed rows', result: [row, null] },
  ])('does not call storage or report a sweep for $name', async ({ result }) => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const { service, deleteObjectsByKeys } = makeService(result);
      await service.sweep();
      expect(deleteObjectsByKeys).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
      warn.mockRestore();
    }
  });
});
