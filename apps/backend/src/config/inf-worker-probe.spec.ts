import { resolvePostgresConnection } from './postgres-ssl';
import { attestInfStagingWorkers, attestStagingWorkers } from './staging-runtime-attestation-workers';
import type { ProbeDependencies } from './staging-runtime-attestation';
import { infWorkerEvidence, inspectInfWorker } from './inf-worker-probe';
import { infWorkerMetadataSql } from './inf-worker-metadata';

const host = 'db.dvpgvchvackudnjyosag.supabase.co';
const env = {
  RENDER_SERVICE_ID: 'srv-dc3ccde8bjmc73f9jieg',
  NEXUS_ATTEST_DB_HOST: host,
  DATABASE_URL: 'postgresql://nexus_staging_api_login:synthetic-api@' + host + '/postgres',
  ACCOUNT_DELETION_DATABASE_URL: 'postgresql://nexus_staging_deletion_worker:synthetic-deletion@' + host + '/postgres',
  ACCOUNT_CLEANUP_DATABASE_URL: 'postgresql://nexus_staging_cleanup_worker:synthetic-cleanup@' + host + '/postgres',
  ACCOUNT_DELETION_REQUIRE_WORKER: 'true', ACCOUNT_CLEANUP_ENABLED: 'true',
};
const begin = 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';

function client() {
  return {
    connect: jest.fn().mockResolvedValue(undefined),
    verifiedTls: jest.fn().mockReturnValue(true),
    query: jest.fn().mockResolvedValue({ rows: [{ ok: true }] }),
    end: jest.fn().mockResolvedValue(undefined),
  };
}
function fixture() {
  const deletion = client();
  const cleanup = client();
  const database = jest.fn().mockReturnValueOnce(deletion).mockReturnValueOnce(cleanup);
  const dependencies: Pick<ProbeDependencies, 'resolvePostgres' | 'database'> = { resolvePostgres: resolvePostgresConnection, database };
  return { deletion, cleanup, database, dependencies };
}

describe('explicit INF worker probe protocol', () => {
  it('pins INF managed scope, checks both sessions and closes before returning review-only evidence', async () => {
    const f = fixture();
    const report = await attestInfStagingWorkers(env, f.dependencies);
    expect(report.contract).toBe('INF_DIRECT_TRANSACTION_V1');
    expect(report.disposition).toBe('PROBE_CHECKS_PASS_REVIEW_REQUIRED');
    expect(f.database).toHaveBeenCalledTimes(2);
    expect(f.deletion.query.mock.calls).toEqual([[begin], [infWorkerMetadataSql('deletion', 'managed-staging')], ['ROLLBACK']]);
    expect(f.cleanup.query.mock.calls).toEqual([[begin], [infWorkerMetadataSql('cleanup', 'managed-staging')], ['ROLLBACK']]);
    expect(f.deletion.end).toHaveBeenCalledTimes(1);
    expect(f.cleanup.end).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(report)).not.toMatch(/synthetic-|postgresql:\/\//);
  });

  it('keeps the existing C2 probe capability-based', async () => {
    const f = fixture();
    await attestStagingWorkers(env, f.dependencies);
    expect(f.deletion.query.mock.calls[1]?.[0]).toContain('delete_account_atomic(uuid,text,integer)');
  });

  it.each([
    { RENDER_SERVICE_ID: 'unapproved' },
    { ACCOUNT_CLEANUP_ENABLED: 'false' },
    { ACCOUNT_DELETION_DATABASE_URL: env.ACCOUNT_DELETION_DATABASE_URL.replace(host, 'example.invalid') },
    { ACCOUNT_CLEANUP_DATABASE_URL: env.ACCOUNT_CLEANUP_DATABASE_URL.replace('synthetic-cleanup', 'synthetic-api') },
  ])('refuses mismatched target or credentials before creating clients (%j)', async override => {
    const f = fixture();
    expect((await attestInfStagingWorkers({ ...env, ...override }, f.dependencies)).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.database).not.toHaveBeenCalled();
  });

  it('validates both TLS resolutions before opening either client', async () => {
    const f = fixture();
    const resolve = jest.fn().mockReturnValueOnce({ url: 'fixture', ssl: { rejectUnauthorized: true } })
      .mockReturnValueOnce({ url: 'fixture' });
    expect((await attestInfStagingWorkers(env, { ...f.dependencies, resolvePostgres: resolve })).disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.database).not.toHaveBeenCalled();
  });

  it.each(['connect', 'tls', 'metadata', 'rollback', 'close'] as const)('fails closed at %s and never opens cleanup', async failure => {
    const f = fixture();
    if (failure === 'connect') f.deletion.connect.mockRejectedValueOnce(new Error('synthetic secret'));
    if (failure === 'tls') f.deletion.verifiedTls.mockReturnValueOnce(false);
    if (failure === 'metadata') f.deletion.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ok: false }] });
    if (failure === 'rollback') f.deletion.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ok: true }] }).mockRejectedValueOnce(new Error('synthetic secret'));
    if (failure === 'close') f.deletion.end.mockRejectedValueOnce(new Error('synthetic secret'));
    const report = await attestInfStagingWorkers(env, f.dependencies);
    expect(report.disposition).toBe('BLOCKED_PENDING_ATTESTATION');
    expect(f.deletion.end).toHaveBeenCalledTimes(1);
    expect(f.database).toHaveBeenCalledTimes(1);
    expect(f.cleanup.connect).not.toHaveBeenCalled();
    expect(JSON.stringify(report)).not.toContain('synthetic secret');
    if (failure === 'connect' || failure === 'tls') expect(f.deletion.query).not.toHaveBeenCalled();
  });

  it('rejects ambiguous metadata even when rollback and closure succeed', async () => {
    const probe = client();
    probe.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ ok: true }, { ok: true }] });
    const result = infWorkerEvidence();
    await inspectInfWorker(probe, 'cleanup', 'disposable-ci', result);
    expect(result).toEqual({ clientTlsVerified: true, metadataVerified: false, rollbackCompleted: true, connectionClosed: true });
    expect(probe.query.mock.calls).toEqual([[begin], [infWorkerMetadataSql('cleanup', 'disposable-ci')], ['ROLLBACK']]);
  });
});
