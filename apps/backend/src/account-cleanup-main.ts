import { assertRestrictedRole } from './config/restricted-postgres-role';
import 'reflect-metadata';
import { purgeAccountPresence } from './modules/users/purge-account-presence';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { S3Service } from './common/s3.service';
import { createRedisClient } from './config/redis-client';
import { ACCOUNT_CLEANUP_ROLE, resolveAccountCleanupStorageTarget, resolveAccountCleanupTarget } from './config/account-cleanup-target';
import { AccountCleanupQueue } from './modules/users/account-cleanup-queue';

async function main(): Promise<void> {
  const raw = process.env.ACCOUNT_CLEANUP_DATABASE_URL;
  if (!raw || !process.env.REDIS_URL?.trim()) {
    throw new Error('Missing account cleanup configuration');
  }
  const storageTarget = resolveAccountCleanupStorageTarget(process.env);
  // Also ignore endpoint URLs from SDK shared configuration profiles.
  process.env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS = 'true';
  const db = new DataSource({ type: 'postgres', ...resolveAccountCleanupTarget(raw, process.env),
    synchronize: false, extra: { max: 1, connectionTimeoutMillis: 5000, statement_timeout: 5000 } });
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  await db.initialize();
  try {
    await assertRestrictedRole(db, ACCOUNT_CLEANUP_ROLE);
    const redis = createRedisClient({ commandTimeout: 5000 });
    const media = new S3Service();
    try {
      const queue = new AccountCleanupQueue(db, async id => {
        await purgeAccountPresence(redis, id);
        await media.deleteUserObjects(id, AbortSignal.timeout(240_000), storageTarget);
      });
      let nextSnapshot = 0;
      while (!stop.signal.aborted) {
        if (Date.now() >= nextSnapshot) {
          process.stdout.write(JSON.stringify({ event: 'account_cleanup_queue', ...await queue.snapshot() }) + '\n');
          nextSnapshot = Date.now() + 60_000;
        }
        const outcome = await queue.runOnce();
        if (outcome !== 'idle') {
          process.stdout.write(JSON.stringify({ event: 'account_cleanup_outcome', outcome }) + '\n');
        }
        if (outcome === 'idle') await sleep(2000, undefined, { signal: stop.signal }).catch(() => undefined);
      }
    } finally {
      redis.disconnect();
    }
  } finally {
    await db.destroy();
  }
}

void main().catch(() => {
  process.stderr.write('Account cleanup worker stopped (details redacted)\n');
  process.exitCode = 1;
});
