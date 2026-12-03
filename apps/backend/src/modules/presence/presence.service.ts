import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type Redis from 'ioredis';

import { computeH3Cells, fuzzLocation, type LatLng } from '@g88/shared';

import { REDIS_CLIENT } from '../../config/redis.provider';
import { deletedAccountPresenceKey, purgeAccountPresence } from '../users/purge-account-presence';

const RECORD_HEARTBEAT = `
  if redis.call('EXISTS', KEYS[4]) == 1 then return {0, ''} end
  local previous = redis.call('GET', KEYS[1])
  redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[4])
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[4])
  redis.call('SET', KEYS[3], ARGV[3], 'EX', ARGV[5])
  redis.call('ZADD', KEYS[5], ARGV[3], ARGV[1])
  redis.call('EXPIRE', KEYS[5], ARGV[4])
  if previous and previous ~= ARGV[2] then
    redis.call('ZREM', 'presence:cell:' .. previous, ARGV[1])
    return {1, previous}
  end
  return {1, ''}
`;

const RECORD_OFFLINE = `
  if redis.call('EXISTS', KEYS[4]) == 1 then return 0 end
  local cell = redis.call('GET', KEYS[1])
  if cell then redis.call('ZREM', 'presence:cell:' .. cell, ARGV[1]) end
  redis.call('DEL', KEYS[1], KEYS[2])
  redis.call('SET', KEYS[3], ARGV[2], 'EX', ARGV[3])
  return 1
`;

/**
 * Presence model
 * ──────────────
 * Online state is ephemeral and lives ONLY in Redis. Postgres has no idea who's
 * online "right now" — that's the whole point. Two key spaces:
 *
 *   presence:user:{userId}                  → string "1", TTL 120s
 *     Existence = online. Refreshed on each heartbeat.
 *
 *   presence:last_seen:{userId}             → epoch ms string, TTL 30d
 *     Written on heartbeat and markOffline for ranking activityScore.
 *
 *   presence:cell:{h3r8}                    → ZSET, member = userId,
 *                                              score = last-heartbeat epoch ms
 *     For per-cell scans (presence delta fan-out, "who's nearby right now").
 *
 * On reconnect or geo change, the service migrates the userId between cell
 * ZSETs and emits a `presence:delta` event via the realtime gateway.
 */
@Injectable()
export class PresenceService {
  private static readonly TTL_SECONDS = 120;
  /** Keep last-seen long enough for ranking activity decay (see scoring.activityScore). */
  private static readonly LAST_SEEN_TTL_SECONDS = 30 * 24 * 60 * 60;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  /**
   * Record a heartbeat: mark user online and add to their current cell's set.
   * Returns the cell id, the previous cell id (null if first heartbeat or same
   * cell), and the fuzzed lat/lng so the gateway can emit presence:delta.
   *
   * Location is fuzzed to r10 centroid before any storage or fan-out. When the
   * r8 cell changes, Postgres persistence completes before this method returns
   * so discovery fan-out cannot resolve the previous canonical location.
   */
  async heartbeat(
    userId: string,
    location: LatLng,
  ): Promise<{ cellId: string; prevCellId: string | null; lat: number; lng: number }> {
    const fuzzed = fuzzLocation(location, 10);
    const cells = computeH3Cells(fuzzed.lat, fuzzed.lng);
    const cellId = cells.r8; // r8 is the presence fan-out resolution
    const previous = await this.redis.get(`presence:user_cell:${userId}`);
    const active = previous === cellId
      ? await this.isActive(userId)
      : await this.persistLocation(userId, fuzzed, cells);
    if (!active) throw new Error('Presence account unavailable');

    const [recorded, prevCellId] = (await this.redis.eval(
      RECORD_HEARTBEAT, 5, ...this.writeKeys(userId), `presence:cell:${cellId}`,
      userId, cellId, Date.now(), PresenceService.TTL_SECONDS, PresenceService.LAST_SEEN_TTL_SECONDS,
    )) as [number, string];
    if (recorded !== 1) throw new Error('Presence account unavailable');
    return { cellId, prevCellId: prevCellId || null, lat: fuzzed.lat, lng: fuzzed.lng };
  }

  private async isActive(userId: string): Promise<boolean> {
    const [user] = await this.db.query<Array<{ id: string }>>(
      'SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL', [userId],
    );
    return user !== undefined;
  }

  private async persistLocation(
    userId: string,
    fuzzed: LatLng,
    cells: ReturnType<typeof computeH3Cells>,
  ): Promise<boolean> {
    const [user] = await this.db.query<Array<{ id: string }>>(
      `WITH updated AS (
         UPDATE users
            SET location        = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
                location_h3_r4  = $4,
                location_h3_r5  = $5,
                location_h3_r6  = $6,
                location_h3_r7  = $7,
                location_h3_r8  = $8,
                location_h3_r9  = $9,
                location_h3_r10 = $10
          WHERE id = $1 AND deleted_at IS NULL
          RETURNING id
       ) SELECT id FROM updated`,
      [userId, fuzzed.lng, fuzzed.lat, cells.r4, cells.r5, cells.r6, cells.r7, cells.r8, cells.r9, cells.r10],
    );
    return user !== undefined;
  }

  /** Mark a live account offline immediately (called on socket disconnect). */
  async markOffline(userId: string): Promise<void> {
    if (!await this.isActive(userId)) return;
    await this.redis.eval(
      RECORD_OFFLINE, 4, ...this.writeKeys(userId), userId, Date.now(), PresenceService.LAST_SEEN_TTL_SECONDS,
    );
  }

  async purgeDeletedAccount(userId: string): Promise<void> {
    await purgeAccountPresence(this.redis, userId);
  }

  private writeKeys(userId: string): [string, string, string, string] {
    return [
      `presence:user_cell:${userId}`, `presence:user:${userId}`,
      `presence:last_seen:${userId}`, deletedAccountPresenceKey(userId),
    ];
  }

  /** Given a candidate list, return only those currently online. */
  async whichAreOnline(userIds: string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const keys = userIds.map((id) => `presence:user:${id}`);
    const values = await this.redis.mget(keys);
    const online = new Set<string>();
    values.forEach((v, i) => {
      if (v === '1') {
        const id = userIds[i];
        if (id !== undefined) online.add(id);
      }
    });
    return online;
  }

  /**
   * Last heartbeat/offline stamp for ranking (activityScore).
   * Keys are written on every heartbeat and on markOffline.
   * Returns ISO timestamps; missing keys are omitted.
   */
  async lastSeenMap(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const keys = userIds.map((id) => `presence:last_seen:${id}`);
    const values = await this.redis.mget(keys);
    const out = new Map<string, string>();
    values.forEach((v, i) => {
      if (v == null || v === '') return;
      const ms = Number(v);
      if (!Number.isFinite(ms) || ms <= 0) return;
      const id = userIds[i];
      if (id !== undefined) out.set(id, new Date(ms).toISOString());
    });
    return out;
  }

  /** Garbage-collect expired entries from a cell ZSET. Cheap; runs opportunistically. */
  async pruneCell(cellId: string): Promise<void> {
    const cutoff = Date.now() - PresenceService.TTL_SECONDS * 1000;
    await this.redis.zremrangebyscore(`presence:cell:${cellId}`, '-inf', cutoff);
  }

  /** Users currently in a presence cell, sorted by most recent heartbeat. */
  async usersInCell(cellId: string, limit = 50): Promise<string[]> {
    return this.redis.zrevrange(`presence:cell:${cellId}`, 0, limit - 1);
  }
}
