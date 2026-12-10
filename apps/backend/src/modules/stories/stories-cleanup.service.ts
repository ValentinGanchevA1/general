import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { randomInt } from 'node:crypto';

/**
 * Mark expired stories in bounded transactions. Migration 0082 queues storage
 * cleanup atomically; only the dedicated storage worker may process that queue.
 */
@Injectable()
export class StoriesCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoriesCleanupService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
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
      // Bound the mutation and skip other workers' locked rows. The AFTER
      // UPDATE trigger inserts/updates the durable intent in this transaction.
      await this.db.query(`WITH due AS (
        SELECT id FROM public.stories
        WHERE deleted_at IS NULL AND expires_at <= NOW()
        ORDER BY expires_at,id LIMIT 200 FOR UPDATE SKIP LOCKED
      )
      UPDATE public.stories s SET deleted_at=NOW()
      FROM due WHERE s.id=due.id AND s.deleted_at IS NULL`);
    } catch {
      this.logger.warn('Story expiry transaction failed; cleanup will retry.');
    }
  }
}
