import type { DataSource } from 'typeorm';
import type { S3Service } from '../../common/s3.service';
import type { PresenceService } from '../presence/presence.service';
import { AccountCleanupRunner } from './account-cleanup-runner';

const runtimeUrl = 'postgresql://api:api-fixture@127.0.0.1:5432/fixture';
const workerUrl = 'postgresql://nexus_staging_cleanup_worker:cleanup-fixture@127.0.0.1:5432/fixture';
const job = { user_id: 'synthetic-user', lease_token: 'synthetic-token' };
const routineSql = {
  reap: 'SELECT public.reap_account_cleanup()',
  claim: 'SELECT * FROM public.claim_account_cleanup()',
  finish: 'SELECT public.finish_account_cleanup($1,$2,$3) AS changed',
} as const;

type QueryKind = 'catalog' | keyof typeof routineSql | 'unknown';

// The catalog probe contains routine names as SQL literals, not invocations.
// Match actual processor statements exactly, never by a routine-name substring.
function classifyQuery(sql: unknown): QueryKind {
  if (typeof sql !== 'string') return 'unknown';
  if (sql.startsWith('SELECT session_user=$1 AND current_user=$1')) return 'catalog';
  if (sql === routineSql.reap) return 'reap';
  if (sql === routineSql.claim) return 'claim';
  if (sql === routineSql.finish) return 'finish';
  return 'unknown';
}

function fakePool() {
  const runner = {
    connect: jest.fn().mockResolvedValue(undefined),
    query: jest.fn().mockImplementation(async (sql: string) => {
      switch (classifyQuery(sql)) {
        case 'catalog': return [{ ok: true }];
        case 'reap': return [{ reap_account_cleanup: 0 }];
        case 'claim': return [job];
        case 'finish': return [{ changed: true }];
        default: throw new Error('Unexpected cleanup SQL in unit fixture');
      }
    }),
    release: jest.fn().mockResolvedValue(undefined),
  };
  const createQueryRunner = jest.fn().mockReturnValue(runner);
  const initialize = jest.fn().mockResolvedValue(undefined);
  const destroy = jest.fn().mockResolvedValue(undefined);
  const db = { createQueryRunner, initialize, destroy, isInitialized: true } as unknown as DataSource;
  return { db, runner, createQueryRunner, initialize, destroy };
}

