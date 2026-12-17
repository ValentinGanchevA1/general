import { attestStagingRuntime, reviewStagingRuntimeConfiguration, type ProbeDependencies } from './staging-runtime-attestation';

const staging = {
  RENDER_SERVICE_ID: 'srv-dc3ccde8bjmc73f9jieg',
  NEXUS_ATTEST_DB_HOST: 'db.dvpgvchvackudnjyosag.supabase.co',
  DATABASE_URL: 'postgresql://nexus_staging_api_login:fixture@db.dvpgvchvackudnjyosag.supabase.co/postgres?sslmode=verify-full',
  NEXUS_ATTEST_REDIS_HOST: 'fixture.upstash.io',
  NEXUS_ATTEST_PRODUCTION_REDIS_HOST: 'separate-fixture.upstash.io',
  REDIS_URL: 'rediss://default:fixture@fixture.upstash.io/0',
};

const healthyRow = Object.fromEntries([
  'database_matches', 'login_matches', 'effective_matches', 'read_only', 'server_tls',
  'restricted_role', 'runtime_inherited', 'migrator_denied', 'ddl_denied',
  'ownership_denied', 'tracker_exists', 'tracker_denied',
].map(key => [key, true]));

function fixture() {
  const db = {
    connect: jest.fn(async () => {}),
    verifiedTls: jest.fn(() => true),
    query: jest.fn(async (sql: string) => ({ rows: sql.startsWith('SELECT') ? [healthyRow] : [] })),
    end: jest.fn(async () => {}),
  };
  const redis = {
    connect: jest.fn(async () => {}),
    verifiedTls: jest.fn(() => true),
    ping: jest.fn(async () => 'PONG'),
    disconnect: jest.fn(),
  };
  const dependencies: jest.Mocked<ProbeDependencies> = {
    resolvePostgres: jest.fn((url, _env) => ({
      url, ssl: { rejectUnauthorized: true, ca: 'fixture' },
    })),
    database: jest.fn(_settings => db),
    redis: jest.fn(_settings => redis),
  };
  return { db, redis, dependencies };
}

