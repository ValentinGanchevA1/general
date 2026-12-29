import { ServiceUnavailableException } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { AccountDeletionWorker, validateDeletionTarget } from './account-deletion-worker';

const runtimeUrl = 'postgresql://api:api-fixture@127.0.0.1:5432/fixture';
const workerUrl = 'postgresql://nexus_staging_deletion_worker:worker-fixture@127.0.0.1:5432/fixture';
const snapshot = { password_hash: 'synthetic-hash', auth_version: 1 };
const identity = { login: 'nexus_staging_deletion_worker', effective: 'nexus_staging_deletion_worker',
  restricted: true, no_memberships: true, direct_acl: true, routine_acl: true };

function fakePool() {
  const runner = {
    connect: jest.fn().mockResolvedValue(undefined),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    manager: { query: jest.fn().mockResolvedValue([snapshot]) },
    query: jest.fn().mockImplementation(async (sql: string) =>
      sql.includes('session_user::text') ? [identity] : []),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    isTransactionActive: false,
  };
  const createQueryRunner = jest.fn().mockReturnValue(runner);
  const destroy = jest.fn().mockResolvedValue(undefined);
  const db = { createQueryRunner, destroy, isInitialized: true } as unknown as DataSource;
  return { db, runner, createQueryRunner, destroy };
}

