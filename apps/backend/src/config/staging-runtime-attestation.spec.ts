import { attestStagingWorkers } from './staging-runtime-attestation-workers';
import { attestStagingRuntime, type ProbeDependencies } from './staging-runtime-attestation';
import { resolvePostgresConnection } from './postgres-ssl';

const host = 'db.dvpgvchvackudnjyosag.supabase.co';
const redisHost = 'qa-only.upstash.io';
const env = {
  RENDER_SERVICE_ID: 'srv-dc3ccde8bjmc73f9jieg',
  DATABASE_URL: `postgresql://nexus_staging_api_login:DB_SECRET@${host}:5432/postgres?sslmode=verify-full`,
  REDIS_URL: `rediss://default:REDIS_SECRET@${redisHost}:6379/0`,
  NEXUS_ATTEST_DB_HOST: host,
  NEXUS_ATTEST_REDIS_HOST: redisHost,
  NEXUS_ATTEST_PRODUCTION_REDIS_HOST: 'production-cache.example.test',
};
const metadata = {
  database_matches: true, login_matches: true, effective_matches: true, read_only: true,
  server_tls: true, restricted_role: true, runtime_inherited: true, migrator_denied: true,
  ddl_denied: true, ownership_denied: true, tracker_exists: true, tracker_denied: true,
};

function fixture(row: Record<string, unknown> = metadata) {
  const db = {
    connect: jest.fn(async () => undefined),
    verifiedTls: jest.fn(() => true),
    query: jest.fn(async (sql: string) => ({ rows: sql.startsWith('SELECT') ? [row] : [] })),
    end: jest.fn(async () => undefined),
  };
  const redis = {
    connect: jest.fn(async () => undefined),
    verifiedTls: jest.fn(() => true),
    ping: jest.fn(async () => 'PONG'),
    disconnect: jest.fn(),
  };
  const dependencies: ProbeDependencies = {
    resolvePostgres: resolvePostgresConnection,
    database: jest.fn(() => db),
    redis: jest.fn(() => redis),
  };
  return { db, redis, dependencies };
}

