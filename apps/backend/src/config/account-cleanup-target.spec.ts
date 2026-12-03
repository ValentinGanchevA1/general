import { resolveAccountCleanupTarget } from './account-cleanup-target';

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
    valid.replace('fixture', 'fixture%00secret'),
    valid.replace('fixture', 'fixture%20secret'),
    valid.replace('fixture', 'fixture%09secret'),
    valid.replace('fixture', 'fixture' + String.fromCharCode(1)),
    valid.replace('fixture', 'fixture\nsecret'),
  ])('rejects a mismatched fixture target', (raw) => {
    expect(() => resolveAccountCleanupTarget(raw, {}))
      .toThrow(/^Rejected account cleanup target \(details redacted\)$/);
  });
});