describe('AccountCleanupRunner binding and session guards (no database or providers)', () => {
  const originalEnv = process.env;
  let worker: AccountCleanupRunner;
  let pool: ReturnType<typeof fakePool>;
  let deleteUserObjects: jest.Mock;
  let purgeDeletedUser: jest.Mock;
  let createConnection: jest.SpyInstance;

  beforeEach(() => {
    process.env = { ...originalEnv, DATABASE_URL: runtimeUrl,
      ACCOUNT_CLEANUP_DATABASE_URL: workerUrl, ACCOUNT_CLEANUP_ENABLED: 'true' };
    delete process.env.RENDER_SERVICE_ID;
    delete process.env.DATABASE_SSL_CA_PEM;
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    pool = fakePool();
    deleteUserObjects = jest.fn().mockResolvedValue(undefined);
    purgeDeletedUser = jest.fn().mockResolvedValue(undefined);
    worker = new AccountCleanupRunner({ deleteUserObjects } as unknown as S3Service,
      { purgeDeletedUser } as unknown as PresenceService);
    createConnection = jest.spyOn(worker as unknown as {
      createConnection(configuration: unknown): DataSource;
    }, 'createConnection').mockReturnValue(pool.db);
  });

  afterEach(async () => {
    await worker.onModuleDestroy();
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  const executed = (runner: ReturnType<typeof fakePool>['runner'], kind: QueryKind) =>
    runner.query.mock.calls.filter(([sql]) => classifyQuery(sql) === kind);

  it('distinguishes catalog references from actual routine execution', async () => {
    await worker.onModuleInit();
    expect(executed(pool.runner, 'catalog')).toHaveLength(1);
    const [probe] = executed(pool.runner, 'catalog');
    for (const name of ['reap_account_cleanup', 'claim_account_cleanup', 'finish_account_cleanup']) {
      expect(probe?.[0]).toContain(name);
    }
    expect(probe?.[1]).toEqual(['nexus_staging_cleanup_worker','fixture']);
    expect(probe?.[0]).toContain('pg_catalog.current_database()=$2');
    for (const kind of ['reap', 'claim', 'finish', 'unknown'] as const) {
      expect(executed(pool.runner, kind)).toHaveLength(0);
    }
  });

  it('initializes once and rechecks the same session before every SQL or provider boundary', async () => {
    await Promise.all([worker.onModuleInit(), worker.onModuleInit()]);
    await expect(worker.runOnce()).resolves.toBe(true);
    expect(createConnection).toHaveBeenCalledTimes(1);
    expect(pool.createQueryRunner).toHaveBeenCalledTimes(6);
    expect(executed(pool.runner, 'catalog')).toHaveLength(6);
    expect(executed(pool.runner, 'catalog').every(([sql]) =>
      typeof sql === 'string' && sql.includes('rolcanlogin') &&
      sql.includes('member=o.oid OR roleid=o.oid') && sql.includes('rolinherit') &&
      sql.includes('SELECT * FROM actual EXCEPT SELECT * FROM expected') &&
      sql.includes("o.rolname='nexus_account_cleanup_owner'") && sql.includes('EXECUTE WITH GRANT OPTION'))).toBe(true);
    expect(pool.runner.release).toHaveBeenCalledTimes(6);
    expect(deleteUserObjects).toHaveBeenCalledWith(job.user_id);
    expect(purgeDeletedUser).toHaveBeenCalledWith(job.user_id);
    expect(executed(pool.runner, 'finish')).toHaveLength(1);
    expect(pool.runner.query.mock.calls.map(([sql]) => classifyQuery(sql))).toEqual([
      'catalog', 'catalog', 'reap', 'catalog', 'claim', 'catalog', 'catalog', 'catalog', 'finish',
    ]);
    expect(pool.runner.query).toHaveBeenLastCalledWith(routineSql.finish, [job.user_id, job.lease_token, true]);
  });

  it.each([
    ['removed URL', 'ACCOUNT_CLEANUP_DATABASE_URL', undefined],
    ['changed URL', 'ACCOUNT_CLEANUP_DATABASE_URL', workerUrl.replace('cleanup-fixture', 'new-fixture')],
    ['changed runtime', 'DATABASE_URL', runtimeUrl.replace('api-fixture', 'other-fixture')],
    ['disabled flag', 'ACCOUNT_CLEANUP_ENABLED', 'false'],
    ['changed CA', 'DATABASE_SSL_CA_PEM', 'synthetic-change'],
    ['changed TLS override', 'NODE_TLS_REJECT_UNAUTHORIZED', '0'],
  ] as const)('rejects %s without using the cached pool', async (_label, key, value) => {
    await worker.onModuleInit();
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    await expect(worker.runOnce()).rejects.toThrow('Restricted cleanup configuration unavailable');
    expect(pool.createQueryRunner).toHaveBeenCalledTimes(1);
    expect(deleteUserObjects).not.toHaveBeenCalled();
    expect(purgeDeletedUser).not.toHaveBeenCalled();
  });

  it('rejects configuration drift during checkout before SQL execution', async () => {
    await worker.onModuleInit();
    pool.runner.connect.mockImplementationOnce(async () => { delete process.env.ACCOUNT_CLEANUP_DATABASE_URL; });
    await expect(worker.runOnce()).rejects.toThrow('Restricted cleanup configuration unavailable');
    for (const kind of ['reap', 'claim', 'finish', 'unknown'] as const) {
      expect(executed(pool.runner, kind)).toHaveLength(0);
    }
    expect(deleteUserObjects).not.toHaveBeenCalled();
    expect(purgeDeletedUser).not.toHaveBeenCalled();
    expect(pool.runner.release).toHaveBeenCalledTimes(2);
  });

  it('rejects a changed session role before cleanup SQL', async () => {
    await worker.onModuleInit();
    pool.runner.query.mockResolvedValueOnce([{ ok: false }]);
    await expect(worker.runOnce()).rejects.toThrow('Invalid cleanup role');
    for (const kind of ['reap', 'claim', 'finish', 'unknown'] as const) {
      expect(executed(pool.runner, kind)).toHaveLength(0);
    }
    expect(deleteUserObjects).not.toHaveBeenCalled();
    expect(purgeDeletedUser).not.toHaveBeenCalled();
    expect(pool.runner.release).toHaveBeenCalledTimes(2);
  });

  it('blocks presence and finish when configuration changes during provider I/O', async () => {
    await worker.onModuleInit();
    deleteUserObjects.mockImplementationOnce(async () => { process.env.ACCOUNT_CLEANUP_ENABLED = 'false'; });
    await expect(worker.runOnce()).rejects.toThrow('Restricted cleanup configuration unavailable');
    expect(deleteUserObjects).toHaveBeenCalledTimes(1);
    expect(purgeDeletedUser).not.toHaveBeenCalled();
    expect(executed(pool.runner, 'finish')).toHaveLength(0);
  });

  it('denies initially insecure sslmode before pool initialization', async () => {
    process.env.NODE_ENV = 'production';
    process.env.ACCOUNT_CLEANUP_DATABASE_URL = workerUrl + '?sslmode=disable';
    await expect(worker.onModuleInit()).rejects.toThrow('Restricted worker TLS unavailable');
    expect(createConnection).not.toHaveBeenCalled();
    expect(deleteUserObjects).not.toHaveBeenCalled();
    expect(purgeDeletedUser).not.toHaveBeenCalled();
  });

  it('denies an acquired plaintext client when production requires TLS', async () => {
    process.env.NODE_ENV = 'production';
    await expect(worker.onModuleInit()).rejects.toThrow('Restricted cleanup connection unavailable');
    expect(pool.runner.query).not.toHaveBeenCalled();
    expect(pool.runner.release).toHaveBeenCalledTimes(1);
    expect(pool.destroy).toHaveBeenCalledTimes(1);
    expect(await worker.runOnce()).toBe(false);
  });

  it('retains the initial binding after failed initialization', async () => {
    pool.initialize.mockRejectedValueOnce(new Error('synthetic initialization error'));
    await expect(worker.onModuleInit()).rejects.toThrow('Restricted cleanup connection unavailable');
    process.env.ACCOUNT_CLEANUP_DATABASE_URL = workerUrl.replace('cleanup-fixture', 'new-fixture');
    await expect(worker.onModuleInit()).rejects.toThrow('Restricted cleanup configuration unavailable');
    expect(createConnection).toHaveBeenCalledTimes(1);
  });

  it('does not publish a pool when configuration changes during initialization', async () => {
    pool.initialize.mockImplementationOnce(async () => { delete process.env.ACCOUNT_CLEANUP_DATABASE_URL; });
    await expect(worker.onModuleInit()).rejects.toThrow('Restricted cleanup connection unavailable');
    expect(pool.destroy).toHaveBeenCalledTimes(1);
    await expect(worker.runOnce()).resolves.toBe(false);
  });

  it('shares one cleanup iteration across concurrent callers', async () => {
    await worker.onModuleInit();
    await expect(Promise.all([worker.runOnce(), worker.runOnce()])).resolves.toEqual([true, true]);
    expect(deleteUserObjects).toHaveBeenCalledTimes(1);
    expect(executed(pool.runner, 'claim')).toHaveLength(1);
  });

  it('does not start while disabled', async () => {
    process.env.ACCOUNT_CLEANUP_ENABLED = 'false';
    await worker.onModuleInit();
    await expect(worker.runOnce()).resolves.toBe(false);
    expect(createConnection).not.toHaveBeenCalled();
  });

  it('prevents new operations after shutdown', async () => {
    await worker.onModuleInit();
    await worker.onModuleDestroy();
    await expect(worker.runOnce()).resolves.toBe(false);
    await worker.onModuleInit();
    expect(createConnection).toHaveBeenCalledTimes(1);
    expect(deleteUserObjects).not.toHaveBeenCalled();
  });
});
