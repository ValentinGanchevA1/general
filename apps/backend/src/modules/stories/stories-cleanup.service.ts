import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomInt } from 'node:crypto';

import { S3Service } from '../../common/s3.service';

function isStoryCleanupRow(row: unknown): row is { media_url: string } {
  return typeof row === 'object' && row !== null
    && 'media_url' in row && typeof row.media_url === 'string';
}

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
      const result: unknown = await this.db.query(
        `UPDATE stories
            SET deleted_at = NOW()
          WHERE deleted_at IS NULL
            AND expires_at < NOW()
          RETURNING id, media_url`,
      );
      // TypeORM's PostgreSQL UPDATE result is [rows, rowCount].
      const rows = Array.isArray(result) && result.length === 2
        && Array.isArray(result[0]) && typeof result[1] === 'number'
        ? result[0]
        : result;
      if (!Array.isArray(rows) || !rows.every(isStoryCleanupRow)) return;

      if (rows.length === 0) return;

      const keys = rows
        .map((r) => this.keyFromPublicUrl(r.media_url))
        .filter((k): k is string => Boolean(k));

      if (keys.length > 0) {
        await this.s3.deleteObjectsByKeys(keys);
      }

      this.logger.log(`Swept ${rows.length} expired stories (${keys.length} S3 keys).`);
    } catch (err) {
      this.logger.warn(`Stories cleanup failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  private keyFromPublicUrl(url: string): string | null {
    try {
      const u = new URL(url);
      const path = u.pathname.replace(/^\//, '');
      if (path.startsWith('stories/')) return path;
      return null;
    } catch {
      return null;
    }
  }
}
