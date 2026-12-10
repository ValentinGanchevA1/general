import type { DataSource } from 'typeorm';
import { AccountDeletionWorker, validateDeletionTarget } from './account-deletion-worker';
import { assertStagingWorkerConfiguration, workerMetadataSql } from '../../config/staging-runtime-attestation-workers';

const USER = '11111111-1111-1111-1111-111111111111';

describe('managed staging worker runtime isolation', () => {
  const host = 'db.dvpgvchvackudnjyosag.supabase.co';
  const env = {
    RENDER_SERVICE_ID: 'srv-dc3ccde8bjmc73f9jieg',
    DATABASE_URL: `postgresql://nexus_staging_api_login:API_TEST@${host}/postgres`,
    ACCOUNT_DELETION_DATABASE_URL: `postgresql://nexus_staging_deletion_worker:DELETE_TEST@${host}/postgres`,
    ACCOUNT_CLEANUP_DATABASE_URL: `postgresql://nexus_staging_cleanup_worker:CLEANUP_TEST@${host}/postgres`,
    ACCOUNT_DELETION_REQUIRE_WORKER: 'true',
    ACCOUNT_CLEANUP_ENABLED: 'true',
  };
  it('accepts distinct pinned staging worker configuration without network access', () => {
    expect(() => assertStagingWorkerConfiguration(env)).not.toThrow();
  });
  it.each([
    { ACCOUNT_DELETION_REQUIRE_WORKER: undefined },
    { ACCOUNT_CLEANUP_ENABLED: 'false' },
    { ACCOUNT_CLEANUP_DATABASE_URL: undefined },
    { ACCOUNT_CLEANUP_DATABASE_URL: env.ACCOUNT_CLEANUP_DATABASE_URL.replace('CLEANUP_TEST', '%44ELETE_TEST') },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { RENDER_SERVICE_ID: undefined },
    { ACCOUNT_DELETION_DATABASE_URL: env.ACCOUNT_DELETION_DATABASE_URL + '?sslmode=require&sslmode=disable' },
  ])('rejects unsafe staging runtime settings: %#', override => {
    expect(() => assertStagingWorkerConfiguration({ ...env, ...override })).toThrow('Restricted staging worker configuration unavailable');
  });
  it('does not use the legacy deletion transaction when protected staging configuration is missing', async () => {
    const previous = jest.replaceProperty(process, 'env', {
      ...process.env, ...env, ACCOUNT_DELETION_DATABASE_URL: undefined, ACCOUNT_DELETION_REQUIRE_WORKER: undefined,
    });
    const createQueryRunner = jest.fn();
    try {
      const worker = new AccountDeletionWorker({ createQueryRunner } as unknown as DataSource);
      await expect(worker.delete(USER, { password_hash: null, auth_version: 1 })).rejects.toMatchObject({ status: 503 });
      expect(createQueryRunner).not.toHaveBeenCalled();
    } finally { previous.restore(); }
  });
  it('rejects encoded password reuse in the generic runtime target validator', () => {
    expect(() => validateDeletionTarget(
      'postgresql://api:TEST@localhost/db',
      'postgresql://nexus_staging_deletion_worker:%54EST@localhost/db',
    )).toThrow();
  });
  describe('generic worker target validation boundaries (offline)', () => {
    const role = 'nexus_staging_deletion_worker';
    const runtime = 'postgresql://api:fixture-a@localhost:5432/db';
    const worker = 'postgresql://' + role + ':fixture-b@localhost/db';

    it('accepts equivalent default ports and a single sslmode option', () => {
      expect(validateDeletionTarget(runtime, worker + '?sslmode=verify-full')).toBe(role);
    });

    it('accepts only the requested cleanup role for the cleanup worker', () => {
      const cleanupRole = 'nexus_staging_cleanup_worker';
      const cleanup = worker.replace(role, cleanupRole);
      expect(validateDeletionTarget(runtime, cleanup, cleanupRole)).toBe(cleanupRole);
      expect(() => validateDeletionTarget(runtime, cleanup)).toThrow('Account deletion is temporarily unavailable.');
    });

    it.each([
      ['protocol', worker.replace('postgresql:', 'postgres:')],
      ['non-postgres', worker.replace('postgresql:', 'https:')],
      ['port', worker.replace('localhost', 'localhost:6543')],
      ['database', worker.replace('/db', '/other')],
      ['fragment', worker + '#unexpected'],
      ['empty worker password', worker.replace(':fixture-b@', '@')],
      ['encoded shared password', worker.replace('fixture-b', '%66ixture-a')],
      ['duplicate sslmode', worker + '?sslmode=require&sslmode=verify-full'],
      ['unreviewed option', worker + '?sslmode=require&options=unsafe'],
      ['malformed encoding', worker.replace('fixture-b', '%ZZ')],
      ['malformed URL', 'not-a-url'],
    ])('rejects %s without exposing URL details', (_label, candidate) => {
      expect(() => validateDeletionTarget(runtime, candidate)).toThrow('Account deletion is temporarily unavailable.');
    });

    it('rejects a runtime fragment and the same login even with distinct passwords', () => {
      expect(() => validateDeletionTarget(runtime + '#unexpected', worker)).toThrow();
      expect(() => validateDeletionTarget(runtime.replace('api:', role + ':'), worker)).toThrow();
    });

    it('requires an identical valid project suffix for pooler credentials', () => {
      const suffix = 'abcdefghijklmnopqrst';
      const host = 'fixture.pooler.supabase.com';
      const poolRuntime = 'postgresql://api.' + suffix + ':fixture-a@' + host + '/db';
      const poolWorker = 'postgresql://' + role + '.' + suffix + ':fixture-b@' + host + '/db';
      expect(validateDeletionTarget(poolRuntime, poolWorker)).toBe(role);
      expect(() => validateDeletionTarget(poolRuntime, poolWorker.replace(suffix, 'zyxwvutsrqponmlkjihg'))).toThrow();
      expect(() => validateDeletionTarget(poolRuntime.replace(suffix, 'short'), poolWorker.replace(suffix, 'short'))).toThrow();
    });
  });

  it('uses the same restrictive catalog predicates in runtime and read-only review', () => {
    for (const role of ['nexus_staging_deletion_worker', 'nexus_staging_cleanup_worker'] as const) {
      const runtime = workerMetadataSql(role, false);
      expect(runtime).toContain('pg_stat_ssl');
      expect(runtime).toContain('has_any_column_privilege');
      expect(runtime).toContain('has_sequence_privilege');
      expect(runtime).toContain('has_function_privilege');
      expect(runtime).not.toContain('transaction_read_only');
      expect(workerMetadataSql(role)).toContain('transaction_read_only');
    }
  });
});
