import { assertStagingWorkerConfiguration, requiresStagingWorkerIsolation } from './staging-runtime-attestation-workers';

type Environment = Record<string, string | undefined>;
const project = 'dvpgvchvackudnjyosag';
const service = 'srv-dc3ccde8bjmc73f9jieg';
const directHost = 'db.' + project + '.supabase.co';
const errorMessage = 'Restricted staging worker configuration unavailable';

function fixture(pooler = false): Environment {
  const host = pooler ? 'fixture.pooler.supabase.com' : directHost;
  const suffix = pooler ? '.' + project : '';
  const url = (role: string, password: string): string =>
    'postgresql://' + role + suffix + ':' + password + '@' + host + ':5432/postgres?sslmode=verify-full';
  return {
    RENDER_SERVICE_ID: service,
    NODE_ENV: 'production',
    DATABASE_URL: url('nexus_staging_api_login', 'synthetic-api-only'),
    ACCOUNT_DELETION_DATABASE_URL: url('nexus_staging_deletion_worker', 'synthetic-delete-only'),
    ACCOUNT_CLEANUP_DATABASE_URL: url('nexus_staging_cleanup_worker', 'synthetic-cleanup-only'),
    ACCOUNT_DELETION_REQUIRE_WORKER: 'true',
    ACCOUNT_CLEANUP_ENABLED: 'true',
  };
}

describe('managed worker startup configuration (pure, no network)', () => {
  it.each([false, true])('accepts distinct synthetic roles, pooler=%s', pooler => {
    const env = fixture(pooler);
    expect(requiresStagingWorkerIsolation(env)).toBe(true);
    expect(() => assertStagingWorkerConfiguration(env)).not.toThrow();
  });

  const invalidCases: Array<[string, (env: Environment) => void]> = [
    ['missing deletion URL', env => { delete env.ACCOUNT_DELETION_DATABASE_URL; }],
    ['missing cleanup URL', env => { delete env.ACCOUNT_CLEANUP_DATABASE_URL; }],
    ['missing cleanup flag', env => { delete env.ACCOUNT_CLEANUP_ENABLED; }],
    ['disabled cleanup', env => { env.ACCOUNT_CLEANUP_ENABLED = 'false'; }],
    ['optional deletion worker', env => { env.ACCOUNT_DELETION_REQUIRE_WORKER = 'false'; }],
    ['missing deletion flag', env => { delete env.ACCOUNT_DELETION_REQUIRE_WORKER; }],
    ['wrong service', env => { env.RENDER_SERVICE_ID = 'synthetic-other-service'; }],
    ['missing service', env => { delete env.RENDER_SERVICE_ID; }],
    ['missing API URL', env => { delete env.DATABASE_URL; }],
    ['malformed API URL', env => { env.DATABASE_URL = 'synthetic-invalid-url'; }],
    ['global TLS bypass', env => { env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; }],
    ['unsafe TLS mode', env => { env.ACCOUNT_CLEANUP_DATABASE_URL = env.ACCOUNT_CLEANUP_DATABASE_URL?.replace('verify-full', 'disable'); }],
    ['duplicate TLS parameter', env => { env.ACCOUNT_DELETION_DATABASE_URL += '&sslmode=verify-full'; }],
    ['wrong target host', env => { env.ACCOUNT_DELETION_DATABASE_URL = env.ACCOUNT_DELETION_DATABASE_URL?.replace(directHost, 'other.invalid'); }],
    ['wrong worker role', env => { env.ACCOUNT_DELETION_DATABASE_URL = env.ACCOUNT_DELETION_DATABASE_URL?.replace('nexus_staging_deletion_worker', 'nexus_staging_api_login'); }],
    ['shared password', env => { env.ACCOUNT_CLEANUP_DATABASE_URL = env.ACCOUNT_CLEANUP_DATABASE_URL?.replace('synthetic-cleanup-only', 'synthetic-delete-only'); }],
  ];

  it.each(invalidCases)('rejects %s with redacted diagnostic', (_label, mutate) => {
    const env = fixture();
    mutate(env);
    expect(requiresStagingWorkerIsolation(env)).toBe(true);
    expect(() => assertStagingWorkerConfiguration(env)).toThrow(new Error(errorMessage));
  });

  it('does not impose the pinned staging contract on unrelated local development', () => {
    const env: Environment = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://local:synthetic-local@localhost:5432/local' };
    expect(requiresStagingWorkerIsolation(env)).toBe(false);
    expect(() => assertStagingWorkerConfiguration(env)).not.toThrow();
  });
});