describe('manual staging runtime attestation (mock clients only)', () => {
  it('uses verified TLS, read-only metadata, rollback and PING; never authorizes deployment', async () => {
    const f = fixture();
    const report = await attestStagingRuntime(env, f.dependencies);
    expect(f.dependencies.database).toHaveBeenCalledWith({
      url: expect.not.stringContaining('sslmode'), ssl: { rejectUnauthorized: true },
    });
    expect(f.db.query.mock.calls.map(([sql]) => sql)).toEqual([
      'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY',
      expect.stringContaining('pg_stat_ssl'), 'ROLLBACK',
    ]);
    expect(f.db.end).toHaveBeenCalledTimes(1);
    expect(f.redis.ping).toHaveBeenCalledTimes(1);
    expect(f.redis.disconnect).toHaveBeenCalledTimes(1);
    expect(report.disposition).toBe('PROBE_CHECKS_PASS_REVIEW_REQUIRED');
    expect(JSON.stringify(report)).not.toMatch(/DB_SECRET|REDIS_SECRET|upstash\.io|supabase\.co/);
  });

  it.each([
    { RENDER_SERVICE_ID: 'production' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { DATABASE_URL: env.DATABASE_URL.replace(host, 'db.hmtwlkplyjbskljntdkl.supabase.co'),
      NEXUS_ATTEST_DB_HOST: 'db.hmtwlkplyjbskljntdkl.supabase.co' },
    { DATABASE_URL: env.DATABASE_URL.replace(host, 'db.unknown.example'), NEXUS_ATTEST_DB_HOST: 'db.unknown.example' },
    { DATABASE_URL: env.DATABASE_URL.replace('verify-full', 'disable') },
    { DATABASE_URL: env.DATABASE_URL + '&ssl=true' },
    { DATABASE_URL: env.DATABASE_URL.replace(':5432', ':6543') },
    { DATABASE_URL: env.DATABASE_URL.replace('nexus_staging_api_login', 'postgres') },
    { REDIS_URL: env.REDIS_URL.replace('rediss:', 'redis:') },
    { REDIS_URL: env.REDIS_URL + '?tls=false' },
    { REDIS_URL: env.REDIS_URL.replace('/0', '/1') },
    { NEXUS_ATTEST_PRODUCTION_REDIS_HOST: redisHost },
    { NEXUS_ATTEST_PRODUCTION_REDIS_HOST: undefined },
    { NEXUS_ATTEST_REDIS_HOST: undefined },
  ])('rejects unsafe configuration before opening either client: %#', async (override) => {
    const f = fixture();
    const report = await attestStagingRuntime({ ...env, ...override }, f.dependencies);
    expect(f.dependencies.database).not.toHaveBeenCalled();
    expect(f.dependencies.redis).not.toHaveBeenCalled();
    expect(report.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
  });

  it('accepts only the pinned project and role on an approved session pooler', async () => {
    const f = fixture();
    const pooler = 'aws-0-eu-west-1.pooler.supabase.com';
    const pooled = { ...env, NEXUS_ATTEST_DB_HOST: pooler,
      DATABASE_URL: `postgresql://nexus_staging_api_login.dvpgvchvackudnjyosag:DB_SECRET@${pooler}:5432/postgres` };
    expect((await attestStagingRuntime(pooled, f.dependencies)).disposition).toBe('PROBE_CHECKS_PASS_REVIEW_REQUIRED');
    const wrong = fixture();
    await attestStagingRuntime({ ...pooled, DATABASE_URL: pooled.DATABASE_URL.replace('dvpgvchvackudnjyosag', 'hmtwlkplyjbskljntdkl') }, wrong.dependencies);
    expect(wrong.dependencies.database).not.toHaveBeenCalled();
    expect(wrong.dependencies.redis).not.toHaveBeenCalled();
  });

  it.each(['database_matches', 'login_matches', 'effective_matches', 'read_only', 'server_tls', 'restricted_role',
    'runtime_inherited', 'migrator_denied', 'ddl_denied', 'ownership_denied', 'tracker_exists', 'tracker_denied'])(
    'blocks on failed %s, rolls back and never connects to Redis', async (field) => {
      const f = fixture({ ...metadata, [field]: false });
      const report = await attestStagingRuntime(env, f.dependencies);
      expect(report.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
      expect(f.db.query).toHaveBeenLastCalledWith('ROLLBACK');
      expect(f.db.end).toHaveBeenCalledTimes(1);
      expect(f.dependencies.redis).not.toHaveBeenCalled();
    },
  );

  it('does not query an unverified PostgreSQL socket', async () => {
    const f = fixture();
    f.db.verifiedTls.mockReturnValueOnce(false);
    expect((await attestStagingRuntime(env, f.dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.db.query).not.toHaveBeenCalled();
    expect(f.db.end).toHaveBeenCalledTimes(1);
  });

  it('does not PING an unverified Redis socket', async () => {
    const f = fixture();
    f.redis.verifiedTls.mockReturnValueOnce(false);
    expect((await attestStagingRuntime(env, f.dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.redis.ping).not.toHaveBeenCalled();
    expect(f.redis.disconnect).toHaveBeenCalledTimes(1);
  });

  it('redacts database certificate errors and closes the client', async () => {
    const f = fixture();
    f.db.connect.mockRejectedValueOnce(new Error(env.DATABASE_URL));
    const report = await attestStagingRuntime(env, f.dependencies);
    expect(report.database.clientTlsVerified).toBe(false);
    expect(f.db.query).not.toHaveBeenCalled();
    expect(f.db.end).toHaveBeenCalledTimes(1);
    expect(f.dependencies.redis).not.toHaveBeenCalled();
    expect(JSON.stringify(report)).not.toContain('DB_SECRET');
  });

  it('redacts Redis certificate errors and closes the client', async () => {
    const f = fixture();
    f.redis.connect.mockRejectedValueOnce(new Error(env.REDIS_URL));
    const report = await attestStagingRuntime(env, f.dependencies);
    expect(report.redis.tlsVerified).toBe(false);
    expect(f.redis.ping).not.toHaveBeenCalled();
    expect(f.redis.disconnect).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(report)).not.toContain('REDIS_SECRET');
  });

  it('fails closed on a non-PONG response and disconnects', async () => {
    const f = fixture();
    f.redis.ping.mockResolvedValueOnce('NO');
    expect((await attestStagingRuntime(env, f.dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.redis.disconnect).toHaveBeenCalledTimes(1);
  });

  it('bounds a stalled Redis PING and disconnects', async () => {
    jest.useFakeTimers();
    try {
      const f = fixture();
      f.redis.ping.mockImplementationOnce(() => new Promise<string>(() => undefined));
      const pending = attestStagingRuntime(env, f.dependencies);
      await jest.advanceTimersByTimeAsync(5_001);
      expect((await pending).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
      expect(f.redis.disconnect).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });

  it('rolls back and closes after a metadata query failure', async () => {
    const f = fixture();
    f.db.query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('DB_SECRET'));
    const report = await attestStagingRuntime(env, f.dependencies);
    expect(report.database.rollbackCompleted).toBe(true);
    expect(f.db.end).toHaveBeenCalledTimes(1);
    expect(f.dependencies.redis).not.toHaveBeenCalled();
    expect(JSON.stringify(report)).not.toContain('DB_SECRET');
  });

  it('blocks if rollback fails even when metadata passes', async () => {
    const f = fixture();
    f.db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [metadata] })
      .mockRejectedValueOnce(new Error('rollback failed'));
    expect((await attestStagingRuntime(env, f.dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.db.end).toHaveBeenCalledTimes(1);
    expect(f.dependencies.redis).not.toHaveBeenCalled();
  });
});

describe('manual staging worker attestation (mock clients only)', () => {
  const workerEnv = {
    ...env, ACCOUNT_DELETION_REQUIRE_WORKER: 'true', ACCOUNT_CLEANUP_ENABLED: 'true',
    ACCOUNT_DELETION_DATABASE_URL: `postgresql://nexus_staging_deletion_worker:DELETE_TEST@${host}:5432/postgres?sslmode=verify-full`,
    ACCOUNT_CLEANUP_DATABASE_URL: `postgresql://nexus_staging_cleanup_worker:CLEANUP_TEST@${host}:5432/postgres?sslmode=verify-full`,
  };
  function workerFixture() {
    const deletion = fixture({ ok: true });
    const cleanup = fixture({ ok: true });
    const database = jest.fn().mockReturnValueOnce(deletion.db).mockReturnValueOnce(cleanup.db);
    return { deletion, cleanup, dependencies: { resolvePostgres: resolvePostgresConnection, database } };
  }
  it('uses separate read-only catalog sessions and never invokes worker routines', async () => {
    const f = workerFixture();
    const report = await attestStagingWorkers(workerEnv, f.dependencies);
    expect(report.disposition).toBe('PROBE_CHECKS_PASS_REVIEW_REQUIRED');
    expect(f.dependencies.database).toHaveBeenCalledTimes(2);
    for (const client of [f.deletion.db, f.cleanup.db]) {
      expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
        'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY',
        expect.stringContaining('pg_stat_ssl'), 'ROLLBACK',
      ]);
      expect(client.end).toHaveBeenCalledTimes(1);
    }
    expect(f.deletion.db.query).toHaveBeenNthCalledWith(2, expect.stringContaining("to_regprocedure('public.delete_account_atomic(uuid,text,integer)')"));
    expect(f.cleanup.db.query).toHaveBeenNthCalledWith(2, expect.stringContaining("to_regprocedure('public.claim_account_cleanup()')"));
    expect(JSON.stringify(report)).not.toMatch(/DELETE_TEST|CLEANUP_TEST|DB_SECRET|supabase\.co/);
  });
  it.each([
    { ACCOUNT_DELETION_DATABASE_URL: undefined },
    { ACCOUNT_CLEANUP_DATABASE_URL: undefined },
    { ACCOUNT_DELETION_REQUIRE_WORKER: 'false' },
    { ACCOUNT_CLEANUP_ENABLED: 'false' },
    { RENDER_SERVICE_ID: 'production' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { ACCOUNT_DELETION_DATABASE_URL: workerEnv.ACCOUNT_DELETION_DATABASE_URL.replace(host, 'db.hmtwlkplyjbskljntdkl.supabase.co') },
    { ACCOUNT_CLEANUP_DATABASE_URL: workerEnv.ACCOUNT_CLEANUP_DATABASE_URL.replace('CLEANUP_TEST', 'DELETE_TEST') },
    { ACCOUNT_CLEANUP_DATABASE_URL: workerEnv.ACCOUNT_CLEANUP_DATABASE_URL.replace('CLEANUP_TEST', '%44ELETE_TEST') },
    { ACCOUNT_DELETION_DATABASE_URL: workerEnv.ACCOUNT_DELETION_DATABASE_URL.replace('DELETE_TEST', 'DB_SECRET') },
    { ACCOUNT_DELETION_DATABASE_URL: workerEnv.ACCOUNT_DELETION_DATABASE_URL.replace('nexus_staging_deletion_worker', 'postgres') },
    { ACCOUNT_CLEANUP_DATABASE_URL: workerEnv.ACCOUNT_CLEANUP_DATABASE_URL.replace('verify-full', 'disable') },
    { ACCOUNT_CLEANUP_DATABASE_URL: workerEnv.ACCOUNT_CLEANUP_DATABASE_URL + '&sslmode=require' },
    { ACCOUNT_CLEANUP_DATABASE_URL: workerEnv.ACCOUNT_CLEANUP_DATABASE_URL.replace(':5432', ':6543') },
  ])('blocks unsafe worker configuration before connecting: %#', async override => {
    const f = workerFixture();
    expect((await attestStagingWorkers({ ...workerEnv, ...override }, f.dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.dependencies.database).not.toHaveBeenCalled();
  });
  it.each(['deletion', 'cleanup'])('blocks before opening either client if the %s resolver disables TLS verification', async role => {
    const f = workerFixture();
    const resolvePostgres = jest.fn((raw: string, settings: Parameters<typeof resolvePostgresConnection>[1]) => {
      const resolved = resolvePostgresConnection(raw, settings);
      const rejectedRaw = role === 'deletion' ? workerEnv.ACCOUNT_DELETION_DATABASE_URL : workerEnv.ACCOUNT_CLEANUP_DATABASE_URL;
      if (raw !== rejectedRaw) return resolved;
      // Deliberately violate the resolver's verified-TLS type to exercise the
      // runtime fail-closed check. The production resolver remains strictly typed.
      return { ...resolved, ssl: { rejectUnauthorized: false } } as unknown as ReturnType<typeof resolvePostgresConnection>;
    });
    const report = await attestStagingWorkers(workerEnv, { ...f.dependencies, resolvePostgres });
    expect(resolvePostgres).toHaveBeenCalledTimes(2);
    expect(f.dependencies.database).not.toHaveBeenCalled();
    expect(report.configuration.credentialsDistinct).toBe(true);
    expect(report.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(JSON.stringify(report)).not.toMatch(/DELETE_TEST|CLEANUP_TEST|DB_SECRET/);
  });
  it('does not open cleanup if deletion rollback fails after verified metadata', async () => {
    const f = workerFixture();
    f.deletion.db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ok: true }] })
      .mockRejectedValueOnce(new Error('DELETE_TEST'));
    const report = await attestStagingWorkers(workerEnv, f.dependencies);
    expect(report.deletion).toEqual({ clientTlsVerified: true, metadataVerified: true, rollbackCompleted: false, connectionClosed: true });
    expect(f.dependencies.database).toHaveBeenCalledTimes(1);
    expect(report.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(JSON.stringify(report)).not.toContain('DELETE_TEST');
  });
  it('does not report success when cleanup connection closure fails', async () => {
    const f = workerFixture();
    f.cleanup.db.end.mockRejectedValueOnce(new Error('CLEANUP_TEST'));
    const report = await attestStagingWorkers(workerEnv, f.dependencies);
    expect(report.cleanup).toEqual({ clientTlsVerified: true, metadataVerified: true, rollbackCompleted: true, connectionClosed: false });
    expect(report.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(JSON.stringify(report)).not.toContain('CLEANUP_TEST');
  });
  it('blocks on unverified client TLS without querying or opening cleanup', async () => {
    const f = workerFixture();
    f.deletion.db.verifiedTls.mockReturnValueOnce(false);
    expect((await attestStagingWorkers(workerEnv, f.dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.deletion.db.query).not.toHaveBeenCalled();
    expect(f.deletion.db.end).toHaveBeenCalledTimes(1);
    expect(f.dependencies.database).toHaveBeenCalledTimes(1);
  });
  it('blocks on false metadata and rolls back', async () => {
    const f = workerFixture();
    f.deletion.db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ok: false }] });
    expect((await attestStagingWorkers(workerEnv, f.dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.deletion.db.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(f.dependencies.database).toHaveBeenCalledTimes(1);
  });
  it('redacts worker errors and never reports success after cleanup failure', async () => {
    const f = workerFixture();
    f.cleanup.db.connect.mockRejectedValueOnce(new Error(workerEnv.ACCOUNT_CLEANUP_DATABASE_URL));
    const report = await attestStagingWorkers(workerEnv, f.dependencies);
    expect(report.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.cleanup.db.end).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(report)).not.toContain('CLEANUP_TEST');
  });
});
