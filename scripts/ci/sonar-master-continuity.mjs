// Dormant design model only. No workflow entry point, I/O, credentials or scanner.
const repository = 'ValentinGanchevA1/general';
const repositoryId = 1238636759;
const masterRef = 'refs/heads/master';

function isRevision(value) {
  return typeof value === 'string' && value.length === 40
    && /^[a-f0-9]+$/u.test(value) && value !== '0'.repeat(40);
}

function isId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isMasterContext(context) {
  return context?.eventName === 'push'
    && context.repository === repository
    && context.repositoryId === repositoryId
    && context.ref === masterRef
    && isRevision(context.sha)
    && isId(context.runId);
}

function isMasterPush(event, sha) {
  return event?.repository?.full_name === repository
    && event.repository.id === repositoryId
    && event.repository.default_branch === 'master'
    && event.ref === masterRef
    && event.created === false
    && event.deleted === false
    && event.forced === false
    && isRevision(event.before)
    && event.before !== sha
    && event.after === sha
    && event.head_commit?.id === sha;
}

// A candidate is not an authorization to run. The actual workflow remains disabled.
export function masterCandidate(context, event) {
  if (!isMasterContext(context) || !isMasterPush(event, context.sha)) {
    return null;
  }
  return {
    revision: context.sha,
    runId: context.runId,
    branch: 'master',
    contextName: 'nexus-sonar-context-' + context.sha,
    lcovName: 'nexus-sonar-preflight-lcov-' + context.sha,
  };
}

function isDigest(value) {
  return typeof value === 'string' && value.length === 71
    && /^sha256:[a-f0-9]+$/u.test(value);
}

function matchesArtifact(artifact, candidate, name) {
  const run = artifact?.workflow_run;
  return artifact?.name === name
    && isId(artifact.id)
    && artifact.expired === false
    && isDigest(artifact.digest)
    && run?.id === candidate.runId
    && run.repository_id === repositoryId
    && run.head_repository_id === repositoryId
    && run.head_branch === candidate.branch
    && run.head_sha === candidate.revision;
}

// Identity metadata only: real download/digest verification is still mandatory.
export function matchesMasterEvidence(candidate, evidence) {
  if (!candidate || !evidence) {
    return false;
  }
  return evidence.checkoutSha === candidate.revision
    && evidence.currentMasterSha === candidate.revision
    && matchesArtifact(evidence.context, candidate, candidate.contextName)
    && matchesArtifact(evidence.lcov, candidate, candidate.lcovName)
    && evidence.context.id !== evidence.lcov.id;
}
