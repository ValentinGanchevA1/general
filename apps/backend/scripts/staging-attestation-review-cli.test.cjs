'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const entry = join(__dirname, '../dist/attestation-review/staging-attestation-review-cli.js');
const host = 'db.dvpgvchvackudnjyosag.supabase.co';
const flag = '--review-inf-staging-only';
const env = {
  RENDER_SERVICE_ID: 'srv-dc3ccde8bjmc73f9jieg',
  NEXUS_ATTEST_DB_HOST: host,
  DATABASE_URL: 'postgresql://nexus_staging_api_login:synthetic-api@' + host + '/postgres',
  ACCOUNT_DELETION_DATABASE_URL: 'postgresql://nexus_staging_deletion_worker:synthetic-deletion@' + host + '/postgres',
  ACCOUNT_CLEANUP_DATABASE_URL: 'postgresql://nexus_staging_cleanup_worker:synthetic-cleanup@' + host + '/postgres',
  ACCOUNT_DELETION_REQUIRE_WORKER: 'true', ACCOUNT_CLEANUP_ENABLED: 'true',
  NEXUS_ATTEST_REDIS_HOST: 'fixture-staging.upstash.io',
  NEXUS_ATTEST_PRODUCTION_REDIS_HOST: 'fixture-production.upstash.io',
  REDIS_URL: 'rediss://default:synthetic-redis@fixture-staging.upstash.io:6379/0',
};
function invoke(args = [flag], override = {}) {
  // Synthetic values only. Do not inherit CI service or operator credentials.
  const child = spawnSync(process.execPath, [entry, ...args], {
    env: { ...env, ...override }, encoding: 'utf8', timeout: 5000,
  });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  assert.equal(child.status, 2);
  assert.equal(child.stderr, '');
  assert.doesNotMatch(child.stdout, /synthetic-|postgresql:|rediss:|upstash\.io|supabase\.co|BEGIN CERTIFICATE/);
  const report = JSON.parse(child.stdout);
  assert.equal(report.mode, 'OFFLINE_CONFIGURATION_REVIEW');
  assert.equal(report.contract, 'INF_DIRECT_TRANSACTION_V1');
  assert.equal(report.networkAuthorized, false);
  assert.equal(report.managedAttestationPerformed, false);
  assert.equal(report.releaseAuthorized, false);
  assert.equal(report.disposition, 'BLOCKED_PENDING_ATTESTATION');
  return report;
}

test('valid offline configuration produces review-only evidence and nonzero exit', () => {
  const report = invoke();
  assert.equal(report.invocationApproved, true);
  assert.equal(report.configurationReviewPassed, true);
  assert.equal(report.databaseTlsPolicyVerified, true);
  assert.ok(Object.values(report.runtime).every(Boolean));
  assert.ok(Object.values(report.workers).every(Boolean));
});
test('refuses missing, unknown, execution or extra arguments and CI invocations', () => {
  for (const args of [[], ['--reviewed-staging-workers-only'], ['--execute'], [flag, '--execute']]) {
    const report = invoke(args);
    assert.equal(report.invocationApproved, false);
    assert.equal(report.configurationReviewPassed, false);
  }
  for (const override of [{ CI: 'true' }, { GITHUB_ACTIONS: 'true' }, { CI: 'false' }]) {
    const report = invoke([flag], override);
    assert.equal(report.invocationApproved, false);
    assert.equal(report.configurationReviewPassed, false);
  }
});
test('rejects incorrect service, host, project, role, shared credentials or missing worker requirement', () => {
  for (const override of [
    { RENDER_SERVICE_ID: 'unapproved' },
    { NEXUS_ATTEST_DB_HOST: 'example.invalid' },
    { DATABASE_URL: env.DATABASE_URL.replace(host, 'example.invalid') },
    { ACCOUNT_DELETION_DATABASE_URL: env.ACCOUNT_DELETION_DATABASE_URL.replace('nexus_staging_deletion_worker', 'nexus_staging_api_login') },
    { ACCOUNT_CLEANUP_DATABASE_URL: env.ACCOUNT_CLEANUP_DATABASE_URL.replace('synthetic-cleanup', 'synthetic-api') },
    { ACCOUNT_DELETION_REQUIRE_WORKER: 'false' }, { ACCOUNT_CLEANUP_ENABLED: 'false' },
  ]) assert.equal(invoke([flag], override).configurationReviewPassed, false);
});
test('rejects Redis plaintext, shared production host and unexpected database index', () => {
  for (const override of [
    { REDIS_URL: env.REDIS_URL.replace('rediss:', 'redis:') },
    { NEXUS_ATTEST_PRODUCTION_REDIS_HOST: env.NEXUS_ATTEST_REDIS_HOST },
    { REDIS_URL: env.REDIS_URL.replace('/0', '/1') },
  ]) assert.equal(invoke([flag], override).configurationReviewPassed, false);
});
test('rejects unsafe database TLS mode, unexpected URL options and invalid CA', () => {
  for (const override of [
    { DATABASE_URL: env.DATABASE_URL + '?sslmode=disable' },
    { ACCOUNT_DELETION_DATABASE_URL: env.ACCOUNT_DELETION_DATABASE_URL + '?options=-c%20role=postgres' },
    { DATABASE_SSL_CA_PEM: 'invalid synthetic CA' },
  ]) assert.equal(invoke([flag], override).configurationReviewPassed, false);
});
