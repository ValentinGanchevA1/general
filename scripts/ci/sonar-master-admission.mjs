// Credential-free master evidence admission. No network, OIDC or scanner execution.
// Invoke from a dedicated evidence directory with trusted event/metadata JSON on stdin.
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { masterCandidate, matchesMasterEvidence } from './sonar-master-continuity.mjs';

const MiB = 1024 * 1024;
const files = [
  ['lcov.zip', 'lcovArchive', 64 * MiB],
  ['context.zip', 'contextArchive', 256 * MiB],
  ['backend/coverage/lcov.sonar.info', 'backend', 64 * MiB],
  ['mobile/coverage/lcov.sonar.info', 'mobile', 64 * MiB],
  ['nexus-sonar-context.tar.gz', 'context', 256 * MiB],
];

function isSha256(value) {
  return typeof value === 'string' && value.length === 64 && /^[a-f0-9]+$/u.test(value);
}

async function hashEvidenceFile(root, relative, limit) {
  const filename = path.join(root, relative);
  if (realpathSync(filename) !== filename) throw new Error('symlink evidence path');
  const stat = statSync(filename);
  if (!stat.isFile() || stat.size === 0 || stat.size > limit) throw new Error('invalid evidence size/type');
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(filename)) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error('evidence size exceeded');
    hash.update(chunk);
  }
  if (bytes !== stat.size) throw new Error('evidence size changed');
  return hash.digest('hex');
}

function blocked(reason) {
  return { status: 'BLOCKED', reason };
}

function expectedDigests(evidence, producer) {
  return {
    lcovArchive: evidence.lcov.digest.slice(7),
    contextArchive: evidence.context.digest.slice(7),
    backend: producer?.backend,
    mobile: producer?.mobile,
    context: producer?.context,
  };
}

async function verifyFiles(root, expected) {
  const directory = realpathSync(root);
  for (const [relative, key, limit] of files) {
    if (await hashEvidenceFile(directory, relative, limit) !== expected[key]) return false;
  }
  return true;
}

/**
 * This admission decision only verifies supplied identity metadata and local bytes.
 * Caller must obtain metadata/digests from the trusted run and current remote tip.
 * It neither authenticates the inputs nor authorizes a live scan.
 */
export async function masterEvidenceAdmission(input, root) {
  const candidate = masterCandidate(input?.context, input?.event);
  const runAttempt = input?.context?.runAttempt;
  if (!candidate || !Number.isSafeInteger(runAttempt) || runAttempt <= 0) return blocked('EVENT_IDENTITY');
  if (!matchesMasterEvidence(candidate, input.evidence)) return blocked('REVISION_OR_ARTIFACT_IDENTITY');
  // Snapshot the exact five expected values before any asynchronous file reads.
  const expected = Object.freeze(expectedDigests(input.evidence, input.producerDigests));
  if (!Object.values(expected).every(isSha256)) return blocked('INVALID_PRODUCER_DIGEST');
  try {
    if (!(await verifyFiles(root, expected))) return blocked('CONTENT_DIGEST_MISMATCH');
  } catch {
    return blocked('EVIDENCE_UNAVAILABLE_OR_UNSAFE');
  }
  // All five local files were compared to this same snapshot. This is a
  // trusted-caller evidence contract, not provider authentication or a scan permit.
  return Object.freeze({
    status: 'EVIDENCE_READY_FOR_REVIEW',
    revision: candidate.revision,
    runId: candidate.runId,
    runAttempt,
    verifiedFiles: files.length,
    digests: expected,
  });
}

async function main() {
  let decision;
  try {
    if (process.argv.length !== 2) throw new Error('unexpected arguments');
    const input = JSON.parse(readFileSync(0, 'utf8'));
    decision = await masterEvidenceAdmission(input, process.cwd());
  } catch {
    decision = blocked('INVALID_INPUT');
  }
  console.log(JSON.stringify(decision));
  if (decision.status !== 'EVIDENCE_READY_FOR_REVIEW') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
