'use strict';

// Shared by the guarded CLI and disposable TLS integration tests.
const { TLSSocket } = require('node:tls');
const { Client } = require('pg');
const Redis = require('ioredis');
const verified = (socket) => socket instanceof TLSSocket && socket.encrypted === true && socket.authorized === true;

function createDatabaseProbe(settings) {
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
}

function createRedisProbe(settings) {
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
}

module.exports = { createDatabaseProbe, createRedisProbe };
