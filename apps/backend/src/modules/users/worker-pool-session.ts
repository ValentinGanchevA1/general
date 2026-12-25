import type { DataSource, QueryRunner } from 'typeorm';

/** Validate and execute on one checked-out connection, never two pool acquisitions.
 * Concurrent administrator changes between statements are not ruled out.
 * Never retry a possibly committed operation; the pool handles later reconnects.
 */
export async function withVerifiedWorkerSession<T>(
  db: DataSource,
  verify: (runner: QueryRunner) => Promise<void>,
  operation: (runner: QueryRunner) => Promise<T>,
): Promise<T> {
  const runner = db.createQueryRunner();
  try {
    await runner.connect();
    await verify(runner);
    return await operation(runner);
  } finally {
    await runner.release();
  }
}
