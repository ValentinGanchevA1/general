import { DataSource, type QueryRunner } from 'typeorm';
import { PrivilegedDbConnections, type PrivilegedConnection } from './privileged-db-connections';

const runtimeUrl = 'postgresql://nexus_staging_runtime:synthetic-api@127.0.0.1:5432/nexa_qa_bootstrap';
const analyticsUrl = 'postgresql://nexus_staging_analytics_privacy:synthetic-analytics@127.0.0.1:5432/nexa_qa_bootstrap';
const role = 'nexus_staging_analytics_privacy';
const keys = ['NODE_ENV', 'GITHUB_ACTIONS', 'NEXUS_GATE_23D_DISPOSABLE',
  'NODE_TLS_REJECT_UNAUTHORIZED', 'DATABASE_SSL_CA_PEM',
  'ACCOUNT_DELETION_DATABASE_URL', 'ACCOUNT_CLEANUP_DATABASE_URL',
  'MODERATION_DATABASE_URL', 'ANALYTICS_PRIVACY_DATABASE_URL', 'STORY_STORAGE_CLEANUP_DATABASE_URL'] as const;

const validIdentity = {
  login: role, effective: role, database_name: 'nexa_qa_bootstrap',
  restricted: true, no_memberships: true, no_create: true, server_tls: true,
};

function session(identity = validIdentity) {
  const calls: string[] = [];
  const query = jest.fn(async (sql: string): Promise<unknown> => {
    calls.push(sql.startsWith('SELECT session_user') ? 'verify' : 'query');
    return sql.startsWith('SELECT session_user') ? [identity] : [{ value: 1 }];
  });
  const managerQuery = jest.fn(async (): Promise<unknown> => {
    calls.push('transaction-query');
    return [{ value: 2 }];
  });
  const manager = {
    query: managerQuery,
    transaction: jest.fn(async (operation: (tx: { query: typeof managerQuery }) => Promise<unknown>) => {
      calls.push('transaction');
      return operation({ query: managerQuery });
    }),
  };
  const connect = jest.fn(async () => { calls.push('connect'); });
  const release = jest.fn(async () => { calls.push('release'); });
  return { calls, query, manager, connect, release,
    runner: { query, manager, connect, release } as unknown as QueryRunner };
}

describe('privileged session checkout (mock pools, no network)', () => {
  const previous = new Map<string, string | undefined>();
  let pools: PrivilegedDbConnections;
  let initial: ReturnType<typeof session>;
  let next: ReturnType<typeof session>;

  beforeEach(() => {
    for (const key of keys) {
      previous.set(key, process.env[key]);
      delete process.env[key];
    }
    process.env.NODE_ENV = 'production';
    process.env.ANALYTICS_PRIVACY_DATABASE_URL = analyticsUrl;
    initial = session();
    next = session();
    jest.spyOn(DataSource.prototype, 'initialize').mockImplementation(async function (this: DataSource) {
      return this;
    });
    jest.spyOn(DataSource.prototype, 'createQueryRunner')
      .mockReturnValueOnce(initial.runner).mockImplementation(() => next.runner);
    pools = new PrivilegedDbConnections({
      options: { type: 'postgres', url: runtimeUrl }, isInitialized: true,
    } as unknown as DataSource);
  });

  afterEach(async () => {
    try { await pools.onApplicationShutdown(); }
    finally {
      jest.restoreAllMocks();
      for (const key of keys) {
        const value = previous.get(key);
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('returns a narrow handle and verifies each checkout before the query', async () => {
    const access = await pools.analytics();
    expect(Object.keys(access).sort()).toEqual(['query', 'transaction']);
    expect(initial.calls).toEqual(['connect', 'verify', 'release']);
    await expect(access.query('SELECT 1')).resolves.toEqual([{ value: 1 }]);
    expect(next.calls).toEqual(['connect', 'verify', 'query', 'release']);
  });

  it.each([
    { login: 'unexpected_role' }, { effective: 'unexpected_role' },
    { database_name: 'wrong_db' }, { restricted: false },
    { no_memberships: false }, { no_create: false }, { server_tls: false },
  ])('rejects identity or TLS drift %j before operation', async drift => {
    const access = await pools.analytics();
    next = session({ ...validIdentity, ...drift });
    await expect(access.query('SELECT 1')).rejects.toMatchObject({
      response: { code: 'privileged.database_unavailable' },
    });
    expect(next.calls).toEqual(['connect', 'verify', 'release']);
  });

  it('rejects a retained handle when configuration is removed', async () => {
    const access = await pools.analytics();
    delete process.env.ANALYTICS_PRIVACY_DATABASE_URL;
    await expect(access.query('SELECT 1')).rejects.toMatchObject({
      response: { code: 'privileged.database_unavailable' },
    });
    expect(next.calls).toEqual([]);
  });

  it('rejects a retained handle when configuration changes during verification', async () => {
    const access = await pools.analytics();
    next.query.mockImplementationOnce(async () => {
      delete process.env.ANALYTICS_PRIVACY_DATABASE_URL;
      next.calls.push('verify');
      return [validIdentity];
    });
    await expect(access.query('SELECT 1')).rejects.toMatchObject({
      response: { code: 'privileged.database_unavailable' },
    });
    expect(next.calls).toEqual(['connect', 'verify', 'release']);
  });

  it('uses the checked-out runner transaction and releases it after completion', async () => {
    const access = await pools.analytics();
    await expect(access.transaction(tx => tx.query('SELECT 2'))).resolves.toEqual([{ value: 2 }]);
    expect(next.calls).toEqual(['connect', 'verify', 'transaction', 'transaction-query', 'release']);
  });

  it('preserves operation SQLSTATE without retrying', async () => {
    const access = await pools.analytics();
    const denied = Object.assign(new Error('synthetic denial'), { code: '42501' });
    next.query.mockImplementationOnce(async () => [validIdentity]).mockRejectedValueOnce(denied);
    await expect(access.query('SELECT 1')).rejects.toBe(denied);
    expect(next.query).toHaveBeenCalledTimes(2);
    expect(next.release).toHaveBeenCalledTimes(1);
  });

  it('refuses retained handles after shutdown', async () => {
    const access: PrivilegedConnection = await pools.analytics();
    await pools.onApplicationShutdown();
    await expect(access.query('SELECT 1')).rejects.toMatchObject({
      response: { code: 'privileged.database_unavailable' },
    });
    expect(next.calls).toEqual([]);
  });
});
