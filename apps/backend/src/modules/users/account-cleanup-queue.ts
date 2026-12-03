import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';

export class AccountCleanupQueue {
  constructor(
    private readonly db: DataSource,
    private readonly cleanup: (id: string) => Promise<void>,
  ) {}

  async snapshot() {
    const [metrics] = await this.db.query<Array<{
      pending: number;
      ready: number;
      expiredLeases: number;
      retried: number;
      oldestSeconds: number;
    }>>(
      `SELECT count(*)::int AS pending,
        count(*) FILTER (WHERE available_at <= snapshot.at
          AND (lease_until IS NULL OR lease_until <= snapshot.at))::int AS ready,
        count(*) FILTER (WHERE lease_until <= snapshot.at)::int AS "expiredLeases",
        count(*) FILTER (WHERE attempts > 1)::int AS retried,
        COALESCE(GREATEST(0, floor(extract(epoch FROM snapshot.at - min(enqueued_at)))), 0)::int
          AS "oldestSeconds"
      FROM account_cleanup.jobs
      CROSS JOIN (SELECT statement_timestamp() AS at) AS snapshot
      GROUP BY snapshot.at`,
    );
    return metrics ?? { pending: 0, ready: 0, expiredLeases: 0, retried: 0, oldestSeconds: 0 };
  }

  async runOnce(): Promise<'idle' | 'complete' | 'retry' | 'lease_lost'> {
    const token = randomUUID();
    const [job] = await this.db.query<Array<{ user_id: string }>>(
      `WITH next_job AS (
         SELECT user_id FROM account_cleanup.jobs
         WHERE available_at <= clock_timestamp()
           AND (lease_until IS NULL OR lease_until <= clock_timestamp())
         ORDER BY available_at, user_id LIMIT 1 FOR UPDATE SKIP LOCKED
       ), claimed AS (
         UPDATE account_cleanup.jobs AS j
         SET lease_token = $1, lease_until = clock_timestamp() + interval '5 minutes',
             attempts = LEAST(j.attempts, 30) + 1
         FROM next_job WHERE j.user_id = next_job.user_id RETURNING j.user_id
       ) SELECT user_id FROM claimed`, [token],
    );
    if (!job) return 'idle';

    try {
      await this.cleanup(job.user_id);
    } catch {
      const rows = await this.db.query<Array<{ user_id: string }>>(
        `WITH rescheduled AS (
           UPDATE account_cleanup.jobs
           SET available_at = clock_timestamp() + make_interval(secs => LEAST(3600, 5 * power(2, attempts))),
               lease_token = NULL, lease_until = NULL
           WHERE user_id = $1 AND lease_token = $2 AND lease_until > clock_timestamp()
           RETURNING user_id
         ) SELECT user_id FROM rescheduled`, [job.user_id, token],
      );
      return rows.length ? 'retry' : 'lease_lost';
    }

    const rows = await this.db.query<Array<{ user_id: string }>>(
      `WITH completed AS (
         DELETE FROM account_cleanup.jobs
         WHERE user_id = $1 AND lease_token = $2 AND lease_until > clock_timestamp()
         RETURNING user_id
       ) SELECT user_id FROM completed`, [job.user_id, token],
    );
    return rows.length ? 'complete' : 'lease_lost';
  }
}
