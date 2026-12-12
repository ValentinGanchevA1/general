import type { DataSource } from 'typeorm';

type CleanupJob = { user_id: string; lease_token: string };

/** Caller must supply the dedicated cleanup-role connection, never the API pool. */
export class AccountCleanupProcessor {
  constructor(
    private readonly db: Pick<DataSource, 'query'>,
    private readonly purge: (userId: string) => Promise<void>,
  ) {}

  async runOnce(): Promise<boolean> {
    await this.db.query('SELECT public.reap_account_cleanup()');
    const [job] = await this.db.query<CleanupJob[]>('SELECT * FROM public.claim_account_cleanup()');
    if (!job) return false;
    let succeeded = false;
    try {
      await this.purge(job.user_id);
      succeeded = true;
    } catch {
      // Retry through the durable queue; never persist provider error details.
    }
    const [result] = await this.db.query<Array<{ changed: boolean }>>(
      'SELECT public.finish_account_cleanup($1,$2,$3) AS changed',
      [job.user_id, job.lease_token, succeeded],
    );
    if (!result?.changed) throw new Error('Account cleanup lease lost');
    return true;
  }
}
