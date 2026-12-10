import type { S3Service } from '../../common/s3.service';
import type { PresenceService } from '../presence/presence.service';
import { AccountCleanupRunner } from './account-cleanup-runner';

describe('account cleanup lifecycle configuration guard (no network)', () => {
  const keys = ['RENDER_SERVICE_ID', 'DATABASE_URL', 'ACCOUNT_DELETION_DATABASE_URL',
    'ACCOUNT_CLEANUP_DATABASE_URL', 'ACCOUNT_DELETION_REQUIRE_WORKER',
    'ACCOUNT_CLEANUP_ENABLED', 'NODE_TLS_REJECT_UNAUTHORIZED'] as const;
  const previous = new Map<string, string | undefined>();
  const service = 'srv-dc3ccde8bjmc73f9jieg';
  let runner: AccountCleanupRunner;

  beforeEach(() => {
    for (const key of keys) {
      previous.set(key, process.env[key]);
      delete process.env[key];
    }
    // These cases must reject or return before a DataSource is constructed.
    runner = new AccountCleanupRunner({} as S3Service, {} as PresenceService);
  });

  afterEach(async () => {
    try {
      await runner.onModuleDestroy();
    } finally {
      for (const key of keys) {
        const value = previous.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it.each([undefined, 'false', ''])(
    'rejects managed startup before disabled cleanup early return (%s)',
    async flag => {
      process.env.RENDER_SERVICE_ID = service;
      if (flag !== undefined) process.env.ACCOUNT_CLEANUP_ENABLED = flag;
      await expect(runner.onModuleInit()).rejects.toThrow(
        'Restricted staging worker configuration unavailable',
      );
    },
  );

  it('rejects managed startup with enabled cleanup but absent worker configuration', async () => {
    process.env.RENDER_SERVICE_ID = service;
    process.env.ACCOUNT_CLEANUP_ENABLED = 'true';
    await expect(runner.onModuleInit()).rejects.toThrow(
      'Restricted staging worker configuration unavailable',
    );
  });

  it('preserves disabled cleanup behavior outside the managed staging contract', async () => {
    process.env.ACCOUNT_CLEANUP_ENABLED = 'false';
    await expect(runner.onModuleInit()).resolves.toBeUndefined();
  });
});
