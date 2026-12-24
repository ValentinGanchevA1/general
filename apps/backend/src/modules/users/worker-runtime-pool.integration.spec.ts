import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { AccountDeletionWorker } from './account-deletion-worker';
import { AccountCleanupRunner } from './account-cleanup-runner';
import { assertWorkerSessionTls, resolveWorkerPostgresConnection } from './worker-session-tls';
import { infWorkerMetadataSql, type InfWorkerKind } from '../../config/inf-worker-metadata';
import { capabilityWorkerReadonlyMetadataSql } from '../../config/capability-worker-readonly-metadata';
import { infWorkerEvidence, inspectDisposableCapabilityWorker } from '../../config/inf-worker-probe';
import { createDisposableCapabilityDatabaseProbe } from '../../config/inf-worker-disposable-pg-probe';
import type { S3Service } from '../../common/s3.service';
import type { PresenceService } from '../presence/presence.service';

const DELETION = 'nexus_staging_deletion_worker';
const CLEANUP = 'nexus_staging_cleanup_worker';
const optedIn = process.env.NEXUS_DISPOSABLE_WORKER_POOL_REHEARSAL === '1';

function fixtureUrl(raw: string | undefined, role: string): boolean {
  try {
    const url = new URL(raw ?? '');
    return ['postgresql:', 'postgres:'].includes(url.protocol) &&
      url.hostname === '127.0.0.1' && (url.port || '5432') === '5432' &&
      url.pathname === '/nexa_qa_bootstrap' && url.username === role &&
      Boolean(url.password) && !url.search && !url.hash;
  } catch { return false; }
}

const safe = process.env.GITHUB_ACTIONS === 'true' && optedIn && process.env.NEXUS_MIG_A05_STAGING_CANDIDATE === '1' &&
  fixtureUrl(process.env.NEXUS_WORKER_POOL_ADMIN_URL, 'nexa_qa') &&
  fixtureUrl(process.env.DATABASE_URL, 'nexus_staging_runtime') &&
  fixtureUrl(process.env.ACCOUNT_DELETION_DATABASE_URL, DELETION) &&
  fixtureUrl(process.env.ACCOUNT_CLEANUP_DATABASE_URL, CLEANUP) &&
  process.env.ACCOUNT_DELETION_REQUIRE_WORKER === 'true' &&
  process.env.ACCOUNT_CLEANUP_ENABLED === 'true' &&
  process.env.NODE_ENV === 'test' && !process.env.DATABASE_SSL_CA_PEM &&
  !process.env.NODE_TLS_REJECT_UNAUTHORIZED &&
  Boolean(process.env.NEXUS_QA_TLS_CA_PEM) && Boolean(process.env.NEXUS_QA_TLS_OTHER_CA_PEM);
if (optedIn && !safe) throw new Error('REM-02 worker pool test refuses non-disposable configuration');
const suite = safe ? describe : describe.skip;

type Subject = { id: string; password_hash: string | null; auth_version: number };
type Backend = { pid: number };
const membershipRole = 'nexus_rem02_pool_fixture_member';

