import { DataSource, type QueryRunner } from 'typeorm';
import { AccountDeletionWorker } from './account-deletion-worker';

describe('account deletion startup readiness (mock pools, no network)', () => {
  let originalEnv: NodeJS.ProcessEnv;
  let worker: AccountDeletionWorker;
  const fallback = jest.fn();
  const host = 'db.dvpgvchvackudnjyosag.supabase.co';
  const env = {
    RENDER_SERVICE_ID: 'srv-dc3ccde8bjmc73f9jieg',
    DATABASE_URL: 'postgresql://nexus_staging_api_login:synthetic-api@' + host + '/postgres',
    ACCOUNT_DELETION_DATABASE_URL: 'postgresql://nexus_staging_deletion_worker:synthetic-delete@' + host + '/postgres',
    ACCOUNT_CLEANUP_DATABASE_URL: 'postgresql://nexus_staging_cleanup_worker:synthetic-cleanup@' + host + '/postgres',
    ACCOUNT_DELETION_REQUIRE_WORKER: 'true', ACCOUNT_CLEANUP_ENABLED: 'true',
  };

  beforeEach(() => {
    originalEnv = process.env;
    process.env = { NODE_ENV: 'test', ...env };
    fallback.mockReset();
    worker = new AccountDeletionWorker({ createQueryRunner: fallback } as unknown as DataSource);
  });

  afterEach(async () => {
    try { await worker.onModuleDestroy(); }
    finally { jest.restoreAllMocks(); process.env = originalEnv; }
    expect(fallback).not.toHaveBeenCalled();
  });

  it('rejects missing required URL before creating a pool', async () => {
    delete process.env.ACCOUNT_DELETION_DATABASE_URL;
    const init = jest.spyOn(DataSource.prototype, 'initialize');
    await expect(worker.onModuleInit()).rejects.toMatchObject({ status: 503 });
    expect(init).not.toHaveBeenCalled();
  });

  it('rejects unavailable worker connection before startup completion', async () => {
    jest.spyOn(DataSource.prototype, 'initialize').mockRejectedValue(new Error('synthetic-private-marker'));
    await expect(worker.onModuleInit()).rejects.toMatchObject({
      status: 503, response: { code: 'account.deletion_unavailable' },
    });
  });

  it.each([true, false])('requires actual session metadata before readiness (ok=%s)', async ok => {
    jest.spyOn(DataSource.prototype, 'initialize').mockImplementation(async function (this: DataSource) { return this; });
    const query = jest.fn().mockResolvedValue([{ ok }]);
    const release = jest.fn().mockResolvedValue(undefined);
    const runner = { connect: jest.fn().mockResolvedValue(undefined), query, release } as unknown as QueryRunner;
    jest.spyOn(DataSource.prototype, 'createQueryRunner').mockReturnValue(runner);
    if (ok) {
      await expect(worker.onModuleInit()).resolves.toBeUndefined();
      expect(query).toHaveBeenCalledTimes(2);
      expect(release).toHaveBeenCalledTimes(2);
    } else {
      await expect(worker.onModuleInit()).rejects.toMatchObject({ status: 503 });
      expect(query).toHaveBeenCalledTimes(1);
      expect(release).toHaveBeenCalledTimes(1);
    }
    expect(query.mock.calls.every(([sql]) => !String(sql).includes(' AS outcome'))).toBe(true);
  });

  it('does not open a worker connection in unrelated optional local mode', async () => {
    process.env = { NODE_ENV: 'development' };
    const init = jest.spyOn(DataSource.prototype, 'initialize');
    await expect(worker.onModuleInit()).resolves.toBeUndefined();
    expect(init).not.toHaveBeenCalled();
  });
});
