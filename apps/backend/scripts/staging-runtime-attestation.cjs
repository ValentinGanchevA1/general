'use strict';

// Node 22.13+ with --experimental-strip-types; no NestJS bootstrap.
const { TLSSocket } = require('node:tls');
const verified = (socket) => socket instanceof TLSSocket && socket.encrypted === true && socket.authorized === true;

async function main() {
  process.exitCode = 2;
  if (process.argv.length !== 3 || process.argv[2] !== '--reviewed-staging-only' ||
      process.env.CI || process.env.GITHUB_ACTIONS) {
    process.stdout.write('{"disposition":"BLOCKED_MANUAL_STAGING_REVIEW_REQUIRED"}\n');
    return;
  }
  // An unreferenced watchdog permits normal exit but terminates a stuck connection.
  const watchdog = setTimeout(() => {
    process.stderr.write('Staging attestation deadline exceeded (details withheld).\n');
    process.exit(2);
  }, 35_000);
  watchdog.unref();
  try {
    const { Client } = require('pg');
    const Redis = require('ioredis');
    const { resolvePostgresConnection } = require('../src/config/postgres-ssl.ts');
    const { attestStagingRuntime } = require('../src/config/staging-runtime-attestation.ts');
    const report = await attestStagingRuntime(process.env, {
      resolvePostgres: resolvePostgresConnection,
      database(settings) {
        const client = new Client({
          connectionString: settings.url,
          ssl: settings.ssl,
          connectionTimeoutMillis: 5_000,
          query_timeout: 5_000,
          statement_timeout: 5_000,
          options: '-c default_transaction_read_only=on',
          application_name: 'nexus-staging-attestation',
        });
        client.on('error', () => undefined);
        return {
          connect: () => client.connect(),
          verifiedTls: () => verified(client.connection.stream),
          query: (sql) => client.query(sql),
          end: () => client.end(),
        };
      },
      redis(settings) {
        const client = new Redis({
          ...settings, db: 0,
          tls: { servername: settings.host, rejectUnauthorized: true },
          lazyConnect: true, enableOfflineQueue: false, enableReadyCheck: false,
          retryStrategy: () => null, maxRetriesPerRequest: 0,
          connectTimeout: 5_000, commandTimeout: 5_000,
          autoResubscribe: false, autoResendUnfulfilledCommands: false,
          disableClientInfo: true,
        });
        client.on('error', () => undefined);
        return {
          connect: () => client.connect(),
          verifiedTls: () => verified(client.connector.stream),
          ping: () => client.ping(),
          disconnect: () => client.disconnect(),
        };
      },
    });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } catch {
    process.stderr.write('Staging attestation unavailable (details withheld).\n');
  }
}

if (require.main === module) void main();
