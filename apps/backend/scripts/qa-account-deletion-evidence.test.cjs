'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reconcileDeletionEvidence } = require('./qa-account-deletion-evidence.cjs');

const runtime = { directRuntimeDeletionDenied: true };
const cleanup = {
  applicationOutboxRecovery: true, exclusiveClaims: true, staleTokenDenied: true,
  retryDelay: true, exhaustedCrashReaped: true, enqueueRollbackAndDedup: true,
  cleanupRoleDirectAccessDenied: true, liveAccountClaimAndFinishDenied: true,
};
const deletion = {
  atomicDeletionCapabilityAcl: true, credentialMismatchPreservedAccount: true,
  restrictedNoLoginOwnerVerified: true, unactivatedCapabilityDenied: true,
  httpSocketTestsPassed: true, accountTransactionRollbackVerified: true,
  intermediateQueueRollbackVerified: true, committedCleanupJobVerified: true,
  directWorkerOperationsDenied: 10, gate: '2.3D',
  disposition: 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',
};

test('reconciles successful disposable evidence without authorizing any remote action', () => {
  assert.deepEqual(reconcileDeletionEvidence(runtime, cleanup, deletion), {
    accountDeletionPermissionConflict: 'DISPOSABLE_CAPABILITY_VERIFIED',
    directRuntimeDeletionDenied: true, directWorkerOperationsDenied: 10,
    restrictedNoLoginOwnerVerified: true, atomicDeletionAndRollbackVerified: true,
    liveAccountCleanupGuardVerified: true, outboxRecoveryVerified: true,
    managedRuntimeAttestation: 'UNVERIFIED', remoteAuthorization: false,
    stg05: 'NO_GO', disposition: 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',
  });
});

for (const [index, fixture] of [runtime, cleanup, deletion].entries()) {
  for (const key of Object.keys(fixture)) {
    test('rejects missing evidence: ' + key, () => {
      const args = [runtime, cleanup, deletion].map(value => ({ ...value }));
      delete args[index][key];
      assert.throws(() => reconcileDeletionEvidence(...args), { code: 'ERR_ASSERTION' });
    });
    test('rejects invalid evidence: ' + key, () => {
      const args = [runtime, cleanup, deletion].map(value => ({ ...value }));
      args[index][key] = false;
      assert.throws(() => reconcileDeletionEvidence(...args), { code: 'ERR_ASSERTION' });
    });
  }
}
test('rejects skipped phases and incomplete worker denial count', () => {
  assert.throws(() => reconcileDeletionEvidence(runtime, undefined, deletion));
  assert.throws(() => reconcileDeletionEvidence(runtime, cleanup, undefined));
  assert.throws(() => reconcileDeletionEvidence(runtime, cleanup, {...deletion,directWorkerOperationsDenied:9}));
});
