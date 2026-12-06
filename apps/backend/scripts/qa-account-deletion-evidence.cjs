'use strict';

const assert = require('node:assert/strict');

const cleanupChecks = [
  'applicationOutboxRecovery', 'exclusiveClaims', 'staleTokenDenied',
  'retryDelay', 'exhaustedCrashReaped', 'enqueueRollbackAndDedup',
  'cleanupRoleDirectAccessDenied', 'liveAccountClaimAndFinishDenied',
];
const deletionChecks = [
  'atomicDeletionCapabilityAcl', 'credentialMismatchPreservedAccount',
  'restrictedNoLoginOwnerVerified', 'unactivatedCapabilityDenied',
  'httpSocketTestsPassed', 'accountTransactionRollbackVerified',
  'intermediateQueueRollbackVerified', 'committedCleanupJobVerified',
];

function requireChecks(evidence, keys) {
  for (const key of keys) {
    assert.equal(evidence?.[key], true, 'Missing disposable deletion evidence: ' + key);
  }
}

// Only called after the guarded disposable rehearsal completes. A missing,
// failed or skipped assertion must not yield a successful disposition.
function reconcileDeletionEvidence(runtime, cleanup, deletion) {
  requireChecks(runtime, ['directRuntimeDeletionDenied']);
  requireChecks(cleanup, cleanupChecks);
  requireChecks(deletion, deletionChecks);
  assert.equal(deletion.directWorkerOperationsDenied, 10);
  assert.equal(deletion.gate, '2.3D');
  assert.equal(deletion.disposition, 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION');
  return {
    accountDeletionPermissionConflict: 'DISPOSABLE_CAPABILITY_VERIFIED',
    directRuntimeDeletionDenied: true,
    directWorkerOperationsDenied: deletion.directWorkerOperationsDenied,
    restrictedNoLoginOwnerVerified: deletion.restrictedNoLoginOwnerVerified,
    atomicDeletionAndRollbackVerified: deletion.accountTransactionRollbackVerified && deletion.committedCleanupJobVerified,
    liveAccountCleanupGuardVerified: cleanup.liveAccountClaimAndFinishDenied,
    outboxRecoveryVerified: cleanup.applicationOutboxRecovery,
    managedRuntimeAttestation: 'UNVERIFIED',
    remoteAuthorization: false,
    stg05: 'NO_GO',
    disposition: 'DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION',
  };
}

module.exports = { reconcileDeletionEvidence };
