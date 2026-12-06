'use strict';

// Node 22.13+ with --experimental-strip-types; no NestJS bootstrap.

async function main() {
  process.exitCode = 2;
  if (process.argv.length !== 3 || !['--reviewed-staging-only', '--reviewed-staging-workers-only'].includes(process.argv[2]) ||
      process.env.CI || process.env.GITHUB_ACTIONS) {
    process.stdout.write('{"disposition":"BLOCKED_MANUAL_STAGING_REVIEW_REQUIRED"}\n');
    return;
  }
  // An unreferenced watchdog permits normal exit but terminates a stuck connection.
  const watchdog = setTimeout(() => {
    process.stderr.write('Staging attestation deadline exceeded (details withheld).\n');
    process.exit(2);
  }, process.argv[2] === '--reviewed-staging-workers-only' ? 60_000 : 35_000);
  watchdog.unref();
  try {
    const { createDatabaseProbe, createRedisProbe } = require('./staging-runtime-attestation-drivers.cjs');
    const { resolvePostgresConnection } = require('../src/config/postgres-ssl.ts');
    const { attestStagingRuntime } = require('../src/config/staging-runtime-attestation.ts');
    const { attestStagingWorkers } = require('../src/config/staging-runtime-attestation-workers.ts');
    const attest = process.argv[2] === '--reviewed-staging-workers-only' ? attestStagingWorkers : attestStagingRuntime;
    const report = await attest(process.env, {
      resolvePostgres: resolvePostgresConnection,
      database: createDatabaseProbe,
      redis: createRedisProbe,
    });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } catch {
    process.stderr.write('Staging attestation unavailable (details withheld).\n');
  }
}

if (require.main === module) void main();
