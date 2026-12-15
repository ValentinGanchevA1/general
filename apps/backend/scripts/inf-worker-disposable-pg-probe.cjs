'use strict';

// Standalone pg driver rehearsal only. No managed hostname is accepted and
// no command-line entry point exists. The reviewed managed driver remains held.
const { Client } = require('pg');
const { TLSSocket, checkServerIdentity } = require('node:tls');

const BEGIN = 'BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';
const ROLLBACK = 'ROLLBACK';

function unavailable() {
  return new Error('Disposable INF database probe unavailable');
}

function fixtureTarget(settings, kind) {
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.CI !== 'true' ||
      process.env.NODE_ENV !== 'test' || process.env.NEXUS_DISPOSABLE_WORKER_POOL_REHEARSAL !== '1' ||
      process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw unavailable();
  if (kind !== 'deletion' && kind !== 'cleanup') throw unavailable();
  if (settings?.ssl?.rejectUnauthorized !== true || typeof settings.ssl.ca !== 'string' ||
      !/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----$/.test(settings.ssl.ca.trim())) throw unavailable();
  const role = 'nexus_staging_' + kind + '_worker';
  const envKey = kind === 'deletion' ? 'ACCOUNT_DELETION_DATABASE_URL' : 'ACCOUNT_CLEANUP_DATABASE_URL';
  try {
    const expected = new URL(process.env[envKey]);
    const target = new URL(settings.url);
    const valid = url => ['postgres:', 'postgresql:'].includes(url.protocol) &&
      (url.port || '5432') === '5432' && url.pathname === '/nexa_qa_bootstrap' &&
      url.username === role && Boolean(url.password) && !url.search && !url.hash;
    if (!valid(expected) || expected.hostname !== '127.0.0.1' || !valid(target) ||
        !['127.0.0.1', 'localhost'].includes(target.hostname) ||
        target.protocol !== expected.protocol || target.password !== expected.password) throw unavailable();
    return { role, host: target.hostname, password: decodeURIComponent(expected.password), ca: settings.ssl.ca };
  } catch { throw unavailable(); }
}

function createDisposableInfDatabaseProbe(settings, kind, metadataSql) {
  const target = fixtureTarget(settings, kind);
  if (typeof metadataSql !== 'string' || !metadataSql.startsWith("SELECT pg_catalog.current_database()='nexa_qa_bootstrap'")) throw unavailable();
  // Explicit parameters, not a connection string or inherited PG TLS options.
  // localhost is a certificate-negative fixture: the TCP endpoint is always
  // literal IPv4 loopback; the asserted identity still follows the input host.
  const client = new Client({
    host: '127.0.0.1', port: 5432, database: 'nexa_qa_bootstrap',
    user: target.role, password: target.password,
    ssl: { rejectUnauthorized: true, ca: target.ca,
      checkServerIdentity: (_hostname, certificate) => checkServerIdentity(target.host, certificate) },
    connectionTimeoutMillis: 3500, query_timeout: 3500, statement_timeout: 3000,
    options: '-c default_transaction_read_only=on -c lock_timeout=1500',
    application_name: 'nexus-rem02-disposable-inf-probe',
  });
  let state = 'new';
  let failed = false;
  let pid;
  let phase = 'initial';
  client.on('error', () => { failed = true; });

  function verifiedSocket() {
    try {
      const stream = client.connection.stream;
      return !failed && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' &&
        stream instanceof TLSSocket && stream.encrypted === true && stream.authorized === true &&
        !stream.destroyed && !checkServerIdentity(target.host, stream.getPeerCertificate());
    } catch { return false; }
  }

  return {
    async connect() {
      if (state !== 'new') throw unavailable();
      state = 'connecting';
      try {
        fixtureTarget(settings, kind);
        await client.connect();
        if (!verifiedSocket()) throw unavailable();
        const { rows } = await client.query(`SELECT pg_catalog.pg_backend_pid() AS pid,
          pg_catalog.current_database()='nexa_qa_bootstrap' AS db,
          session_user::text AS login, current_user::text AS effective,
          pg_catalog.current_setting('default_transaction_read_only')='on' AS read_only,
          COALESCE((SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_catalog.pg_backend_pid()),false) AS tls`);
        const row = rows[0];
        if (rows.length !== 1 || !Number.isInteger(row?.pid) || row.db !== true ||
            row.login !== target.role || row.effective !== target.role ||
            row.read_only !== true || row.tls !== true || !verifiedSocket()) throw unavailable();
        pid = row.pid;
        state = 'connected';
      } catch {
        state = 'failed';
        throw unavailable();
      }
    },
    verifiedTls() { return state === 'connected' && verifiedSocket(); },
    async query(sql) {
      if (state !== 'connected' || !verifiedSocket()) throw unavailable();
      // Exact protocol allowlist. ROLLBACK remains available after metadata
      // failure; no routine calls, arbitrary SELECTs, writes, or retries.
      if (sql === BEGIN && phase === 'initial') phase = 'begin';
      else if (sql === metadataSql && phase === 'begin') phase = 'metadata';
      else if (sql === ROLLBACK && (phase === 'begin' || phase === 'metadata')) phase = 'rollback';
      else throw unavailable();
      try {
        const session = await client.query('SELECT pg_catalog.pg_backend_pid() AS pid');
        if (session.rows.length !== 1 || session.rows[0]?.pid !== pid || !verifiedSocket()) throw unavailable();
        const result = await client.query(sql);
        if (!verifiedSocket()) throw unavailable();
        return { rows: result.rows };
      } catch { throw unavailable(); }
    },
    async end() {
      if (state === 'closed') return;
      const stream = client.connection.stream;
      // Force termination of a failed or incomplete handshake before waiting
      // for pg's normal close. Never report success if its end promise fails.
      if (state === 'failed' || state === 'connecting') stream?.destroy();
      try {
        await client.end();
        if (stream && !stream.destroyed) stream.destroy();
        state = 'closed';
      } catch {
        stream?.destroy();
        throw unavailable();
      }
    },
  };
}

module.exports = { createDisposableInfDatabaseProbe };