suite('REM-02B.2-D actual TypeORM pools on migrated disposable capability candidate', () => {
  let admin: DataSource;
  let deletion: AccountDeletionWorker;
  let cleanup: AccountCleanupRunner;
  let membershipCreated = false;
  const knownJobs = new Set<string>();
  const apiFallback = jest.fn();
  const purge = jest.fn(async (_id: string): Promise<void> => undefined);
  const presence = jest.fn(async (_id: string): Promise<void> => undefined);

  beforeAll(async () => {
    admin = new DataSource({ type: 'postgres', url: process.env.NEXUS_WORKER_POOL_ADMIN_URL,
      entities: [], synchronize: false, extra: { max: 2, connectionTimeoutMillis: 5000 } });
    await admin.initialize();
    expect(await admin.query("SELECT current_database() AS db, session_user::text AS login, current_user::text AS role"))
      .toEqual([{ db: 'nexa_qa_bootstrap', login: 'nexa_qa', role: 'nexa_qa' }]);
    // The existing rehearsal must have applied the real migration ledger and
    // created exactly its four queued Gate 2.3D jobs before this child starts.
    expect(await admin.query("SELECT count(*)::int AS n FROM public.schema_migrations")).toEqual([{ n: 75 }]);
    expect(await admin.query("SELECT filename FROM public.schema_migrations ORDER BY filename DESC LIMIT 1"))
      .toEqual([{filename:'0081_account_deletion_capability.sql'}]);
    expect(await admin.query("SELECT count(*)::int AS n FROM public.account_cleanup_outbox WHERE status='queued'"))
      .toEqual([{ n: 4 }]);
    for(const row of await admin.query<Array<{user_id:string}>>("SELECT user_id FROM public.account_cleanup_outbox WHERE status='queued'")) knownJobs.add(row.user_id);
    expect(await admin.query('SELECT to_regrole($1)::text AS role', [membershipRole])).toEqual([{ role: null }]);
    await admin.query('CREATE ROLE nexus_rem02_pool_fixture_member NOLOGIN NOINHERIT');
    membershipCreated = true;
  }, 20000);

  beforeEach(() => {
    apiFallback.mockClear();
    purge.mockReset().mockResolvedValue(undefined);
    presence.mockReset().mockResolvedValue(undefined);
    deletion = new AccountDeletionWorker({ createQueryRunner: apiFallback } as unknown as DataSource);
    cleanup = new AccountCleanupRunner({ deleteUserObjects: purge } as unknown as S3Service,
      { purgeDeletedUser: presence } as unknown as PresenceService);
  });

  afterEach(async () => {
    await Promise.all([deletion?.onModuleDestroy(), cleanup?.onModuleDestroy()]);
    expect(apiFallback).not.toHaveBeenCalled();
    if (membershipCreated) await waitFor(async () =>
      !(await backends(DELETION)).length && !(await backends(CLEANUP)).length);
  });

  afterAll(async () => {
    if (admin?.isInitialized) {
      try { if (membershipCreated) await admin.query('DROP ROLE nexus_rem02_pool_fixture_member'); }
      finally { await admin.destroy(); }
    }
  });

  async function seed(): Promise<Subject> {
    const rows = await admin.query<Subject[]>(
      "INSERT INTO public.users(email,password_hash,display_name,visibility,date_of_birth) VALUES($1,'disposable-fixture','QA worker pool','private','1990-01-01') RETURNING id,password_hash,auth_version",
      ['qa-pool-' + randomUUID() + '@example.invalid']);
    const subject = rows[0];
    if (!subject) throw new Error('Missing fixture subject');
    knownJobs.add(subject.id);
    return subject;
  }

  async function assertDeleted(subject: Subject): Promise<void> {
    expect(await admin.query('SELECT id FROM public.users WHERE id=$1', [subject.id])).toEqual([]);
    expect(await admin.query('SELECT status FROM public.account_cleanup_outbox WHERE user_id=$1', [subject.id]))
      .toEqual([{ status: 'queued' }]);
  }

  async function assertUntouched(subject: Subject): Promise<void> {
    expect(await admin.query('SELECT id FROM public.users WHERE id=$1', [subject.id])).toEqual([{ id: subject.id }]);
    expect(await admin.query('SELECT user_id FROM public.account_cleanup_outbox WHERE user_id=$1', [subject.id])).toEqual([]);
  }

  function backends(role: string): Promise<Backend[]> {
    return admin.query('SELECT pid FROM pg_stat_activity WHERE usename=$1 AND datname=current_database() ORDER BY pid', [role]);
  }

  async function waitFor(test: () => Promise<boolean>): Promise<void> {
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      if (await test()) return;
      await sleep(25);
    }
    throw new Error('Disposable worker observation timed out');
  }

  async function onlyBackend(role: string): Promise<number> {
    const rows = await backends(role);
    expect(rows).toHaveLength(1);
    const first = rows[0];
    if (!first) throw new Error('Missing worker backend');
    return first.pid;
  }

  async function terminate(pid: number): Promise<void> {
    expect(await admin.query('SELECT pg_terminate_backend($1) AS ok', [pid])).toEqual([{ ok: true }]);
    await waitFor(async () => !(await admin.query<Backend[]>('SELECT pid FROM pg_stat_activity WHERE pid=$1', [pid])).length);
    // Allow the idle pg pool client to consume the termination event.
    await sleep(100);
  }

  async function startCleanup(): Promise<void> {
    await cleanup.onModuleInit();
    // Disable only the background schedule; all explicit iterations use the
    // actual processor, DataSource, QueryRunner and migrated SQL functions.
    const { timer } = cleanup as unknown as { timer?: ReturnType<typeof setInterval> };
    if (!timer) throw new Error('Expected cleanup schedule');
    clearInterval(timer);
  }

  async function dueJob(): Promise<string> {
    const id = randomUUID();
    // Other verified deletion cases leave durable queued rows. Isolate an explicit
    // cleanup iteration without deleting them or claiming unrelated jobs.
    const prior=await admin.query<Array<{user_id:string}>>("SELECT user_id FROM public.account_cleanup_outbox WHERE status='queued' AND next_attempt_at<=clock_timestamp()");
    for(const row of prior)expect(knownJobs.has(row.user_id)).toBe(true);
    if(prior.length)await admin.query("UPDATE public.account_cleanup_outbox SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE user_id=ANY($1::uuid[]) AND status='queued'",[prior.map(row=>row.user_id)]);
    knownJobs.add(id);
    await admin.query("INSERT INTO public.account_cleanup_outbox(user_id,next_attempt_at) VALUES($1,clock_timestamp()-interval '1 second')", [id]);
    expect(await admin.query("SELECT user_id FROM public.account_cleanup_outbox WHERE status='queued' AND next_attempt_at<=clock_timestamp()"))
      .toEqual([{ user_id: id }]);
    return id;
  }

  function status(id: string): Promise<Array<{ status: string; attempts: number }>> {
    return admin.query('SELECT status,attempts FROM public.account_cleanup_outbox WHERE user_id=$1', [id]);
  }

  it('deletion reuses a physical connection and rejects role drift before any destructive transaction', async () => {
    const first = await seed();
    await deletion.delete(first.id, first);
    await assertDeleted(first);
    const pid = await onlyBackend(DELETION);
    const second = await seed();
    await deletion.delete(second.id, second);
    await assertDeleted(second);
    expect(await onlyBackend(DELETION)).toBe(pid);
    const blocked = await seed();
    await admin.query('ALTER ROLE nexus_staging_deletion_worker BYPASSRLS');
    try {
      await expect(deletion.delete(blocked.id, blocked)).rejects.toMatchObject({ status: 503 });
      await assertUntouched(blocked);
    } finally { await admin.query('ALTER ROLE nexus_staging_deletion_worker NOBYPASSRLS'); }
    await deletion.delete(blocked.id, blocked);
    await assertDeleted(blocked);
  }, 20000);

  it('deletion checks the replacement backend after idle termination and denies incoming membership drift', async () => {
    const first = await seed();
    await deletion.delete(first.id, first);
    const pid = await onlyBackend(DELETION);
    await terminate(pid);
    const blocked = await seed();
    await admin.query('GRANT nexus_staging_deletion_worker TO nexus_rem02_pool_fixture_member');
    try {
      await expect(deletion.delete(blocked.id, blocked)).rejects.toMatchObject({ status: 503 });
      await assertUntouched(blocked);
    } finally { await admin.query('REVOKE nexus_staging_deletion_worker FROM nexus_rem02_pool_fixture_member'); }
    await deletion.delete(blocked.id, blocked);
    await assertDeleted(blocked);
    expect(await onlyBackend(DELETION)).not.toBe(pid);
  }, 20000);

  it('deletion acquires two distinct physical sessions under concurrent row-lock contention', async () => {
    const first = await seed();
    const second = await seed();
    const lock = admin.createQueryRunner();
    await lock.connect();
    let pending: Promise<PromiseSettledResult<void>[]> | undefined;
    try {
      await lock.startTransaction();
      await lock.query('SELECT id FROM public.users WHERE id IN ($1,$2) ORDER BY id FOR UPDATE', [first.id, second.id]);
      pending = Promise.allSettled([deletion.delete(first.id, first), deletion.delete(second.id, second)]);
      await waitFor(async () => {
        const rows = await admin.query<Backend[]>(
          "SELECT pid FROM pg_stat_activity WHERE usename=$1 AND datname=current_database() AND wait_event_type='Lock'", [DELETION]);
        return new Set(rows.map(row => row.pid)).size === 2;
      });
      expect(await backends(DELETION)).toHaveLength(2);
      await lock.commitTransaction();
    } finally {
      if (lock.isTransactionActive) await lock.rollbackTransaction();
      await lock.release();
      if (pending) expect((await pending).map(result => result.status)).toEqual(['fulfilled', 'fulfilled']);
    }
    await assertDeleted(first);
    await assertDeleted(second);
  }, 25000);

  it('deletion rejects configuration drift on the bound pool without falling back', async () => {
    const first = await seed();
    await deletion.delete(first.id, first);
    const blocked = await seed();
    const raw = process.env.ACCOUNT_DELETION_DATABASE_URL;
    if (!raw) throw new Error('Missing fixture worker URL');
    try {
      delete process.env.ACCOUNT_DELETION_DATABASE_URL;
      await expect(deletion.delete(blocked.id, blocked)).rejects.toMatchObject({ status: 503 });
      await assertUntouched(blocked);
    } finally { process.env.ACCOUNT_DELETION_DATABASE_URL = raw; }
    await deletion.delete(blocked.id, blocked);
    await assertDeleted(blocked);
  }, 20000);

  it('cleanup reuses one physical connection, shares concurrent calls and rejects role drift', async () => {
    await startCleanup();
    const pid = await onlyBackend(CLEANUP);
    const id = await dueJob();
    expect(await Promise.all([cleanup.runOnce(), cleanup.runOnce()])).toEqual([true, true]);
    expect(purge).toHaveBeenCalledTimes(1);
    expect(purge).toHaveBeenCalledWith(id);
    expect(presence).toHaveBeenCalledWith(id);
    expect(await status(id)).toEqual([{ status: 'completed', attempts: 1 }]);
    expect(await onlyBackend(CLEANUP)).toBe(pid);
    const blocked = await dueJob();
    await admin.query('ALTER ROLE nexus_staging_cleanup_worker NOLOGIN');
    try {
      await expect(cleanup.runOnce()).rejects.toThrow('Invalid cleanup role');
      expect(await status(blocked)).toEqual([{ status: 'queued', attempts: 0 }]);
      expect(purge).toHaveBeenCalledTimes(1);
    } finally { await admin.query('ALTER ROLE nexus_staging_cleanup_worker LOGIN'); }
    expect(await cleanup.runOnce()).toBe(true);
    expect(await status(blocked)).toEqual([{ status: 'completed', attempts: 1 }]);
  }, 20000);

  it('cleanup rejects incoming membership on the replacement connection before claiming a job', async () => {
    await startCleanup();
    const pid = await onlyBackend(CLEANUP);
    await terminate(pid);
    const id = await dueJob();
    await admin.query('GRANT nexus_staging_cleanup_worker TO nexus_rem02_pool_fixture_member');
    try {
      await expect(cleanup.runOnce()).rejects.toThrow('Invalid cleanup role');
      expect(await status(id)).toEqual([{ status: 'queued', attempts: 0 }]);
      expect(purge).not.toHaveBeenCalled();
    } finally { await admin.query('REVOKE nexus_staging_cleanup_worker FROM nexus_rem02_pool_fixture_member'); }
    expect(await cleanup.runOnce()).toBe(true);
    expect(await status(id)).toEqual([{ status: 'completed', attempts: 1 }]);
    expect(await onlyBackend(CLEANUP)).not.toBe(pid);
  }, 20000);

  it('cleanup drift during provider callback blocks presence and finish, leaving a recoverable lease', async () => {
    await startCleanup();
    const id = await dueJob();
    purge.mockImplementationOnce(async () => {
      await admin.query('ALTER ROLE nexus_staging_cleanup_worker BYPASSRLS');
    });
    try {
      await expect(cleanup.runOnce()).rejects.toThrow('Invalid cleanup role');
      expect(purge).toHaveBeenCalledWith(id);
      expect(presence).not.toHaveBeenCalled();
      expect(await status(id)).toEqual([{ status: 'leased', attempts: 1 }]);
    } finally { await admin.query('ALTER ROLE nexus_staging_cleanup_worker NOBYPASSRLS'); }
    await admin.query("UPDATE public.account_cleanup_outbox SET lease_until=clock_timestamp()-interval '1 second' WHERE user_id=$1", [id]);
    expect(await cleanup.runOnce()).toBe(true);
    expect(await status(id)).toEqual([{ status: 'completed', attempts: 2 }]);
    expect(presence).toHaveBeenCalledTimes(1);
  }, 20000);

  it('deletion denies excess worker grants and missing capability/owner grants on the already bound session', async () => {
    const first = await seed();
    await deletion.delete(first.id, first);
    const pid = await onlyBackend(DELETION);
    const subject = await seed();
    const changes = [
      ['GRANT SELECT ON public.events TO nexus_staging_deletion_worker',
        'REVOKE SELECT ON public.events FROM nexus_staging_deletion_worker'],
      ['GRANT SELECT(email) ON public.users TO nexus_staging_deletion_worker',
        'REVOKE SELECT(email) ON public.users FROM nexus_staging_deletion_worker'],
      ['REVOKE EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM nexus_staging_deletion_worker',
        'GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker'],
      ['REVOKE SELECT(password_hash) ON public.users FROM nexus_account_deletion_owner',
        'GRANT SELECT(password_hash) ON public.users TO nexus_account_deletion_owner'],
      ['GRANT EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) TO nexus_staging_deletion_worker WITH GRANT OPTION',
        'REVOKE GRANT OPTION FOR EXECUTE ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM nexus_staging_deletion_worker'],
      ['GRANT USAGE ON SEQUENCE public.analytics_events_id_seq TO nexus_staging_deletion_worker',
        'REVOKE USAGE ON SEQUENCE public.analytics_events_id_seq FROM nexus_staging_deletion_worker'],
    ] as const;
    for (const [apply, restore] of changes) {
      await admin.query(apply);
      try {
        await expect(deletion.delete(subject.id, subject)).rejects.toMatchObject({ status: 503 });
        await assertUntouched(subject);
        expect(await onlyBackend(DELETION)).toBe(pid);
      } finally { await admin.query(restore); }
    }
    await deletion.delete(subject.id, subject);
    await assertDeleted(subject);
  }, 20000);

  it('cleanup rejects direct column/table and sequence ACL drift before claiming or calling providers', async () => {
    await startCleanup();
    const id = await dueJob();
    const pid = await onlyBackend(CLEANUP);
    const changes = [
      ['GRANT SELECT ON public.events TO nexus_staging_cleanup_worker',
        'REVOKE SELECT ON public.events FROM nexus_staging_cleanup_worker'],
      ['GRANT SELECT(user_id) ON public.account_cleanup_outbox TO nexus_staging_cleanup_worker',
        'REVOKE SELECT(user_id) ON public.account_cleanup_outbox FROM nexus_staging_cleanup_worker'],
      ['GRANT USAGE ON SEQUENCE public.analytics_events_id_seq TO nexus_staging_cleanup_worker',
        'REVOKE USAGE ON SEQUENCE public.analytics_events_id_seq FROM nexus_staging_cleanup_worker'],
    ] as const;
    for (const [apply, restore] of changes) {
      await admin.query(apply);
      try {
        await expect(cleanup.runOnce()).rejects.toThrow('Invalid cleanup role');
        expect(await status(id)).toEqual([{ status: 'queued', attempts: 0 }]);
        expect(purge).not.toHaveBeenCalled();
        expect(presence).not.toHaveBeenCalled();
        expect(await onlyBackend(CLEANUP)).toBe(pid);
      } finally { await admin.query(restore); }
    }
    expect(await cleanup.runOnce()).toBe(true);
    expect(await status(id)).toEqual([{ status: 'completed', attempts: 1 }]);
  }, 20000);

  it('deletion denies unexpected public routine execution on the bound session', async () => {
    const first = await seed();
    await deletion.delete(first.id, first);
    const pid = await onlyBackend(DELETION);
    const subject = await seed();
    await admin.query('GRANT EXECUTE ON FUNCTION public.reap_account_cleanup() TO nexus_staging_deletion_worker');
    try {
      await expect(deletion.delete(subject.id, subject)).rejects.toMatchObject({ status: 503 });
      await assertUntouched(subject);
      expect(await onlyBackend(DELETION)).toBe(pid);
    } finally {
      await admin.query('REVOKE EXECUTE ON FUNCTION public.reap_account_cleanup() FROM nexus_staging_deletion_worker');
    }
    await deletion.delete(subject.id, subject);
    await assertDeleted(subject);
  }, 20000);

  it('cleanup refuses routine ACL, search path, security mode and owner drift before claiming', async () => {
    await startCleanup();
    const id = await dueJob();
    const pid = await onlyBackend(CLEANUP);
    const changes = [
      ['REVOKE EXECUTE ON FUNCTION public.claim_account_cleanup() FROM nexus_staging_cleanup_worker',
        'GRANT EXECUTE ON FUNCTION public.claim_account_cleanup() TO nexus_staging_cleanup_worker'],
      ['GRANT EXECUTE ON FUNCTION public.claim_account_cleanup() TO nexus_staging_cleanup_worker WITH GRANT OPTION',
        'REVOKE GRANT OPTION FOR EXECUTE ON FUNCTION public.claim_account_cleanup() FROM nexus_staging_cleanup_worker'],
      ['GRANT EXECUTE ON FUNCTION public.claim_account_cleanup() TO PUBLIC',
        'REVOKE EXECUTE ON FUNCTION public.claim_account_cleanup() FROM PUBLIC'],
      ['ALTER FUNCTION public.claim_account_cleanup() SECURITY INVOKER',
        'ALTER FUNCTION public.claim_account_cleanup() SECURITY DEFINER'],
      ['ALTER FUNCTION public.claim_account_cleanup() SET search_path=public,pg_catalog',
        'ALTER FUNCTION public.claim_account_cleanup() SET search_path=pg_catalog,pg_temp'],
      ['ALTER ROLE nexus_account_cleanup_owner LOGIN', 'ALTER ROLE nexus_account_cleanup_owner NOLOGIN'],
      ['GRANT SELECT(email) ON public.users TO nexus_account_cleanup_owner',
        'REVOKE SELECT(email) ON public.users FROM nexus_account_cleanup_owner'],
      ['REVOKE UPDATE(status) ON public.account_cleanup_outbox FROM nexus_account_cleanup_owner',
        'GRANT UPDATE(status) ON public.account_cleanup_outbox TO nexus_account_cleanup_owner'],
      ['GRANT nexus_account_cleanup_owner TO nexus_rem02_pool_fixture_member',
        'REVOKE nexus_account_cleanup_owner FROM nexus_rem02_pool_fixture_member'],
      ['ALTER FUNCTION public.claim_account_cleanup() OWNER TO nexus_staging_migrator',
        'ALTER FUNCTION public.claim_account_cleanup() OWNER TO nexus_account_cleanup_owner'],
    ] as const;
    for (const [apply, restore] of changes) {
      await admin.query(apply);
      try {
        await expect(cleanup.runOnce()).rejects.toThrow('Invalid cleanup role');
        expect(await status(id)).toEqual([{ status: 'queued', attempts: 0 }]);
        expect(purge).not.toHaveBeenCalled();
        expect(presence).not.toHaveBeenCalled();
        expect(await onlyBackend(CLEANUP)).toBe(pid);
      } finally { await admin.query(restore); }
    }
    expect(await cleanup.runOnce()).toBe(true);
    expect(await status(id)).toEqual([{ status: 'completed', attempts: 1 }]);
  }, 20000);

  function trustedCa(): string {
    const ca = process.env.NEXUS_QA_TLS_CA_PEM;
    if (!ca) throw new Error('Missing disposable CA');
    return ca;
  }

  async function expectBackendTls(role: string): Promise<number> {
    const pid = await onlyBackend(role);
    expect(await admin.query('SELECT ssl FROM pg_stat_ssl WHERE pid=$1', [pid])).toEqual([{ ssl: true }]);
    return pid;
  }

  it('uses verified TLS on both actual pools across reuse and idle reconnect', async () => {
    process.env.DATABASE_SSL_CA_PEM = trustedCa();
    try {
      const first = await seed();
      await deletion.delete(first.id, first);
      await assertDeleted(first);
      const deletionPid = await expectBackendTls(DELETION);
      await startCleanup();
      const cleanupPid = await expectBackendTls(CLEANUP);
      const id = await dueJob();
      expect(await cleanup.runOnce()).toBe(true);
      expect(await status(id)).toEqual([{ status: 'completed', attempts: 1 }]);
      const second = await seed();
      await deletion.delete(second.id, second);
      await assertDeleted(second);
      expect(await expectBackendTls(DELETION)).toBe(deletionPid);
      expect(await expectBackendTls(CLEANUP)).toBe(cleanupPid);
      await terminate(deletionPid);
      await terminate(cleanupPid);
      const third = await seed();
      await deletion.delete(third.id, third);
      await assertDeleted(third);
      const replacement = await dueJob();
      expect(await cleanup.runOnce()).toBe(true);
      expect(await status(replacement)).toEqual([{ status: 'completed', attempts: 1 }]);
      expect(await expectBackendTls(DELETION)).not.toBe(deletionPid);
      expect(await expectBackendTls(CLEANUP)).not.toBe(cleanupPid);
    } finally { delete process.env.DATABASE_SSL_CA_PEM; }
  }, 30000);

  it.each(['untrusted CA', 'hostname mismatch'] as const)('rejects %s on both actual worker connections without writes or fallback', async mode => {
    const keys = ['DATABASE_URL', 'ACCOUNT_DELETION_DATABASE_URL', 'ACCOUNT_CLEANUP_DATABASE_URL'] as const;
    const saved = keys.map(key => process.env[key]);
    const subject = await seed();
    const id = await dueJob();
    try {
      process.env.DATABASE_SSL_CA_PEM = mode === 'untrusted CA' ? process.env.NEXUS_QA_TLS_OTHER_CA_PEM : trustedCa();
      if (mode === 'hostname mismatch') {
        keys.forEach((key, index) => {
          const raw = saved[index];
          if (!raw) throw new Error('Missing fixture URL');
          process.env[key] = raw.replace('127.0.0.1', 'localhost');
        });
      }
      // Prove the driver failure is TLS-specific, not an unavailable endpoint
      // or a broken password. The actual workers must redact that detail.
      const raw = process.env.ACCOUNT_DELETION_DATABASE_URL;
      if (!raw) throw new Error('Missing deletion fixture URL');
      const probe = new DataSource({ type: 'postgres',
        ...resolveWorkerPostgresConnection({ raw, strict: false, nodeEnv: 'test',
          ca: process.env.DATABASE_SSL_CA_PEM, tlsOverride: undefined }),
        entities: [], synchronize: false, extra: { connectionTimeoutMillis: 5000 } });
      try {
        await expect(probe.initialize()).rejects.toMatchObject({
          code: mode === 'hostname mismatch' ? 'ERR_TLS_CERT_ALTNAME_INVALID' :
            expect.stringMatching(/^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT)$/),
        });
      } finally { if (probe.isInitialized) await probe.destroy(); }
      await expect(deletion.delete(subject.id, subject)).rejects.toMatchObject({ status: 503,
        message: 'Account deletion is temporarily unavailable.' });
      await expect(cleanup.onModuleInit()).rejects.toThrow('Restricted cleanup connection unavailable');
      expect(await cleanup.runOnce()).toBe(false);
      await assertUntouched(subject);
      expect(await status(id)).toEqual([{ status: 'queued', attempts: 0 }]);
      expect(purge).not.toHaveBeenCalled();
      expect(presence).not.toHaveBeenCalled();
      expect(await backends(DELETION)).toEqual([]);
      expect(await backends(CLEANUP)).toEqual([]);
    } finally {
      keys.forEach((key, index) => {
        const value = saved[index];
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      });
      delete process.env.DATABASE_SSL_CA_PEM;
      await admin.query("UPDATE public.account_cleanup_outbox SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE user_id=$1", [id]);
    }
  }, 30000);

  it('rejects a real plaintext pg client when the policy requires TLS', async () => {
    const raw = process.env.ACCOUNT_DELETION_DATABASE_URL;
    if (!raw) throw new Error('Missing fixture URL');
    const plain = new DataSource({ type: 'postgres', url: raw, entities: [], synchronize: false,
      extra: { connectionTimeoutMillis: 5000 } });
    try {
      await plain.initialize();
      const runner = plain.createQueryRunner();
      try {
        await runner.connect();
        expect(await runner.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).toEqual([{ ssl: false }]);
        await expect(assertWorkerSessionTls(runner, { raw, strict: true, nodeEnv: 'test',
          ca: trustedCa(), tlsOverride: undefined })).rejects.toThrow('Restricted worker TLS unavailable');
      } finally { await runner.release(); }
    } finally { if (plain.isInitialized) await plain.destroy(); }
  }, 20000);

  async function withMetadataConnection(kind: InfWorkerKind,
    operation: (runner: import('typeorm').QueryRunner) => Promise<void>): Promise<void> {
    const raw = kind === 'deletion' ? process.env.ACCOUNT_DELETION_DATABASE_URL : process.env.ACCOUNT_CLEANUP_DATABASE_URL;
    if (!raw) throw new Error('Missing fixture URL');
    const configuration = { raw, strict: true, nodeEnv: 'test', ca: trustedCa(), tlsOverride: undefined };
    const db = new DataSource({ type: 'postgres', ...resolveWorkerPostgresConnection(configuration),
      entities: [], synchronize: false, extra: { max: 1, connectionTimeoutMillis: 5000 } });
    try {
      await db.initialize();
      const runner = db.createQueryRunner();
      try {
        await runner.connect();
        await assertWorkerSessionTls(runner, configuration);
        await operation(runner);
      } finally { await runner.release(); }
    } finally { if (db.isInitialized) await db.destroy(); }
  }

  async function readOnlyMetadata(runner: import('typeorm').QueryRunner, kind: InfWorkerKind): Promise<void> {
    await runner.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      expect(await runner.query(capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci'))).toEqual([{ ok: true }]);
      expect(await runner.query(capabilityWorkerReadonlyMetadataSql(kind, 'managed-staging'))).toEqual([{ ok: false }]);
      expect(await runner.query(capabilityWorkerReadonlyMetadataSql(kind === 'deletion' ? 'cleanup' : 'deletion', 'disposable-ci')))
        .toEqual([{ ok: false }]);
    } finally { await runner.query('ROLLBACK'); }
  }

  it.each(['deletion', 'cleanup'] as const)('attests the capability %s metadata only on the correct read-only TLS session', async kind => {
    const subject = await seed();
    await withMetadataConnection(kind, async runner => {
      // Autocommit and a read-only transaction with weaker isolation both fail.
      expect(await runner.query(capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci'))).toEqual([{ ok: false }]);
      await runner.query('BEGIN TRANSACTION ISOLATION LEVEL READ COMMITTED READ ONLY');
      try {
        expect(await runner.query(capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci'))).toEqual([{ ok: false }]);
      } finally { await runner.query('ROLLBACK'); }
      await readOnlyMetadata(runner, kind);
      expect(await runner.query("SELECT current_setting('transaction_read_only') AS read_only")).toEqual([{ read_only: 'off' }]);
    });
    await assertUntouched(subject);
    expect(purge).not.toHaveBeenCalled();
    expect(presence).not.toHaveBeenCalled();
  }, 20000);

  it.each([
    ['deletion', 'GRANT SELECT(email) ON public.users TO nexus_staging_deletion_worker',
      'REVOKE SELECT(email) ON public.users FROM nexus_staging_deletion_worker'],
    ['cleanup', 'ALTER ROLE nexus_account_cleanup_owner LOGIN', 'ALTER ROLE nexus_account_cleanup_owner NOLOGIN'],
  ] as const)('rejects fresh %s metadata drift on the same TLS connection', async (kind, apply, restore) => {
    const subject = await seed();
    await withMetadataConnection(kind, async runner => {
      await readOnlyMetadata(runner, kind);
      await admin.query(apply);
      try {
        await runner.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        try {
          expect(await runner.query(capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci'))).toEqual([{ ok: false }]);
        } finally { await runner.query('ROLLBACK'); }
      } finally { await admin.query(restore); }
      await readOnlyMetadata(runner, kind);
    });
    await assertUntouched(subject);
    expect(purge).not.toHaveBeenCalled();
    expect(presence).not.toHaveBeenCalled();
  }, 20000);

  it.each([
    ['deletion', 'nexus_staging_deletion_worker'],
    ['deletion', 'nexus_account_deletion_owner'],
    ['cleanup', 'nexus_staging_cleanup_worker'],
    ['cleanup', 'nexus_account_cleanup_owner'],
  ] as const)('rejects scoped non-public ACL drift for %s / %s on actual TLS', async (kind, grantee) => {
    const subject = await seed();
    const login = kind === 'deletion' ? DELETION : CLEANUP;
    const schema = 'nexus_rem02_acl_fixture';
    const relation = schema + '.restricted_data';
    const sequence = schema + '.restricted_sequence';
    const routine = schema + '.restricted_function()';
    const extensionRelation = 'extensions.nexus_rem02_acl_fixture_data';
    const extensionRoutine = 'extensions.nexus_rem02_acl_fixture_function()';
    let schemaCreated = false;
    let extensionRelationCreated = false;
    let extensionRoutineCreated = false;
    try {
      await admin.query('CREATE SCHEMA ' + schema);
      schemaCreated = true;
      await admin.query('CREATE TABLE ' + relation + '(id integer, secret text)');
      await admin.query('CREATE SEQUENCE ' + sequence);
      await admin.query("CREATE FUNCTION " + routine + " RETURNS integer LANGUAGE sql AS 'SELECT 1'");
      await admin.query('REVOKE ALL ON FUNCTION ' + routine + ' FROM PUBLIC');
      await admin.query('CREATE TABLE ' + extensionRelation + '(id integer)');
      extensionRelationCreated = true;
      await admin.query("CREATE FUNCTION " + extensionRoutine + " RETURNS integer LANGUAGE sql AS 'SELECT 1'");
      extensionRoutineCreated = true;
      await admin.query('REVOKE ALL ON FUNCTION ' + extensionRoutine + ' FROM PUBLIC');
      await admin.query('GRANT USAGE ON SCHEMA ' + schema + ' TO ' + grantee);
      await withMetadataConnection(kind, async runner => {
        await readOnlyMetadata(runner, kind);
        const pid = await onlyBackend(login);
        const changes = [
          ['GRANT CREATE ON SCHEMA ' + schema + ' TO ' + grantee, 'REVOKE CREATE ON SCHEMA ' + schema + ' FROM ' + grantee],
          ['GRANT SELECT(secret) ON ' + relation + ' TO ' + grantee, 'REVOKE SELECT(secret) ON ' + relation + ' FROM ' + grantee],
          ['GRANT USAGE ON SEQUENCE ' + sequence + ' TO ' + grantee, 'REVOKE USAGE ON SEQUENCE ' + sequence + ' FROM ' + grantee],
          ['GRANT EXECUTE ON FUNCTION ' + routine + ' TO ' + grantee, 'REVOKE EXECUTE ON FUNCTION ' + routine + ' FROM ' + grantee],
          ['GRANT SELECT ON ' + extensionRelation + ' TO ' + grantee, 'REVOKE SELECT ON ' + extensionRelation + ' FROM ' + grantee],
          ['GRANT EXECUTE ON FUNCTION ' + extensionRoutine + ' TO ' + grantee, 'REVOKE EXECUTE ON FUNCTION ' + extensionRoutine + ' FROM ' + grantee],
          ['GRANT EXECUTE ON FUNCTION ' + routine + ' TO PUBLIC', 'REVOKE EXECUTE ON FUNCTION ' + routine + ' FROM PUBLIC'],
        ] as const;
        for (const [apply, restore] of changes) {
          await admin.query(apply);
          try {
            await runner.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
            try {
              expect(await runner.query(capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci'))).toEqual([{ ok: false }]);
            } finally { await runner.query('ROLLBACK'); }
          } finally { await admin.query(restore); }
          expect(await onlyBackend(login)).toBe(pid);
          await readOnlyMetadata(runner, kind);
        }
      });
      await assertUntouched(subject);
      expect(purge).not.toHaveBeenCalled();
      expect(presence).not.toHaveBeenCalled();
    } finally {
      if (extensionRoutineCreated) await admin.query('DROP FUNCTION ' + extensionRoutine);
      if (extensionRelationCreated) await admin.query('DROP TABLE ' + extensionRelation);
      if (schemaCreated) await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    }
  }, 20000);

  it.each(['deletion', 'cleanup'] as const)('executes the capability %s probe protocol on one authenticated TLS session', async kind => {
    const raw = kind === 'deletion' ? process.env.ACCOUNT_DELETION_DATABASE_URL : process.env.ACCOUNT_CLEANUP_DATABASE_URL;
    if (!raw) throw new Error('Missing fixture URL');
    const configuration = { raw, strict: true, nodeEnv: 'test', ca: trustedCa(), tlsOverride: undefined };
    const db = new DataSource({ type: 'postgres', ...resolveWorkerPostgresConnection(configuration),
      entities: [], synchronize: false, extra: { max: 1, connectionTimeoutMillis: 5000 } });
    let runner: import('typeorm').QueryRunner | undefined;
    let verified = false;
    let pid: number | undefined;
    const queries: string[] = [];
    const subject = await seed();
    const result = infWorkerEvidence();
    try {
      await inspectDisposableCapabilityWorker({
        connect: async () => {
          await db.initialize();
          runner = db.createQueryRunner();
          await runner.connect();
          await assertWorkerSessionTls(runner, configuration);
          const rows = await runner.query('SELECT pg_backend_pid() AS pid') as Array<{ pid: number }>;
          pid = rows[0]?.pid;
          if (!pid) throw new Error('Missing probe backend');
          verified = true;
        },
        verifiedTls: () => verified,
        query: async sql => {
          if (!runner) throw new Error('Missing probe session');
          queries.push(sql);
          expect(await runner.query('SELECT pg_backend_pid() AS pid')).toEqual([{ pid }]);
          const rows = await runner.query(sql) as Array<Record<string, unknown>>;
          return { rows };
        },
        end: async () => {
          try { if (runner) await runner.release(); }
          finally { if (db.isInitialized) await db.destroy(); }
        },
      }, kind, result);
      expect(result).toEqual({ clientTlsVerified: true, metadataVerified: true, rollbackCompleted: true, connectionClosed: true });
      expect(queries).toEqual(['BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY',
        capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci'), 'ROLLBACK']);
      expect(db.isInitialized).toBe(false);
      await waitFor(async () => !(await backends(kind === 'deletion' ? DELETION : CLEANUP)).length);
      await assertUntouched(subject);
      expect(purge).not.toHaveBeenCalled();
      expect(presence).not.toHaveBeenCalled();
    } finally { if (db.isInitialized) await db.destroy(); }
  }, 20000);

  function standaloneSettings(kind: InfWorkerKind, ca = trustedCa(), wrongHostname = false) {
    const raw = kind === 'deletion' ? process.env.ACCOUNT_DELETION_DATABASE_URL : process.env.ACCOUNT_CLEANUP_DATABASE_URL;
    if (!raw) throw new Error('Missing fixture URL');
    return resolveWorkerPostgresConnection({
      raw: wrongHostname ? raw.replace('127.0.0.1', 'localhost') : raw,
      strict: true, nodeEnv: 'test', ca, tlsOverride: undefined,
    });
  }

  it.each(['deletion', 'cleanup'] as const)('standalone pg %s probe verifies TLS, read-only startup, protocol and socket closure', async kind => {
    const subject = await seed();
    const role = kind === 'deletion' ? DELETION : CLEANUP;
    const metadata = capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci');
    const driver = createDisposableCapabilityDatabaseProbe(standaloneSettings(kind), kind);
    const result = infWorkerEvidence();
    const queries: string[] = [];
    let pid: number | undefined;
    try {
      await inspectDisposableCapabilityWorker({
        connect: async () => {
          await driver.connect();
          const active = await admin.query<Array<{ pid: number; ssl: boolean }>>(
            'SELECT a.pid,s.ssl FROM pg_stat_activity a JOIN pg_stat_ssl s USING(pid) WHERE a.usename=$1 AND a.application_name=$2',
            [role, 'nexus-rem02-disposable-inf-probe']);
          expect(active).toHaveLength(1);
          expect(active[0]?.ssl).toBe(true);
          pid = active[0]?.pid;
          expect(pid).toBeDefined();
          await expect(driver.query('DELETE FROM public.users')).rejects.toThrow('Disposable INF database probe unavailable');
          await expect(driver.query(metadata)).rejects.toThrow('Disposable INF database probe unavailable');
        },
        verifiedTls: () => driver.verifiedTls(),
        query: async sql => {
          queries.push(sql);
          expect(await backends(role)).toEqual([{ pid }]);
          return driver.query(sql);
        },
        end: () => driver.end(),
      }, kind, result);
      expect(result).toEqual({ clientTlsVerified: true, metadataVerified: true, rollbackCompleted: true, connectionClosed: true });
      expect(queries).toEqual(['BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY', metadata, 'ROLLBACK']);
      expect(driver.verifiedTls()).toBe(false);
      await expect(driver.query(metadata)).rejects.toThrow('Disposable INF database probe unavailable');
      await waitFor(async () => !(await backends(role)).length);
      await assertUntouched(subject);
      expect(purge).not.toHaveBeenCalled();
      expect(presence).not.toHaveBeenCalled();
    } finally { await driver.end(); }
  }, 20000);

  it.each(['untrusted CA', 'hostname mismatch'] as const)('standalone pg rejects %s without entering metadata protocol', async mode => {
    const otherCa = process.env.NEXUS_QA_TLS_OTHER_CA_PEM;
    if (!otherCa) throw new Error('Missing unrelated fixture CA');
    const subject = await seed();
    const driver = createDisposableCapabilityDatabaseProbe(standaloneSettings('deletion',
      mode === 'untrusted CA' ? otherCa : trustedCa(), mode === 'hostname mismatch'), 'deletion');
    const result = infWorkerEvidence();
    const query = jest.fn((sql: string) => driver.query(sql));
    try {
      await inspectDisposableCapabilityWorker({
        connect: () => driver.connect(), verifiedTls: () => driver.verifiedTls(),
        query, end: () => driver.end(),
      }, 'deletion', result);
      expect(result).toEqual({ clientTlsVerified: false, metadataVerified: false, rollbackCompleted: false, connectionClosed: true });
      expect(query).not.toHaveBeenCalled();
      expect(driver.verifiedTls()).toBe(false);
      await waitFor(async () => !(await backends(DELETION)).length);
      await assertUntouched(subject);
    } finally { await driver.end(); }
  }, 20000);

  it('standalone pg factory rejects non-disposable targets, wrong roles, options and missing TLS', () => {
    const factory = createDisposableCapabilityDatabaseProbe;
    const settings = standaloneSettings('deletion');
    for (const url of [
      settings.url.replace('127.0.0.1', 'example.invalid'),
      settings.url.replace(':5432/', ':6432/'),
      settings.url.replace('/nexa_qa_bootstrap', '/postgres'),
      settings.url.replace(DELETION, CLEANUP),
      settings.url + '?sslmode=disable',
    ]) {
      expect(() => factory({ ...settings, url }, 'deletion'))
        .toThrow('Disposable INF database probe unavailable');
    }
    expect(() => factory({ url: settings.url }, 'deletion')).toThrow('Disposable INF database probe unavailable');

  });

  it.each(['deletion', 'cleanup'] as const)('standalone pg %s accepts only internally bound canonical metadata in a read-only transaction', async kind => {
    const subject = await seed();
    const role = kind === 'deletion' ? DELETION : CLEANUP;
    const metadata = capabilityWorkerReadonlyMetadataSql(kind, 'disposable-ci');
    const driver = createDisposableCapabilityDatabaseProbe(standaloneSettings(kind), kind);
    try {
      await driver.connect();
      const pid = await onlyBackend(role);
      await driver.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      // These probes are rejected while the metadata phase is available.
      // No matching prefix, alternate role/scope or trailing statement
      // may replace the canonical contract or consume its protocol phase.
      for (const candidate of [
        "SELECT pg_catalog.current_database()='nexa_qa_bootstrap' AS ok",
        capabilityWorkerReadonlyMetadataSql(kind, 'managed-staging'),
        capabilityWorkerReadonlyMetadataSql(kind === 'deletion' ? 'cleanup' : 'deletion', 'disposable-ci'),
        infWorkerMetadataSql(kind,'disposable-ci'),
        metadata + '; SELECT true AS ok',
        metadata + ' ',
      ]) {
        await expect(driver.query(candidate)).rejects.toThrow('Disposable INF database probe unavailable');
        expect(await onlyBackend(role)).toBe(pid);
      }
      expect(await driver.query(metadata)).toEqual({ rows: [{ ok: true }] });
      await expect(driver.query(metadata)).rejects.toThrow('Disposable INF database probe unavailable');
      await driver.query('ROLLBACK');
      await expect(driver.query(metadata)).rejects.toThrow('Disposable INF database probe unavailable');
      await driver.end();
      await waitFor(async () => !(await backends(role)).length);
      await assertUntouched(subject);
      expect(purge).not.toHaveBeenCalled();
      expect(presence).not.toHaveBeenCalled();
    } finally { await driver.end(); }
  }, 20000);

  it('standalone pg detects cleanup owner drift and closes after rollback', async () => {
    const subject = await seed();
    const driver = createDisposableCapabilityDatabaseProbe(standaloneSettings('cleanup'), 'cleanup');
    const result = infWorkerEvidence();
    await admin.query('ALTER ROLE nexus_account_cleanup_owner LOGIN');
    try {
      await inspectDisposableCapabilityWorker(driver, 'cleanup', result);
      expect(result).toEqual({ clientTlsVerified: true, metadataVerified: false, rollbackCompleted: true, connectionClosed: true });
      await waitFor(async () => !(await backends(CLEANUP)).length);
      await assertUntouched(subject);
      expect(purge).not.toHaveBeenCalled();
      expect(presence).not.toHaveBeenCalled();
    } finally {
      try { await driver.end(); }
      finally { await admin.query('ALTER ROLE nexus_account_cleanup_owner NOLOGIN'); }
    }
  }, 20000);

  it('shutdown closes both actual pools and rejects subsequent operations', async () => {
    const first = await seed();
    await deletion.delete(first.id, first);
    await startCleanup();
    const blocked = await seed();
    await deletion.onModuleDestroy();
    await cleanup.onModuleDestroy();
    await waitFor(async () => !(await backends(DELETION)).length && !(await backends(CLEANUP)).length);
    await expect(deletion.delete(blocked.id, blocked)).rejects.toMatchObject({ status: 503 });
    await assertUntouched(blocked);
    expect(await cleanup.runOnce()).toBe(false);
  }, 20000);
});
