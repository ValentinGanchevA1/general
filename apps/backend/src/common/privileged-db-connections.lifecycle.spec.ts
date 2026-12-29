import { DataSource } from 'typeorm';
import { PrivilegedDbConnections } from './privileged-db-connections';

jest.mock('typeorm', () => ({ ...jest.requireActual('typeorm'), DataSource: jest.fn() }));

const role = 'nexus_staging_analytics_privacy';
const runtimeUrl = 'postgresql://runtime:runtime-fixture@127.0.0.1:5432/postgres';
const workerUrl = `postgresql://${role}:worker-fixture@127.0.0.1:5432/postgres`;
const identity = {
  login: role, effective: role, database_name: 'postgres',
  restricted: true, no_memberships: true, no_create: true,
};

function fixture() {
  const runtime = { options: { type: 'postgres', url: runtimeUrl }, isInitialized: true } as unknown as DataSource;
  const pool = {
    isInitialized: true,
    initialize: jest.fn(async () => {}),
    query: jest.fn(async (): Promise<Record<string, unknown>[]> => [identity]),
    destroy: jest.fn(async () => {}),
  };
  jest.mocked(DataSource).mockImplementation(() => pool as unknown as DataSource);
  return { runtime, pool, service: new PrivilegedDbConnections(runtime) };
}

describe('privileged pool lifecycle with a mocked TypeORM driver', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(process, 'env', {
      NODE_ENV: 'test', ANALYTICS_PRIVACY_DATABASE_URL: workerUrl,
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('initializes one shared pool, detects changed credentials and closes on shutdown', async () => {
    const { pool, service } = fixture();
    expect(await Promise.all([service.analytics(), service.analytics()])).toEqual([pool, pool]);
    expect(pool.initialize).toHaveBeenCalledTimes(1);
    expect(pool.query).toHaveBeenCalledTimes(1);
    process.env.ANALYTICS_PRIVACY_DATABASE_URL = workerUrl.replace('worker-fixture', 'new-fixture');
    await expect(service.analytics()).rejects.toThrow('temporarily unavailable');
    await service.onApplicationShutdown();
    expect(pool.destroy).toHaveBeenCalledTimes(1);
    await expect(service.analytics()).rejects.toThrow('temporarily unavailable');
  });

  it.each([
    [], [{ ...identity, effective: 'other' }], [{ ...identity, database_name: 'other' }],
    [{ ...identity, restricted: false }], [{ ...identity, no_memberships: false }],
    [{ ...identity, no_create: false }],
  ].map(rows => ({ rows })))('destroys a pool that fails its identity check %#', async ({ rows }) => {
    const { pool, service } = fixture();
    pool.query.mockResolvedValueOnce(rows);
    await expect(service.analytics()).rejects.toThrow('temporarily unavailable');
    expect(pool.destroy).toHaveBeenCalledTimes(1);
    await expect(service.analytics()).resolves.toBe(pool);
  });

  it('rejects missing credentials, uninitialized runtime and non-fixture database in rehearsal', async () => {
    const { runtime, service } = fixture();
    await expect(service.moderation()).rejects.toThrow('temporarily unavailable');
    Object.defineProperty(runtime, 'isInitialized', { value: false, configurable: true });
    await expect(service.analytics()).rejects.toThrow('temporarily unavailable');
    Object.defineProperty(runtime, 'isInitialized', { value: true });
    process.env.GITHUB_ACTIONS = 'true';
    process.env.NEXUS_GATE_23D_DISPOSABLE = '1';
    await expect(service.analytics()).rejects.toThrow('temporarily unavailable');
    expect(DataSource).not.toHaveBeenCalled();
  });

  it('redacts bootstrap errors even when destroy fails', async () => {
    const { pool, service } = fixture();
    pool.initialize.mockRejectedValueOnce(new Error('private driver details'));
    pool.destroy.mockRejectedValueOnce(new Error('private cleanup details'));
    await expect(service.analytics()).rejects.toThrow('temporarily unavailable');
    expect(pool.destroy).toHaveBeenCalledTimes(1);
  });
});
