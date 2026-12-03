import { resolveAccountCleanupStorageTarget, resolveAccountCleanupTarget } from './account-cleanup-target';

describe('standalone cleanup target offline preflight', () => {
  const valid = 'postgresql://nexus_staging_account_cleanup:fixture@db.dvpgvchvackudnjyosag.supabase.co:5432/postgres';
  it('requires verified TLS for the direct staging target', () => {
    expect(resolveAccountCleanupTarget(valid, {}).ssl).toEqual({ rejectUnauthorized: true });
    expect(resolveAccountCleanupTarget(valid + '?sslmode=verify-full', {}).url).toBe(valid);
  });

  it.each([
    valid.replace('dvpgvchvackudnjyosag', 'other'),
    valid.replace(':5432', ':6543'),
    valid.replace('/postgres', '/other'),
    valid.replace('account_cleanup', 'runtime'),
    valid.replace(':fixture@', '@'),
    valid.replace('db.dvpgvchvackudnjyosag.supabase.co', '127.0.0.1'),
    valid.replace('db.dvpgvchvackudnjyosag.supabase.co', 'aws-0-eu-west-1.pooler.supabase.com'),
    valid + '?sslmode=require',
    valid + '?sslmode=verify-full&sslmode=verify-full',
    valid + '?options=-crole%3Dpostgres',
    valid + '#',
  ])('rejects a mismatched fixture target', (raw) => {
    expect(() => resolveAccountCleanupTarget(raw, {}))
      .toThrow(/^Rejected account cleanup target \(details redacted\)$/);
  });
});

describe('standalone cleanup storage target', () => {
  const valid = {
    AWS_S3_BUCKET: 'staging-media-fixture',
    ACCOUNT_CLEANUP_EXPECTED_S3_BUCKET: 'staging-media-fixture',
    ACCOUNT_CLEANUP_EXPECTED_S3_OWNER: '123456789012',
  };

  it('pins the separately configured bucket and owner', () => {
    expect(resolveAccountCleanupStorageTarget(valid)).toEqual({
      bucket: 'staging-media-fixture', expectedBucketOwner: '123456789012',
    });
  });

  it('accepts a DNS-compatible dotted bucket when both identifiers match', () => {
    const bucket = 'staging.media.fixture';
    expect(resolveAccountCleanupStorageTarget({
      ...valid, AWS_S3_BUCKET: bucket, ACCOUNT_CLEANUP_EXPECTED_S3_BUCKET: bucket,
    }).bucket).toBe(bucket);
  });

  it.each([
    { AWS_S3_BUCKET: 'different-bucket' },
    { AWS_S3_BUCKET: 'staging-media-fixture ' },
    { ACCOUNT_CLEANUP_EXPECTED_S3_BUCKET: undefined },
    { ACCOUNT_CLEANUP_EXPECTED_S3_OWNER: undefined },
    { ACCOUNT_CLEANUP_EXPECTED_S3_OWNER: 'fixture' },
    { AWS_ENDPOINT_URL: 'https://other.invalid' },
    { AWS_ENDPOINT_URL_S3: 'https://other.invalid' },
  ])('rejects unsafe storage configuration', (override) => {
    expect(() => resolveAccountCleanupStorageTarget({ ...valid, ...override }))
      .toThrow(/^Rejected account cleanup storage target \(details redacted\)$/);
  });
});