describe('staging runtime attestation with in-memory probes', () => {
  it('reviews direct and pooled target configuration without constructing drivers', () => {
    const pooler = 'fixture.pooler.supabase.com';
    const approved = {
      databaseTargetApproved: true, redisTargetApproved: true, serviceApproved: true, redisHostsDistinct: true,
    };
    expect(reviewStagingRuntimeConfiguration(staging)).toEqual(approved);
    expect(reviewStagingRuntimeConfiguration({
      ...staging,
      NEXUS_ATTEST_DB_HOST: pooler,
      DATABASE_URL: `postgresql://nexus_staging_api_login.dvpgvchvackudnjyosag:fixture@${pooler}:5432/postgres`,
    })).toEqual(approved);
  });

  it.each([
    { RENDER_SERVICE_ID: 'different-service' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { DATABASE_URL: '' },
    { DATABASE_URL: 'malformed' },
    { NEXUS_ATTEST_DB_HOST: 'x'.repeat(254) },
    { NEXUS_ATTEST_DB_HOST: 'fixture.invalid' },
    { DATABASE_URL: staging.DATABASE_URL.replace('postgresql:', 'https:') },
    { DATABASE_URL: staging.DATABASE_URL.replace('.co/postgres', '.co:6432/postgres') },
    { DATABASE_URL: staging.DATABASE_URL.replace('/postgres?', '/other?') },
    { DATABASE_URL: staging.DATABASE_URL.replace('api_login:', 'different_login:') },
    { DATABASE_URL: staging.DATABASE_URL.replace(':fixture@', '@') },
    { DATABASE_URL: staging.DATABASE_URL + '#fragment' },
    { DATABASE_URL: staging.DATABASE_URL + '&sslmode=require' },
    { DATABASE_URL: staging.DATABASE_URL.replace('verify-full', 'disable') },
    { REDIS_URL: '' },
    { REDIS_URL: 'malformed' },
    { NEXUS_ATTEST_PRODUCTION_REDIS_HOST: 'fixture.upstash.io' },
    { NEXUS_ATTEST_REDIS_HOST: 'fixture.invalid' },
    { REDIS_URL: staging.REDIS_URL.replace('rediss:', 'redis:') },
    { REDIS_URL: staging.REDIS_URL.replace('.io/0', '.io:6380/0') },
    { REDIS_URL: staging.REDIS_URL.replace('/0', '/1') },
    { REDIS_URL: staging.REDIS_URL + '?option=value' },
    { REDIS_URL: staging.REDIS_URL + '#fragment' },
    { REDIS_URL: staging.REDIS_URL.replace('default:', 'other:') },
    { REDIS_URL: staging.REDIS_URL.replace(':fixture@', '@') },
  ])('blocks driver creation for invalid configuration %#', async overrides => {
    const { dependencies } = fixture();
    const result = await attestStagingRuntime({ ...staging, ...overrides }, dependencies);
    expect(result.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(dependencies.database).not.toHaveBeenCalled();
    expect(dependencies.redis).not.toHaveBeenCalled();
  });

  it('requires verified PostgreSQL TLS before constructing the client', async () => {
    const { dependencies } = fixture();
    dependencies.resolvePostgres.mockReturnValueOnce({ url: staging.DATABASE_URL });
    expect((await attestStagingRuntime(staging, dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(dependencies.database).not.toHaveBeenCalled();
  });

  it('records a successful read-only transaction and ping for review', async () => {
    const { db, redis, dependencies } = fixture();
    const result = await attestStagingRuntime(staging, dependencies);
    expect(result.disposition).toBe('PROBE_CHECKS_PASS_REVIEW_REQUIRED');
    expect(db.query).toHaveBeenNthCalledWith(1, expect.stringMatching(/^BEGIN /));
    expect(db.query).toHaveBeenNthCalledWith(2, expect.stringMatching(/^SELECT/));
    expect(db.query).toHaveBeenNthCalledWith(3, 'ROLLBACK');
    expect(db.end).toHaveBeenCalledTimes(1);
    expect(redis.disconnect).toHaveBeenCalledTimes(1);
  });

  it('closes the database without sending SQL when client TLS fails', async () => {
    const { db, redis, dependencies } = fixture();
    db.verifiedTls.mockReturnValue(false);
    const result = await attestStagingRuntime(staging, dependencies);
    expect(result.database).toMatchObject({ clientTlsVerified: false, connectionClosed: true });
    expect(db.query).not.toHaveBeenCalled();
    expect(redis.connect).not.toHaveBeenCalled();
  });

  it('blocks on ambiguous metadata and still closes the transaction', async () => {
    const { db, redis, dependencies } = fixture();
    db.query.mockResolvedValue({ rows: [healthyRow, healthyRow] });
    const result = await attestStagingRuntime(staging, dependencies);
    expect(result.database).toMatchObject({ databaseMatches: false, rollbackCompleted: true, connectionClosed: true });
    expect(redis.connect).not.toHaveBeenCalled();
  });

  it('reports failed rollback and close without disclosing driver errors', async () => {
    const { db, dependencies } = fixture();
    db.query.mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('metadata fixture')).mockRejectedValueOnce(new Error('rollback fixture'));
    db.end.mockRejectedValueOnce(new Error('close fixture'));
    const result = await attestStagingRuntime(staging, dependencies);
    expect(result.database).toMatchObject({ rollbackCompleted: false, connectionClosed: false });
    expect(result.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(JSON.stringify(result)).not.toContain('fixture');
  });

  it.each(['unverified', 'unexpected-ping', 'failed-connect'] as const)('blocks Redis case %s and disconnects', async mode => {
    const { redis, dependencies } = fixture();
    if (mode === 'unverified') redis.verifiedTls.mockReturnValueOnce(false);
    if (mode === 'unexpected-ping') redis.ping.mockResolvedValueOnce('NOT PONG');
    if (mode === 'failed-connect') redis.connect.mockRejectedValueOnce(new Error('connect fixture'));
    expect((await attestStagingRuntime(staging, dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(redis.disconnect).toHaveBeenCalledTimes(1);
    if (mode !== 'unexpected-ping') expect(redis.ping).not.toHaveBeenCalled();
  });

  it('blocks when a probe factory throws or Redis cleanup fails', async () => {
    const { redis, dependencies } = fixture();
    dependencies.database.mockImplementationOnce(() => { throw new Error('factory fixture'); });
    expect((await attestStagingRuntime(staging, dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    redis.disconnect.mockImplementationOnce(() => { throw new Error('disconnect fixture'); });
    expect((await attestStagingRuntime(staging, dependencies)).redis.connectionClosed).toBe(false);
  });

  it('closes a probe whose connection exceeds the deadline', async () => {
    jest.useFakeTimers();
    try {
      const { db, dependencies } = fixture();
      db.connect.mockReturnValueOnce(new Promise<void>(() => {}));
      const pending = attestStagingRuntime(staging, dependencies);
      await jest.advanceTimersByTimeAsync(5000);
      expect((await pending).database.connectionClosed).toBe(true);
      expect(db.query).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });
});


