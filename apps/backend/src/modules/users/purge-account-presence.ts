import type Redis from 'ioredis';

export async function purgeAccountPresence(redis: Redis, id: string): Promise<void> {
  await redis.eval(
    `local cell = redis.call('GET', KEYS[1])
     if cell then redis.call('ZREM', 'presence:cell:' .. cell, ARGV[1]) end
     return redis.call('DEL', unpack(KEYS))`,
    3, `presence:user_cell:${id}`, `presence:user:${id}`, `presence:last_seen:${id}`, id,
  );
}
