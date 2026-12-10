import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomInt } from 'node:crypto';

import { S3Service } from '../../common/s3.service';

/**
 * Lightweight in-process sweeper for expired stories.
 * Runs every 15 min. For multi-instance prod, prefer Bull or pg_cron.
 */
@Injectable()
export class StoriesCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoriesCleanupService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly s3: S3Service,
  ) {}

  onModuleInit(): void {
    // Stagger first sweep across instances (crypto RNG — not security-sensitive,
    // but avoids Sonar pseudorandom warning on Math.random).
    const delay = 30_000 + randomInt(0, 30_000);
    if (this.startupTimer !== null || this.timer !== null) return;
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      void this.sweep();
      this.timer = setInterval(() => void this.sweep(), 15 * 60_000);
      this.timer.unref();
    }, delay);
    this.startupTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.startupTimer !== null) clearTimeout(this.startupTimer);
    if (this.timer !== null) clearInterval(this.timer);
    this.startupTimer = null;
    this.timer = null;
  }

  async sweep(): Promise<void> {
    try {
      const expired = await this.db.query<Array<{ id: string; author_id: string; media_url: string; has_active_reference: boolean }>>(
        `WITH expired AS (
           UPDATE stories
              SET deleted_at = NOW()
            WHERE deleted_at IS NULL
              AND expires_at < NOW()
            RETURNING id, author_id, media_url
         )
         SELECT expired.id, expired.author_id, expired.media_url,
                EXISTS (
                  SELECT 1 FROM stories AS active
                   WHERE active.media_url = expired.media_url
                     AND active.deleted_at IS NULL
                     AND active.expires_at >= NOW()
                ) AS has_active_reference
           FROM expired`,
      );

      if (expired.length === 0) return;

      // Conservative snapshot guard for historical duplicate references.
      // This is not a durable lease or a concurrency-safe deletion protocol.
      const eligible = expired.filter(row => row.has_active_reference === false);
      const deferred = expired.length - eligible.length;
      const resolved = eligible.map(row => this.s3.storyCleanupKey(row.author_id, row.media_url));
      const keys = [...new Set(resolved.filter((key): key is string => key !== null))];
      const rejected = resolved.filter(key => key === null).length;
      if (rejected > 0) {
        this.logger.warn(`Story cleanup rejected ${rejected} non-canonical media references.`);
      }

      if (keys.length > 0) {
        const deleted = await this.s3.deleteObjectsByKeys(keys);
        if (deleted !== keys.length) throw new Error('Incomplete story cleanup');
      }

      // This is a storage-request result, not a durable recovery assertion.
      this.logger.log(`Expired stories marked: ${expired.length}; storage requests succeeded: ${keys.length}; rejected references: ${rejected}; deferred shared/unknown references: ${deferred}.`);
    } catch {
      this.logger.warn('Stories cleanup failed; durable recovery is not confirmed.');
    }
  }
}
