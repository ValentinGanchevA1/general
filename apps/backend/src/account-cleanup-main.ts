import { assertRestrictedRole } from './config/restricted-postgres-role';
import 'reflect-metadata';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { S3Service } from './common/s3.service';
import { createRedisClient } from './config/redis-client';
import { resolvePostgresConnection } from './config/postgres-ssl';
import { AccountCleanupQueue } from './modules/users/account-cleanup-queue';

async function main(): Promise<void> {
  const role = 'nexus_staging_account_cleanup';
  const raw = process.env.ACCOUNT_CLEANUP_DATABASE_URL;
  if (!raw || !process.env.REDIS_URL?.trim() || !process.env.AWS_S3_BUCKET?.trim()) {
    throw new Error('Missing account cleanup configuration');
  }
  const url = new URL(raw);
  if (!url.password || url.hash || [...url.searchParams.keys()].some(key => key !== 'sslmode')) {
    throw new Error('Invalid account cleanup connection');
  }
  const db = new DataSource({ type: 'postgres', ...resolvePostgresConnection(raw, process.env),
    synchronize: false, extra: { max: 1, connectionTimeoutMillis: 5000 } });
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  await db.initialize();
  try {
    await assertRestrictedRole(db, role);
    const redis = createRedisClient({ commandTimeout: 5000 });
    const media = new S3Service();
    try {
      const queue = new AccountCleanupQueue(db, async id => {
        await redis.eval(
          `local cell = redis.call('GET', KEYS[1])
           if cell then redis.call('ZREM', 'presence:cell:' .. cell, ARGV[1]) end
           return redis.call('DEL', unpack(KEYS))`,
          3, `presence:user_cell:${id}`, `presence:user:${id}`, `presence:last_seen:${id}`, id,
        );
        await media.deleteUserObjects(id);
      });
      while (!stop.signal.aborted) {
        const outcome = await queue.runOnce();
        if (outcome === 'retry' || outcome === 'lease_lost') {
          process.stderr.write('Account cleanup pending retry\n');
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
