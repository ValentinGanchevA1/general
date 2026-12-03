import type Redis from 'ioredis';

const FENCE_TTL_SECONDS = 48 * 60 * 60;

export function deletedAccountPresenceKey(id: string): string {
  return `presence:deleted:${id}`;
}

export async function purgeAccountPresence(redis: Redis, id: string): Promise<void> {
  await redis.eval(
    `redis.call('SET', KEYS[4], '1', 'EX', ARGV[2])
     local cell = redis.call('GET', KEYS[1])
     if cell then redis.call('ZREM', 'presence:cell:' .. cell, ARGV[1]) end
     return redis.call('DEL', KEYS[1], KEYS[2], KEYS[3])`,
    4, `presence:user_cell:${id}`, `presence:user:${id}`, `presence:last_seen:${id}`,
    deletedAccountPresenceKey(id), id, FENCE_TTL_SECONDS,
  );
}
