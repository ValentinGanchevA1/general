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

describe('StoriesCleanupService storage boundary', () => {
  const author = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const url = 'https://fixture.invalid/stories/' + author + '/clip.mp4';
  const key = 'stories/' + author + '/clip.mp4';
  const row = { id: 'synthetic-story', author_id: author, media_url: url, has_active_reference: false };

  it('passes persisted author identity to storage validation', async () => {
    const query = jest.fn().mockResolvedValue([row]);
    const storyCleanupKey = jest.fn().mockReturnValue(key);
    const deleteObjectsByKeys = jest.fn().mockResolvedValue(1);
    const service = new StoriesCleanupService({ query } as unknown as DataSource,
      { storyCleanupKey, deleteObjectsByKeys } as unknown as S3Service);
    await service.sweep();
    expect(storyCleanupKey).toHaveBeenCalledWith(author, url);
    expect(deleteObjectsByKeys).toHaveBeenCalledWith([key]);
    expect(query.mock.calls[0][0]).toContain('active.media_url = expired.media_url');
    expect(query.mock.calls[0][0]).toContain('AS has_active_reference');
  });

  it.each([true, null, undefined])('defers deletion when reference state is %s', async state => {
    const storyCleanupKey = jest.fn().mockReturnValue(key);
    const deleteObjectsByKeys = jest.fn();
    const service = new StoriesCleanupService({
      query: jest.fn().mockResolvedValue([{ ...row, has_active_reference: state }]),
    } as unknown as DataSource, { storyCleanupKey, deleteObjectsByKeys } as unknown as S3Service);
    await service.sweep();
    expect(storyCleanupKey).not.toHaveBeenCalled();
    expect(deleteObjectsByKeys).not.toHaveBeenCalled();
  });

  it('never sends rejected references to storage deletion', async () => {
    const storyCleanupKey = jest.fn().mockReturnValue(null);
    const deleteObjectsByKeys = jest.fn();
    const service = new StoriesCleanupService({ query: jest.fn().mockResolvedValue([row]) } as unknown as DataSource,
      { storyCleanupKey, deleteObjectsByKeys } as unknown as S3Service);
    await service.sweep();
    expect(deleteObjectsByKeys).not.toHaveBeenCalled();
  });
});
