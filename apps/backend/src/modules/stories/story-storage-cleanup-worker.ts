import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrivilegedDbConnections, type StoryStorageCleanupConnection, type StoryStorageJob } from '../../common/privileged-db-connections';
import { S3Service } from '../../common/s3.service';
import { requiresStagingWorkerIsolation } from '../../config/staging-runtime-attestation-workers';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class StoryStorageCleanupWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StoryStorageCleanupWorker.name);
  private connection?: StoryStorageCleanupConnection;
  private active?: Promise<boolean>;
  private timer?: ReturnType<typeof setInterval>;
  private stopping = false;

  constructor(private readonly pools: PrivilegedDbConnections, private readonly s3: S3Service) {}

  async onModuleInit(): Promise<void> {
    if (this.stopping || this.connection) return;
    const required = process.env.NODE_ENV === 'production' || requiresStagingWorkerIsolation(process.env);
    if (!required && !process.env.STORY_STORAGE_CLEANUP_DATABASE_URL?.trim()) return;
    try {
      this.s3.assertStoryCleanupConfigured();
      const connection = await this.pools.storyStorageCleanup();
      await connection.attest();
      if (this.stopping) throw new Error('Worker stopping');
      this.connection = connection;
      this.timer = setInterval(() => {
        void this.runOnce().catch(() => this.logger.warn('Story storage cleanup iteration failed'));
      }, 5000);
      this.timer.unref();
    } catch { throw new Error('Restricted story storage cleanup unavailable'); }
  }

  runOnce(): Promise<boolean> {
    if (this.stopping || !this.connection) return Promise.resolve(false);
    this.active ??= this.process(this.connection).finally(() => { this.active = undefined; });
    return this.active;
  }

  private async process(connection: StoryStorageCleanupConnection): Promise<boolean> {
    await connection.reap();
    const job = await connection.claim();
    if (!job) return false;
    if (!uuid.test(job.job_id) || !uuid.test(job.lease_token) || !uuid.test(job.author_id)) {
      // Do not call provider or finish with malformed identifiers. Lease recovery handles it.
      throw new Error('Invalid story cleanup job');
    }
    const succeeded = await this.purge(connection, job);
    // Each capability attests a fresh checked-out connection. A failed finish
    // must not retry a possibly committed operation; the lease protocol recovers it.
    if (!await connection.finish(job.job_id, job.lease_token, succeeded)) {
      throw new Error('Story storage cleanup lease lost');
    }
    return true;
  }

  private async purge(connection: StoryStorageCleanupConnection, job: StoryStorageJob): Promise<boolean> {
    try {
      const key = this.s3.storyCleanupKey(job.author_id, job.media_url);
      if (!key || key !== job.object_key || this.stopping) return false;
      await connection.attest();
      if (this.stopping) return false;
      // The permanent registry fence disallows new references to this object URL.
      // No pool connection is held across external provider I/O.
      return await this.s3.deleteObjectsByKeys([key]) === 1;
    } catch { return false; }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    try { await this.active; } catch { /* lease-based recovery remains durable */ }
    this.connection = undefined;
  }
}
