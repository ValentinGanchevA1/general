// Dormant evidence integration. The caller supplies raw ZIPs in an isolated directory.
// No archive download, scanner invocation, OIDC or active event routing.
import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireMasterMetadata } from './sonar-master-metadata.mjs';
import { masterEvidenceAdmission } from './sonar-master-admission.mjs';

const extractor = fileURLToPath(new URL('./sonar_master_evidence_zip.py', import.meta.url));

function blocked(reason) {
  return { status: 'BLOCKED', reason };
}

function extractEvidence(root, metadata) {
  const digestInput = {
    lcovArchive: metadata.evidence.lcov.digest.slice(7),
    contextArchive: metadata.evidence.context.digest.slice(7),
    ...metadata.producerDigests,
  };
  const result = spawnSync('/usr/bin/python3', ['-I', '-B', extractor], {
    cwd: root,
    env: {},
    input: JSON.stringify(digestInput),
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 8192,
    shell: false,
  });
  if (result.error || result.status !== 0 || result.signal) return null;
  const output = JSON.parse(result.stdout);
  if (output.status !== 'EXTRACTED_FOR_REVIEW' || output.verified_files !== 5
      || typeof output.directory !== 'string'
      || !/^master-evidence-[a-z0-9_]{8}$/u.test(output.directory)) return null;
  const directory = path.join(root, output.directory);
  if (realpathSync(directory) !== directory || !lstatSync(directory).isDirectory()) return null;
  return directory;
}

/**
 * Caller must provide trusted current-attempt needs outputs and a dedicated private
 * raw archive directory. It must discard the entire directory on failure or timeout.
 * Only returns a reviewable staging directory, never authorizes scanner submission.
 */
export async function prepareMasterEvidence(input, token, rawRoot, fetcher = fetch) {
  const initial = await acquireMasterMetadata(input, token, fetcher);
  if (initial.status !== 'METADATA_READY_FOR_REVIEW') return initial;

  let directory;
  let admitted = false;
  try {
    const root = realpathSync(rawRoot);
    if (!lstatSync(root).isDirectory()) return blocked('INVALID_EVIDENCE_ROOT');
    directory = extractEvidence(root, initial);
    if (!directory) return blocked('ZIP_VERIFICATION_FAILED');

    // Re-fetch trusted identity and the remote tip after potentially slow extraction.
    const fresh = await acquireMasterMetadata(input, token, fetcher);
    if (fresh.status !== 'METADATA_READY_FOR_REVIEW') return fresh;
    const decision = await masterEvidenceAdmission({
      context: input.context, event: input.event, evidence: fresh.evidence,
      producerDigests: fresh.producerDigests,
    }, directory);
    if (decision.status !== 'EVIDENCE_READY_FOR_REVIEW') return decision;
    admitted = true;
    return { ...decision, directory };
  } catch {
    return blocked('EVIDENCE_INTEGRATION_FAILED');
  } finally {
    if (directory && !admitted) rmSync(directory, { recursive: true, force: true });
  }
}
