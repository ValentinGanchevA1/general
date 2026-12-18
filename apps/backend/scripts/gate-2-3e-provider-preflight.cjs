'use strict';

const { readFileSync } = require('node:fs');

const required = [
  'stagingTargetMatchesInventory',
  'verifiedTlsPolicyReviewed',
  'poolerModeReviewed',
  'dataApiExposedSchemasReviewed',
  'anonymousAndAuthenticatedAclReviewed',
  'defaultPrivilegesAndRlsReviewed',
  'workerCredentialBoundariesReviewed',
];

function validateProviderEvidence(evidence) {
  const valid = evidence !== null && typeof evidence === 'object' && !Array.isArray(evidence)
    && Object.keys(evidence).every(key => required.includes(key));
  const pending = required.filter(key => !valid || evidence[key] !== true);
  return {
    status: pending.length === 0 ? 'OFFLINE_REVIEW_RECORDED' : 'BLOCKED',
    pending,
    liveProviderVerification: 'PENDING',
    remoteActionsAuthorized: false,
  };
}

if (require.main === module) {
  let evidence;
  try {
    evidence = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    // Invalid evidence produces only the fixed, redacted failure output.
  }
  const result = validateProviderEvidence(evidence);
  process.stdout.write(JSON.stringify(result) + '\n');
  if (result.status === 'BLOCKED') process.exitCode = 1;
}

module.exports = { validateProviderEvidence };
