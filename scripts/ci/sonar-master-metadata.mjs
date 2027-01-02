// Dormant GitHub metadata adapter. Read-only REST; never requests Sonar/OIDC credentials.
// Only invoke from a separately reviewed master route with the job's scoped GitHub token.
import { masterCandidate, matchesMasterEvidence } from './sonar-master-continuity.mjs';

const API = 'https://api.github.com/repos/ValentinGanchevA1/general';
const REPOSITORY_ID = 1238636759;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const WORKFLOW_ID = 443047749;
const WORKFLOW_PATH = '.github/workflows/sonarcloud.yml';

function isId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function isDigest(value) {
  return typeof value === 'string' && value.length === 64 && /^[a-f0-9]+$/u.test(value);
}

function validProducer(producer) {
  return isId(producer?.lcovId) && isId(producer?.contextId)
    && producer.lcovId !== producer.contextId
    && ['lcovArchive', 'contextArchive', 'backend', 'mobile', 'context']
      .every(key => isDigest(producer[key]));
}

function matchesRun(run, candidate, attempt) {
  return run?.id === candidate.runId && run.run_attempt === attempt
    && run.repository?.id === REPOSITORY_ID && run.head_repository?.id === REPOSITORY_ID
    && run.event === 'push' && run.head_branch === 'master'
    && run.head_sha === candidate.revision && run.workflow_id === WORKFLOW_ID
    && run.path === WORKFLOW_PATH && run.status === 'in_progress';
}

async function boundedJson(response) {
  if (!response.ok || !response.body) throw new Error('metadata unavailable');
  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error('metadata too large');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

async function readMetadata(fetcher, suffix, token) {
  const response = await fetcher(API + suffix, {
    method: 'GET',
    redirect: 'error',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(10000),
  });
  return boundedJson(response);
}

function selectArtifacts(list, producer) {
  if (list?.total_count !== 2 || !Array.isArray(list.artifacts) || list.artifacts.length !== 2) {
    return null;
  }
  const lcov = list.artifacts.find(item => item?.id === producer.lcovId);
  const context = list.artifacts.find(item => item?.id === producer.contextId);
  if (lcov?.digest !== 'sha256:' + producer.lcovArchive
      || context?.digest !== 'sha256:' + producer.contextArchive) return null;
  return { lcov, context };
}

function blocked(reason) {
  return { status: 'BLOCKED', reason };
}

/**
 * The token must be supplied by the future reviewed job with contents/actions read.
 * Producer IDs and digests must come directly from needs outputs in the current attempt.
 * GitHub artifact metadata itself does not attest the run attempt.
 */
export async function acquireMasterMetadata(input, token, fetcher = fetch) {
  const candidate = masterCandidate(input?.context, input?.event);
  const producer = input?.producer;
  const attempt = input?.context?.runAttempt;
  if (!candidate || !isId(attempt) || !validProducer(producer)
      || input.checkoutSha !== candidate.revision) return blocked('INVALID_CANDIDATE');
  if (typeof token !== 'string' || !token || /[\s\u0000-\u0008\u000e-\u001f\u007f]/u.test(token)) {
    return blocked('INVALID_AUTH_INPUT');
  }
  try {
    const run = await readMetadata(fetcher, '/actions/runs/' + candidate.runId, token);
    if (!matchesRun(run, candidate, attempt)) return blocked('RUN_IDENTITY');
    const list = await readMetadata(fetcher, '/actions/runs/' + candidate.runId + '/artifacts?per_page=100', token);
    const artifacts = selectArtifacts(list, producer);
    if (!artifacts) return blocked('ARTIFACT_OUTPUT_MISMATCH');
    const tip = await readMetadata(fetcher, '/branches/master', token);
    const evidence = {
      checkoutSha: input.checkoutSha, currentMasterSha: tip?.name === 'master' ? tip.commit?.sha : null,
      ...artifacts,
    };
    if (!matchesMasterEvidence(candidate, evidence)) return blocked('REVISION_OR_ARTIFACT_IDENTITY');
    return {
      status: 'METADATA_READY_FOR_REVIEW', evidence,
      producerDigests: { backend: producer.backend, mobile: producer.mobile, context: producer.context },
    };
  } catch {
    // Do not surface response bodies, headers, token or upstream errors.
    return blocked('METADATA_UNAVAILABLE');
  }
}
