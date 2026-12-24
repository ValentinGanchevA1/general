'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { validateProviderEvidence } = require('./gate-2-3e-provider-preflight.cjs');

const allReviewed = {
  stagingTargetMatchesInventory: true,
  verifiedTlsPolicyReviewed: true,
  poolerModeReviewed: true,
  dataApiExposedSchemasReviewed: true,
  anonymousAndAuthenticatedAclReviewed: true,
  defaultPrivilegesAndRlsReviewed: true,
  workerCredentialBoundariesReviewed: true,
};

test('offline review cannot approve live verification or authorize any remote action', () => {
  assert.deepEqual(validateProviderEvidence(allReviewed), {
    status: 'OFFLINE_REVIEW_RECORDED',
    pending: [],
    liveProviderVerification: 'PENDING',
    remoteActionsAuthorized: false,
  });
});

test('missing, malformed and non-boolean evidence fails closed', () => {
  for (const payload of [null, [], {}, { ...allReviewed, verifiedTlsPolicyReviewed: 'true' }]) {
    assert.equal(validateProviderEvidence(payload).status, 'BLOCKED');
  }
});

test('CLI rejects a payload containing extra fields and redacts its values', () => {
  const result = spawnSync(process.execPath, [join(__dirname, 'gate-2-3e-provider-preflight.cjs')], {
    input: JSON.stringify({ ...allReviewed, extra: 'sensitive-fixture' }), encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout.includes('sensitive-fixture'), false);
  assert.equal(JSON.parse(result.stdout).remoteActionsAuthorized, false);
});
