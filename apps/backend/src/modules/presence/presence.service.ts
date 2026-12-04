import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type Redis from 'ioredis';

import { computeH3Cells, fuzzLocation, type LatLng } from '@g88/shared';

import { REDIS_CLIENT } from '../../config/redis.provider';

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
    const now = Date.now();

    const prevCellKey = `presence:user_cell:${userId}`;
    const prevCellId = await this.redis.get(prevCellKey);

    const pipe = this.redis.pipeline();
    pipe.set(`presence:user:${userId}`, '1', 'EX', PresenceService.TTL_SECONDS);
    pipe.set(
      `presence:last_seen:${userId}`,
      String(now),
      'EX',
      PresenceService.LAST_SEEN_TTL_SECONDS,
    );
    pipe.set(prevCellKey, cellId, 'EX', PresenceService.TTL_SECONDS);
    pipe.zadd(`presence:cell:${cellId}`, now, userId);
    pipe.expire(`presence:cell:${cellId}`, PresenceService.TTL_SECONDS);

    if (prevCellId && prevCellId !== cellId) {
      pipe.zrem(`presence:cell:${prevCellId}`, userId);
    }

    // Discovery resolution reads the persisted Postgres location. Keep this
    // write in the heartbeat's ordering boundary whenever the canonical r8
    // location changes; returning earlier can publish the new movement against
    // the previous database coordinates.
    if (!prevCellId || prevCellId !== cellId) {
      await this.persistLocation(userId, fuzzed, cells);
    }

    await pipe.exec();

    return {
      cellId,
      prevCellId: prevCellId && prevCellId !== cellId ? prevCellId : null,
      lat: fuzzed.lat,
      lng: fuzzed.lng,
    };
  }

  private async persistLocation(
    userId: string,
    fuzzed: LatLng,
    cells: ReturnType<typeof computeH3Cells>,
  ): Promise<void> {
    await this.db.query(
      `UPDATE users
          SET location        = ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
              location_h3_r4  = $4,
              location_h3_r5  = $5,
              location_h3_r6  = $6,
              location_h3_r7  = $7,
              location_h3_r8  = $8,
              location_h3_r9  = $9,
              location_h3_r10 = $10
        WHERE id = $1
          AND deleted_at IS NULL`,
      [userId, fuzzed.lng, fuzzed.lat, cells.r4, cells.r5, cells.r6, cells.r7, cells.r8, cells.r9, cells.r10],
    );
  }

  /** Mark a user offline immediately (called on socket disconnect). */
  async purgeDeletedUser(userId: string): Promise<void> {
    const cellKey = `presence:user_cell:${userId}`;
    const cell = await this.redis.get(cellKey);
    const pipe = this.redis.pipeline();
    pipe.del(`presence:user:${userId}`, `presence:last_seen:${userId}`, cellKey);
    if (cell) pipe.zrem(`presence:cell:${cell}`, userId);
    const results = await pipe.exec();
    if (!results || results.some(([error]) => error != null)) throw new Error('Presence cleanup failed');
  }

  async markOffline(userId: string): Promise<void> {
    const cellKey = `presence:user_cell:${userId}`;
    const cellId = await this.redis.get(cellKey);
    const now = Date.now();
    const pipe = this.redis.pipeline();
    pipe.del(`presence:user:${userId}`);
    pipe.set(
      `presence:last_seen:${userId}`,
      String(now),
      'EX',
      PresenceService.LAST_SEEN_TTL_SECONDS,
    );
    pipe.del(cellKey);
    if (cellId) pipe.zrem(`presence:cell:${cellId}`, userId);
    await pipe.exec();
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
