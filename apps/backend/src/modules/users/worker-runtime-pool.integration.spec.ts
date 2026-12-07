import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { AccountDeletionWorker } from './account-deletion-worker';
import { AccountCleanupRunner } from './account-cleanup-runner';
import type { S3Service } from '../../common/s3.service';
import type { PresenceService } from '../presence/presence.service';
import * as staging from '../../config/staging-runtime-attestation-workers';
import { resolvePostgresConnection } from '../../config/postgres-ssl';

const enabled = process.env.GITHUB_ACTIONS === 'true' && process.env.NEXUS_DISPOSABLE_WORKER_POOL_REHEARSAL === '1';
const suite = enabled ? describe : describe.skip;
const USER = '00000000-0000-4000-8000-000000000001';
const snapshot = { password_hash: null, auth_version: 1 };

suite('C2.5-D actual TypeORM worker pools on disposable TLS PostgreSQL', () => {
  let admin: DataSource;
  let deletion: AccountDeletionWorker;
  let cleanup: AccountCleanupRunner;
  let originalEnv: NodeJS.ProcessEnv;
  const purge = jest.fn(async (_userId: string): Promise<void> => undefined);
  const presence = jest.fn(async (_userId: string): Promise<void> => undefined);
  const apiFallback = jest.fn();

  beforeAll(async () => {
    const port = Number(process.env.NEXUS_TLS_PG_PORT);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid loopback fixture port');
    const caPath = process.env.NEXUS_TLS_TEST_CA;
    if (!caPath) throw new Error('Missing disposable CA');
    const ca = readFileSync(caPath, 'utf8');
    const url = (role: string, password: string) => 'postgresql://' + role + ':' + password + '@localhost:' + port + '/postgres?sslmode=verify-full';
    admin = new DataSource({ type: 'postgres', ...resolvePostgresConnection(url('tls_fixture_admin', 'tls_fixture_admin_password'), { NODE_ENV: 'production', DATABASE_SSL_CA_PEM: ca }),
      entities: [], synchronize: false, extra: { max: 1, connectionTimeoutMillis: 5000 } });
    await admin.initialize();
    expect(await admin.query("SELECT marker FROM public.worker_probe_fixture WHERE session_user='tls_fixture_admin' AND current_database()='postgres'")).toEqual([{ marker: 'nexus-disposable-worker-probe-v1' }]);
    originalEnv = process.env;
    process.env = { ...originalEnv, DATABASE_URL: url('nexus_staging_api_login', 'tls_fixture_db_password'),
      ACCOUNT_DELETION_DATABASE_URL: url('nexus_staging_deletion_worker', 'tls_fixture_deletion_password'),
      ACCOUNT_CLEANUP_DATABASE_URL: url('nexus_staging_cleanup_worker', 'tls_fixture_cleanup_password'),
      ACCOUNT_DELETION_REQUIRE_WORKER: 'true', ACCOUNT_CLEANUP_ENABLED: 'true', DATABASE_SSL_CA_PEM: ca };
    // Only the pinned managed endpoint configuration is substituted in this
    // test; no production allowlist is loosened. Actual workers, pg, TypeORM,
    // SSL resolver and catalog SQL are not mocked.
    jest.spyOn(staging, 'assertStagingWorkerConfiguration').mockImplementation(() => undefined);
    jest.spyOn(staging, 'requiresStagingWorkerIsolation').mockReturnValue(true);
  }, 20000);

  beforeEach(async () => {
    await admin.query('TRUNCATE public.worker_pool_audit');
    purge.mockClear();
    presence.mockClear();
    apiFallback.mockClear();
    deletion = new AccountDeletionWorker({ createQueryRunner: apiFallback } as unknown as DataSource);
    cleanup = new AccountCleanupRunner({ deleteUserObjects: purge } as unknown as S3Service,
      { purgeDeletedUser: presence } as unknown as PresenceService);
  });

  afterEach(async () => {
    await Promise.all([deletion?.onModuleDestroy(), cleanup?.onModuleDestroy()]);
    expect(apiFallback).not.toHaveBeenCalled();
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (originalEnv) process.env = originalEnv;
    if (admin?.isInitialized) await admin.destroy();
  });

  async function events(): Promise<Array<{ operation: string; pid: number }>> {
    return admin.query('SELECT operation,pid FROM public.worker_pool_audit ORDER BY ordinal');
  }

  async function terminate(pid: number): Promise<void> {
    expect(await admin.query('SELECT pg_terminate_backend($1) AS ok', [pid])).toEqual([{ ok: true }]);
    const until = Date.now() + 4000;
    while (Date.now() < until) {
      const rows = await admin.query('SELECT 1 FROM pg_stat_activity WHERE pid=$1', [pid]);
      if (!rows.length) {
        await new Promise(resolve => setTimeout(resolve, 100));
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('Fixture backend did not terminate');
  }

  it('deletion reuses a physical connection, then rejects table ACL drift before execution', async () => {
    await deletion.delete(USER, snapshot);
    await deletion.delete(USER, snapshot);
    const before = await events();
    expect(before.map(x => x.operation)).toEqual(['delete', 'delete']);
    expect(new Set(before.map(x => x.pid)).size).toBe(1);
    await admin.query('GRANT SELECT ON public.worker_probe_fixture TO nexus_staging_deletion_worker');
    try {
      await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
      expect(await events()).toEqual(before);
    } finally { await admin.query('REVOKE SELECT ON public.worker_probe_fixture FROM nexus_staging_deletion_worker'); }
    await deletion.delete(USER, snapshot);
    expect(await events()).toHaveLength(3);
  });

  it('releases checked-out deletion sessions after repeated ACL denials without exhausting the pool', async () => {
    await deletion.delete(USER, snapshot);
    const before = await events();
    await admin.query('GRANT SELECT ON public.worker_probe_fixture TO nexus_staging_deletion_worker');
    try {
      // More denials than the configured maximum pool size. Each must release
      // its checked-out connection, without invoking the deletion capability.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
      }
      expect(await events()).toEqual(before);
    } finally {
      await admin.query('REVOKE SELECT ON public.worker_probe_fixture FROM nexus_staging_deletion_worker');
    }
    await deletion.delete(USER, snapshot);
    expect((await events()).map(row => row.operation)).toEqual(['delete', 'delete']);
  }, 20000);

  it('deletion checks a replacement backend after idle connection termination', async () => {
    await deletion.delete(USER, snapshot);
    const [first] = await events();
    if (!first) throw new Error('Missing fixture deletion');
    await terminate(first.pid);
    await admin.query('ALTER ROLE nexus_staging_deletion_worker BYPASSRLS');
    try {
      await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
      expect(await events()).toEqual([first]);
    } finally { await admin.query('ALTER ROLE nexus_staging_deletion_worker NOBYPASSRLS'); }
    await deletion.delete(USER, snapshot);
    const rows = await events();
    expect(rows).toHaveLength(2);
    expect(rows[1]?.pid).not.toBe(first.pid);
  }, 15000);

  it('deletion validates both concurrent pool acquisitions', async () => {
    await Promise.all([deletion.delete(USER, snapshot), deletion.delete(USER, snapshot)]);
    const before = await events();
    expect(before.map(x => x.operation)).toEqual(['delete', 'delete']);
    expect(new Set(before.map(x => x.pid)).size).toBe(2);
    await admin.query('GRANT USAGE ON SEQUENCE public.worker_probe_sequence TO nexus_staging_deletion_worker');
    try {
      const results = await Promise.allSettled([deletion.delete(USER, snapshot), deletion.delete(USER, snapshot)]);
      expect(results.map(x => x.status)).toEqual(['rejected', 'rejected']);
      expect(await events()).toEqual(before);
    } finally { await admin.query('REVOKE USAGE ON SEQUENCE public.worker_probe_sequence FROM nexus_staging_deletion_worker'); }
  });

  it('deletion refuses changed or removed worker URL without using cached pool or API fallback', async () => {
    await deletion.delete(USER, snapshot);
    const before = await events();
    const raw = process.env.ACCOUNT_DELETION_DATABASE_URL;
    if (!raw) throw new Error('Missing fixture URL');
    try {
      process.env.ACCOUNT_DELETION_DATABASE_URL = raw.replace('tls_fixture_deletion_password', 'wrong_fixture_password');
      await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
      delete process.env.ACCOUNT_DELETION_DATABASE_URL;
      await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
      expect(await events()).toEqual(before);
    } finally { process.env.ACCOUNT_DELETION_DATABASE_URL = raw; }
  });

  it('deletion refuses isolation-mode drift on a bound pool and resumes only in the original mode', async () => {
    await deletion.delete(USER, snapshot);
    const before = await events();
    jest.mocked(staging.requiresStagingWorkerIsolation).mockReturnValue(false);
    try {
      await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
      expect(await events()).toEqual(before);
    } finally {
      jest.mocked(staging.requiresStagingWorkerIsolation).mockReturnValue(true);
    }
    await deletion.delete(USER, snapshot);
    const after = await events();
    expect(after.map(x => x.operation)).toEqual(['delete', 'delete']);
    expect(after[1]?.pid).toBe(before[0]?.pid);
  });

  it('failed worker initialization retains its binding and never falls back to the API runtime', async () => {
    const raw = process.env.ACCOUNT_DELETION_DATABASE_URL;
    const required = process.env.ACCOUNT_DELETION_REQUIRE_WORKER;
    if (!raw || required !== 'true') throw new Error('Missing fixture worker configuration');
    await admin.query('GRANT SELECT ON public.worker_probe_fixture TO nexus_staging_deletion_worker');
    try {
      await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
      expect(await events()).toEqual([]);
      delete process.env.ACCOUNT_DELETION_DATABASE_URL;
      process.env.ACCOUNT_DELETION_REQUIRE_WORKER = 'false';
      await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
      expect(apiFallback).not.toHaveBeenCalled();
      expect(await events()).toEqual([]);
    } finally {
      process.env.ACCOUNT_DELETION_DATABASE_URL = raw;
      process.env.ACCOUNT_DELETION_REQUIRE_WORKER = required;
      await admin.query('REVOKE SELECT ON public.worker_probe_fixture FROM nexus_staging_deletion_worker');
    }
    await deletion.delete(USER, snapshot);
    expect((await events()).map(x => x.operation)).toEqual(['delete']);
  });

  it('cleanup reuses a physical connection, remains single-flight and blocks post-init ACL drift', async () => {
    await cleanup.onModuleInit();
    expect(await Promise.all([cleanup.runOnce(), cleanup.runOnce()])).toEqual([true, true]);
    const before = await events();
    expect(before.map(x => x.operation)).toEqual(['reap', 'claim', 'finish']);
    expect(new Set(before.map(x => x.pid)).size).toBe(1);
    expect(purge).toHaveBeenCalledTimes(1);
    await admin.query('GRANT SELECT(marker) ON public.worker_probe_fixture TO nexus_staging_cleanup_worker');
    try {
      await expect(cleanup.runOnce()).rejects.toThrow('Invalid cleanup capability ACL');
      expect(await events()).toEqual(before);
      expect(purge).toHaveBeenCalledTimes(1);
    } finally { await admin.query('REVOKE SELECT(marker) ON public.worker_probe_fixture FROM nexus_staging_cleanup_worker'); }
    expect(await cleanup.runOnce()).toBe(true);
  });

  it('cleanup checks the replacement backend before reap and claim', async () => {
    await cleanup.onModuleInit();
    await cleanup.runOnce();
    const before = await events();
    const first = before[0];
    if (!first) throw new Error('Missing fixture cleanup');
    await terminate(first.pid);
    await admin.query('GRANT EXECUTE ON FUNCTION public.worker_probe_unrelated() TO nexus_staging_cleanup_worker');
    try {
      await expect(cleanup.runOnce()).rejects.toThrow('Invalid cleanup capability ACL');
      expect(await events()).toEqual(before);
    } finally { await admin.query('REVOKE EXECUTE ON FUNCTION public.worker_probe_unrelated() FROM nexus_staging_cleanup_worker'); }
    await cleanup.runOnce();
    const rows = await events();
    expect(rows).toHaveLength(6);
    expect(rows[3]?.pid).not.toBe(first.pid);
  }, 15000);

  it('cleanup drift during provider callback blocks presence and finish; no retry in the same iteration', async () => {
    await cleanup.onModuleInit();
    purge.mockImplementationOnce(async () => {
      await admin.query('GRANT SELECT ON public.worker_probe_fixture TO nexus_staging_cleanup_worker');
    });
    try {
      await expect(cleanup.runOnce()).rejects.toThrow('Invalid cleanup capability ACL');
      expect((await events()).map(x => x.operation)).toEqual(['reap', 'claim']);
      expect(purge).toHaveBeenCalledTimes(1);
      expect(presence).not.toHaveBeenCalled();
    } finally { await admin.query('REVOKE SELECT ON public.worker_probe_fixture FROM nexus_staging_cleanup_worker'); }
  });

  it('cleanup disables operations when configuration changes after initialization', async () => {
    await cleanup.onModuleInit();
    const raw = process.env.ACCOUNT_CLEANUP_DATABASE_URL;
    if (!raw) throw new Error('Missing fixture URL');
    try {
      process.env.ACCOUNT_CLEANUP_DATABASE_URL = raw.replace('tls_fixture_cleanup_password', 'wrong_fixture_password');
      await expect(cleanup.runOnce()).rejects.toThrow('Restricted cleanup configuration unavailable');
      process.env.ACCOUNT_CLEANUP_DATABASE_URL = raw;
      process.env.ACCOUNT_CLEANUP_ENABLED = 'false';
      await expect(cleanup.runOnce()).rejects.toThrow('Restricted cleanup configuration unavailable');
      expect(await events()).toEqual([]);
      expect(purge).not.toHaveBeenCalled();
    } finally {
      process.env.ACCOUNT_CLEANUP_DATABASE_URL = raw;
      process.env.ACCOUNT_CLEANUP_ENABLED = 'true';
    }
  });

  it('shutdown closes both actual worker pools and prevents further operations', async () => {
    await deletion.delete(USER, snapshot);
    await cleanup.onModuleInit();
    await cleanup.runOnce();
    await deletion.onModuleDestroy();
    await cleanup.onModuleDestroy();
    const until = Date.now() + 3000;
    let rows = await admin.query("SELECT pid FROM pg_stat_activity WHERE usename IN ('nexus_staging_deletion_worker','nexus_staging_cleanup_worker')");
    while (rows.length && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 25));
      rows = await admin.query("SELECT pid FROM pg_stat_activity WHERE usename IN ('nexus_staging_deletion_worker','nexus_staging_cleanup_worker')");
    }
    expect(rows).toEqual([]);
    await expect(deletion.delete(USER, snapshot)).rejects.toMatchObject({ status: 503 });
    expect(await cleanup.runOnce()).toBe(false);
  });
});
