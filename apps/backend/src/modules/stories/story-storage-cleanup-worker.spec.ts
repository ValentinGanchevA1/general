import type { PrivilegedDbConnections, StoryStorageJob } from '../../common/privileged-db-connections';
import type { S3Service } from '../../common/s3.service';
import { StoryStorageCleanupWorker } from './story-storage-cleanup-worker';

const author = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const job: StoryStorageJob = {
  job_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  lease_token: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  author_id: author,
  object_key: 'stories/' + author + '/clip.mp4',
  media_url: 'https://fixture-bucket.s3.eu-north-1.amazonaws.com/stories/' + author + '/clip.mp4',
};

describe('StoryStorageCleanupWorker (mock capabilities and provider)', () => {
  let previous: NodeJS.ProcessEnv;
  let worker: StoryStorageCleanupWorker;
  const connection = { attest: jest.fn(), reap: jest.fn(), claim: jest.fn(), finish: jest.fn() };
  const pools = { storyStorageCleanup: jest.fn() };
  const storage = { assertStoryCleanupConfigured: jest.fn(), storyCleanupKey: jest.fn(), deleteObjectsByKeys: jest.fn() };

  beforeEach(() => {
    previous = process.env;
    process.env = { NODE_ENV: 'production', STORY_STORAGE_CLEANUP_DATABASE_URL: 'synthetic-only' };
    jest.resetAllMocks();
    connection.attest.mockResolvedValue(undefined);
    connection.reap.mockResolvedValue(undefined);
    connection.claim.mockResolvedValue(job);
    connection.finish.mockResolvedValue(true);
    pools.storyStorageCleanup.mockResolvedValue(connection);
    storage.storyCleanupKey.mockReturnValue(job.object_key);
    storage.deleteObjectsByKeys.mockResolvedValue(1);
    worker = new StoryStorageCleanupWorker(pools as unknown as PrivilegedDbConnections, storage as unknown as S3Service);
  });

  afterEach(async () => {
    await worker.onModuleDestroy();
    process.env = previous;
  });

  it('rejects startup if required worker is unavailable', async () => {
    pools.storyStorageCleanup.mockRejectedValueOnce(new Error('synthetic-private-marker'));
    await expect(worker.onModuleInit()).rejects.toThrow(/^Restricted story storage cleanup unavailable$/);
    expect(await worker.runOnce()).toBe(false);
  });

  it('rejects startup on missing storage configuration', async () => {
    storage.assertStoryCleanupConfigured.mockImplementationOnce(() => { throw new Error('synthetic-private-marker'); });
    await expect(worker.onModuleInit()).rejects.toThrow('Restricted story storage cleanup unavailable');
    expect(pools.storyStorageCleanup).not.toHaveBeenCalled();
  });

  it('attests before readiness; never claims during initialization', async () => {
    await worker.onModuleInit();
    expect(connection.attest).toHaveBeenCalledTimes(1);
    expect(connection.claim).not.toHaveBeenCalled();
  });

  it('reaps, claims, verifies storage binding, deletes and completes with the lease', async () => {
    await worker.onModuleInit();
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(storage.storyCleanupKey).toHaveBeenCalledWith(author, job.media_url);
    expect(storage.deleteObjectsByKeys).toHaveBeenCalledWith([job.object_key]);
    expect(connection.finish).toHaveBeenCalledWith(job.job_id, job.lease_token, true);
    expect(connection.reap.mock.invocationCallOrder[0]).toBeLessThan(connection.claim.mock.invocationCallOrder[0]);
    expect(connection.attest.mock.invocationCallOrder[1]).toBeLessThan(storage.deleteObjectsByKeys.mock.invocationCallOrder[0]);
  });

  it('returns without provider calls when no job is claimable', async () => {
    connection.claim.mockResolvedValueOnce(null);
    await worker.onModuleInit();
    await expect(worker.runOnce()).resolves.toBe(false);
    expect(storage.deleteObjectsByKeys).not.toHaveBeenCalled();
    expect(connection.finish).not.toHaveBeenCalled();
  });

  it.each([null, 'stories/foreign/clip.mp4'])('rejects invalid storage binding %s', invalid => {
    return (async () => {
      storage.storyCleanupKey.mockReturnValueOnce(invalid);
      await worker.onModuleInit();
      await worker.runOnce();
      expect(storage.deleteObjectsByKeys).not.toHaveBeenCalled();
      expect(connection.finish).toHaveBeenCalledWith(job.job_id, job.lease_token, false);
    })();
  });

  it('marks a provider failure retryable, not successful', async () => {
    storage.deleteObjectsByKeys.mockRejectedValueOnce(new Error('synthetic-provider-error'));
    await worker.onModuleInit();
    await worker.runOnce();
    expect(connection.finish).toHaveBeenCalledWith(job.job_id, job.lease_token, false);
  });

  it('marks an incomplete provider result retryable', async () => {
    storage.deleteObjectsByKeys.mockResolvedValueOnce(0);
    await worker.onModuleInit();
    await worker.runOnce();
    expect(connection.finish).toHaveBeenCalledWith(job.job_id, job.lease_token, false);
  });

  it('does not delete after pre-provider attestation failure', async () => {
    await worker.onModuleInit();
    connection.attest.mockRejectedValueOnce(new Error('synthetic drift'));
    await worker.runOnce();
    expect(storage.deleteObjectsByKeys).not.toHaveBeenCalled();
    expect(connection.finish).toHaveBeenCalledWith(job.job_id, job.lease_token, false);
  });

  it('does not retry a lost lease or unknown completion', async () => {
    connection.finish.mockResolvedValueOnce(false);
    await worker.onModuleInit();
    await expect(worker.runOnce()).rejects.toThrow('Story storage cleanup lease lost');
    expect(connection.claim).toHaveBeenCalledTimes(1);
    expect(storage.deleteObjectsByKeys).toHaveBeenCalledTimes(1);
    expect(connection.finish).toHaveBeenCalledTimes(1);
  });

  it('coalesces overlapping iterations on one process', async () => {
    await worker.onModuleInit();
    await Promise.all([worker.runOnce(), worker.runOnce()]);
    expect(connection.claim).toHaveBeenCalledTimes(1);
    expect(storage.deleteObjectsByKeys).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed job identifiers without provider access', async () => {
    connection.claim.mockResolvedValueOnce({ ...job, lease_token: 'invalid' });
    await worker.onModuleInit();
    await expect(worker.runOnce()).rejects.toThrow('Invalid story cleanup job');
    expect(storage.deleteObjectsByKeys).not.toHaveBeenCalled();
    expect(connection.finish).not.toHaveBeenCalled();
  });

  it('stops future processing after shutdown', async () => {
    await worker.onModuleInit();
    await worker.onModuleDestroy();
    await expect(worker.runOnce()).resolves.toBe(false);
    expect(connection.claim).not.toHaveBeenCalled();
  });
});