describe('AccountDeletionWorker configuration binding (no database)', () => {
  const originalEnv = process.env;
  let runtime: ReturnType<typeof fakePool>;
  let pool: ReturnType<typeof fakePool>;
  let worker: AccountDeletionWorker;

  beforeEach(() => {
    process.env = { ...originalEnv, DATABASE_URL: runtimeUrl, ACCOUNT_DELETION_DATABASE_URL: workerUrl };
    delete process.env.ACCOUNT_DELETION_REQUIRE_WORKER;
    delete process.env.RENDER_SERVICE_ID;
    delete process.env.DATABASE_SSL_CA_PEM;
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    runtime = fakePool();
    pool = fakePool();
    worker = new AccountDeletionWorker(runtime.db);
  });
  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  function mockConnect() {
    return jest.spyOn(worker as unknown as {
      connect(raw: string, expected: string): Promise<DataSource>;
    }, 'connect').mockResolvedValue(pool.db);
  }

  it('reuses the bound pool only for the unchanged configuration', async () => {
    const connect = mockConnect();
    await worker.delete('subject', snapshot);
    await worker.delete('subject', snapshot);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(pool.runner.commitTransaction).toHaveBeenCalledTimes(2);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it.each([
    ['removed worker URL', 'ACCOUNT_DELETION_DATABASE_URL', undefined],
    ['changed worker URL', 'ACCOUNT_DELETION_DATABASE_URL', workerUrl.replace('worker-fixture', 'new-fixture')],
    ['changed API URL', 'DATABASE_URL', runtimeUrl.replace('api-fixture', 'new-api-fixture')],
    ['changed required mode', 'ACCOUNT_DELETION_REQUIRE_WORKER', 'true'],
    ['changed CA', 'DATABASE_SSL_CA_PEM', 'synthetic-change'],
    ['changed TLS override', 'NODE_TLS_REJECT_UNAUTHORIZED', '0'],
  ] as const)('rejects %s without using the old or API pool', async (_label, key, value) => {
    const connect = mockConnect();
    await worker.delete('subject', snapshot);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(pool.createQueryRunner).toHaveBeenCalledTimes(1);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it('verifies identity on every checked-out session before starting its transaction', async () => {
    mockConnect();
    const replacement = fakePool();
    pool.createQueryRunner.mockReturnValueOnce(pool.runner).mockReturnValueOnce(replacement.runner);
    await worker.delete('subject', snapshot);
    await worker.delete('subject', snapshot);
    for (const runner of [pool.runner, replacement.runner]) {
      expect(runner.query).toHaveBeenNthCalledWith(1, expect.stringContaining('session_user::text'));
      expect(runner.query.mock.invocationCallOrder[0]).toBeLessThan(runner.startTransaction.mock.invocationCallOrder[0]!);
      expect(runner.commitTransaction).toHaveBeenCalledTimes(1);
      expect(runner.release).toHaveBeenCalledTimes(1);
    }
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it.each([
    ['wrong login', [{ ...identity, login: 'unexpected' }]],
    ['wrong effective role', [{ ...identity, effective: 'unexpected' }]],
    ['elevated role', [{ ...identity, restricted: false }]],
    ['role membership drift', [{ ...identity, no_memberships: false }]],
    ['effective ACL drift', [{ ...identity, direct_acl: false }]],
    ['routine ACL drift', [{ ...identity, routine_acl: false }]],
    ['missing catalog row', []],
    ['ambiguous catalog rows', [identity, identity]],
  ])('rejects %s before transaction and releases the session', async (_label, rows) => {
    mockConnect();
    pool.runner.query.mockResolvedValueOnce(rows);
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(pool.runner.startTransaction).not.toHaveBeenCalled();
    expect(pool.runner.manager.query).not.toHaveBeenCalled();
    expect(pool.runner.release).toHaveBeenCalledTimes(1);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
    await worker.delete('subject', snapshot);
    expect(pool.runner.commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('redacts catalog failures without starting destructive SQL', async () => {
    mockConnect();
    pool.runner.query.mockRejectedValueOnce(new Error('synthetic sensitive driver detail'));
    await expect(worker.delete('subject', snapshot)).rejects.toMatchObject({
      status: 503, message: 'Account deletion is temporarily unavailable.',
    });
    expect(pool.runner.startTransaction).not.toHaveBeenCalled();
    expect(pool.runner.release).toHaveBeenCalledTimes(1);
  });

  it('rejects configuration drift during the asynchronous identity probe', async () => {
    mockConnect();
    pool.runner.query.mockImplementationOnce(async () => {
      delete process.env.ACCOUNT_DELETION_DATABASE_URL;
      return [identity];
    });
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(pool.runner.startTransaction).not.toHaveBeenCalled();
    expect(pool.runner.release).toHaveBeenCalledTimes(1);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it('denies initially insecure sslmode without connecting or falling back', async () => {
    const connect = mockConnect();
    process.env.NODE_ENV = 'production';
    process.env.ACCOUNT_DELETION_DATABASE_URL = workerUrl + '?sslmode=disable';
    await expect(worker.delete('subject', snapshot)).rejects.toMatchObject({ status: 503 });
    expect(connect).not.toHaveBeenCalled();
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it('denies a plaintext acquired client in production before any destructive transaction', async () => {
    process.env.NODE_ENV = 'production';
    mockConnect();
    await expect(worker.delete('subject', snapshot)).rejects.toMatchObject({ status: 503 });
    expect(pool.runner.startTransaction).not.toHaveBeenCalled();
    expect(pool.runner.release).toHaveBeenCalledTimes(1);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it('retains the binding after failed initialization and rejects fallback', async () => {
    const connect = mockConnect().mockRejectedValueOnce(new Error('synthetic initialization failure'));
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    delete process.env.ACCOUNT_DELETION_DATABASE_URL;
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
    process.env.ACCOUNT_DELETION_DATABASE_URL = workerUrl;
    await worker.delete('subject', snapshot);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('rejects configuration drift while initialization is in flight', async () => {
    mockConnect().mockImplementationOnce(async () => {
      delete process.env.ACCOUNT_DELETION_DATABASE_URL;
      return pool.db;
    });
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(pool.createQueryRunner).not.toHaveBeenCalled();
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it('rejects configuration drift during checkout before starting a transaction', async () => {
    mockConnect();
    pool.runner.connect.mockImplementationOnce(async () => {
      delete process.env.ACCOUNT_DELETION_DATABASE_URL;
    });
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(pool.runner.startTransaction).not.toHaveBeenCalled();
    expect(pool.runner.release).toHaveBeenCalledTimes(1);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it('denies fallback after invalid initial configuration but accepts a corrected valid target', async () => {
    const connect = mockConnect();
    process.env.ACCOUNT_DELETION_DATABASE_URL = 'invalid';
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    delete process.env.ACCOUNT_DELETION_DATABASE_URL;
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(connect).not.toHaveBeenCalled();
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
    process.env.ACCOUNT_DELETION_DATABASE_URL = runtimeUrl;
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    process.env.ACCOUNT_DELETION_DATABASE_URL = workerUrl;
    await worker.delete('subject', snapshot);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(pool.runner.commitTransaction).toHaveBeenCalledTimes(1);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it('preserves unconfigured optional legacy mode outside restricted staging', async () => {
    delete process.env.ACCOUNT_DELETION_DATABASE_URL;
    await worker.delete('subject', snapshot);
    expect(runtime.runner.commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('denies unconfigured worker in required mode', async () => {
    delete process.env.ACCOUNT_DELETION_DATABASE_URL;
    process.env.ACCOUNT_DELETION_REQUIRE_WORKER = 'true';
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(runtime.createQueryRunner).not.toHaveBeenCalled();
  });

  it('closes the pool and refuses new work after shutdown', async () => {
    mockConnect();
    await worker.delete('subject', snapshot);
    await worker.onModuleDestroy();
    await expect(worker.delete('subject', snapshot)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(pool.destroy).toHaveBeenCalledTimes(1);
    expect(pool.createQueryRunner).toHaveBeenCalledTimes(1);
  });
});

describe('validateDeletionTarget', () => {
  it('rejects equivalent decoded passwords', () => {
    expect(() => validateDeletionTarget(runtimeUrl, workerUrl.replace('worker-fixture', '%61pi-fixture')))
      .toThrow(ServiceUnavailableException);
  });

  it('rejects duplicate sslmode options', () => {
    expect(() => validateDeletionTarget(runtimeUrl, workerUrl + '?sslmode=require&sslmode=require'))
      .toThrow(ServiceUnavailableException);
  });
});
