'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function verifyFixture(client, role) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.NEXUS_DISPOSABLE_ROLE_REHEARSAL, '1');
  assert.equal(client.connectionParameters.host, '127.0.0.1');
  assert.equal(client.connectionParameters.port, 5432);
  const { rows: [row] } = await client.query(
    'SELECT current_database() AS db, current_user::text AS effective, session_user::text AS login');
  assert.deepEqual(row, { db:'nexa_qa_bootstrap', effective:role, login:role });
}

async function fixtureUser(runtime) {
  const email = 'qa-'+randomUUID()+'@example.invalid';
  const {rows:[row]} = await runtime.query(
    "INSERT INTO public.users(email,password_hash,display_name,visibility,date_of_birth) VALUES ($1,'qa-fixture','QA','private','1990-01-01') RETURNING id,email",[email]);
  return row;
}

async function assertDenied(runtime, statements) {
  for (const sql of statements) await assert.rejects(runtime.query(sql), {code:'42501'});
}

async function assertApiIsolation(owner, relations) {
  const {rows:[acl]}=await owner.query(`
    SELECT count(*)::int AS unexpected FROM pg_roles r CROSS JOIN pg_class c
    WHERE r.rolname IN ('anon','authenticated','service_role')
      AND c.relnamespace='public'::regnamespace
      AND c.relname::text = ANY($1::text[])
      AND (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))`,[relations]);
  assert.equal(acl.unexpected,0);
}

async function withRollback(runtime, work) {
  await runtime.query('BEGIN');
  try { await work(); } finally { await runtime.query('ROLLBACK'); }
}
module.exports={verifyFixture,fixtureUser,assertDenied,assertApiIsolation,withRollback};
