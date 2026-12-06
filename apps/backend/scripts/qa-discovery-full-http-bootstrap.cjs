'use strict';
const { Client } = require('pg');
const { run } = require('./migrate.js');
const assert = require('node:assert/strict');

async function main() {
  const raw = process.env.DISCOVERY_FULL_HTTP_DATABASE_URL;
  const url = new URL(raw || 'invalid:');
  assert.equal(process.env.DISCOVERY_FULL_SCHEMA_ACK_DISPOSABLE, 'YES');
  assert.equal(process.env.DISCOVERY_FULL_HTTP_ACK_DISPOSABLE, 'YES');
  assert.equal(url.protocol, 'postgresql:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '5432');
  assert.equal(url.username, 'nexa_qa');
  assert.equal(url.pathname, '/nexa_discovery_bench');
  assert.equal(url.search + url.hash, '');
  const bootstrap = new URL(url);
  bootstrap.pathname = '/nexa_qa_bootstrap';
  const admin = new Client({ connectionString: bootstrap.toString() });
  try {
    await admin.connect();
    const { rows: [identity] } = await admin.query("SELECT current_database() AS db, current_user AS role, current_setting('server_version_num')::integer AS version");
    assert.equal(identity.db, 'nexa_qa_bootstrap');
    assert.equal(identity.role, 'nexa_qa');
    assert.equal(Math.floor(identity.version / 10000), 17);
    await admin.query('CREATE DATABASE nexa_discovery_bench TEMPLATE template0');
  } finally { await admin.end(); }
  const client = new Client({ connectionString: raw });
  try {
    await client.connect();
    await client.query('CREATE SCHEMA extensions; CREATE EXTENSION postgis WITH SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions; CREATE EXTENSION citext WITH SCHEMA extensions; ALTER DATABASE nexa_discovery_bench SET search_path TO public, extensions, pg_catalog; SET search_path TO public, extensions, pg_catalog');
    await run(client);
    const { rows } = await client.query('SELECT filename FROM public.schema_migrations ORDER BY filename');
    const expected = require('node:fs').readdirSync(require('node:path').join(__dirname, '../migrations')).filter(name => name.endsWith('.sql')).sort();
    assert.equal(expected.length, 74);
    assert.deepEqual(rows.map(row => row.filename), expected);
    console.log('DISCOVERY_DISPOSABLE_SCHEMA_READY: 74 exact migrations');
  } finally { await client.end(); }
}
main().catch(() => { console.error('Disposable Discovery bootstrap failed (details redacted)'); process.exitCode = 1; });
