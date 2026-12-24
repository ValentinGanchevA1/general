// Dormant local reference journal. Never use ephemeral runner storage for cross-run recovery.
// Requires a pre-provisioned, exclusively controlled persistent POSIX directory and trusted ancestors.
// No network, scanner, token, automatic retry, deletion, or generation rollover.
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { masterCandidate } from './sonar-master-continuity.mjs';
import { reconcileMasterAnalysis } from './sonar-master-reconciliation.mjs';

const PROJECT = 'ValentinGanchevA1_general';
const BRANCH = 'master';
const INTENT = 'submission-intent.json';
const RECEIPT = 'submission-receipt.json';
const MAX_BYTES = 4096;
const DIGEST_KEYS = ['lcovArchive', 'contextArchive', 'backend', 'mobile', 'context'];

function decision(status, reason) {
  return { status, reason };
}

function recovery(reason) {
  return decision('RECOVERY_REQUIRED', reason);
}

function exactKeys(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function positiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function validRevision(value) {
  return typeof value === 'string' && value.length === 40 && /^[a-f0-9]+$/u.test(value) && value !== '0'.repeat(40);
}

function validDigests(value) {
  return exactKeys(value, DIGEST_KEYS) && DIGEST_KEYS.every(key =>
    typeof value[key] === 'string' && value[key].length === 64 && /^[a-f0-9]+$/u.test(value[key]));
}

function validBinding(value) {
  return value?.schema === 1 && value.project === PROJECT && value.branch === BRANCH
    && validRevision(value.revision) && positiveId(value.runId) && positiveId(value.runAttempt);
}

const BINDING_KEYS = ['schema', 'project', 'branch', 'revision', 'runId', 'runAttempt'];

function validIntent(value) {
  return exactKeys(value, [...BINDING_KEYS, 'digests']) && validBinding(value) && validDigests(value.digests);
}

function validReceipt(value, intent) {
  return exactKeys(value, [...BINDING_KEYS, 'taskId']) && validBinding(value)
    && BINDING_KEYS.every(key => value[key] === intent[key])
    && typeof value.taskId === 'string' && value.taskId.length > 0 && value.taskId.length <= 128
    && !/[^A-Za-z0-9_-]/u.test(value.taskId);
}

function binding(candidate, attempt) {
  return { schema: 1, project: PROJECT, branch: BRANCH, revision: candidate.revision,
    runId: candidate.runId, runAttempt: attempt };
}

function checkedDirectory(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || realpathSync(root) !== root
      || typeof process.getuid !== 'function') throw new Error('unsafe journal directory');
  const stat = lstatSync(root);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700) {
    throw new Error('unsafe journal directory');
  }
  return root;
}

function readRecord(root, name) {
  let fd;
  try {
    fd = openSync(path.join(root, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid()
        || (stat.mode & 0o777) !== 0o600 || stat.size < 1 || stat.size > MAX_BYTES) {
      throw new Error('unsafe journal record');
    }
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    if (offset !== stat.size || fstatSync(fd).size !== stat.size) throw new Error('unstable journal record');
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset)));
    if (value === null) throw new Error('invalid journal record');
    return value;
  } finally {
    closeSync(fd);
  }
}

// Exclusive create is the single-generation interlock. A partial write is deliberately
// never removed: it makes later inspection fail closed until an owner reviews recovery.
function writeRecord(root, name, value) {
  const fd = openSync(path.join(root, name),
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value) + '\n', 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  const directoryFd = openSync(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    fsyncSync(directoryFd);
  } finally {
    closeSync(directoryFd);
  }
}

export function inspectMasterJournal(root) {
  try {
    const directory = checkedDirectory(root);
    const intent = readRecord(directory, INTENT);
    const receipt = readRecord(directory, RECEIPT);
    if (intent === null && receipt === null) return decision('EMPTY_FOR_REVIEW', 'NO_RECORDS');
    if (!validIntent(intent)) return recovery('INTENT_INVALID_OR_MISSING');
    if (receipt === null) return { ...recovery('RECEIPT_MISSING'), intent };
    if (!validReceipt(receipt, intent)) return recovery('RECEIPT_INVALID_OR_FOREIGN');
    return { ...decision('RECEIPT_RECORDED_FOR_REVIEW', 'BOUND_TASK_RECEIPT'), intent, receipt };
  } catch {
    return recovery('JOURNAL_UNAVAILABLE_OR_UNSAFE');
  }
}

// Trusted caller must supply independently admitted evidence and its five digests.
// Recording intent is NOT permission to send a network request.
export function recordMasterIntent(root, input) {
  const candidate = masterCandidate(input?.context, input?.event);
  const attempt = input?.context?.runAttempt;
  const admission = input?.admission;
  if (!candidate || !positiveId(attempt) || !validDigests(input?.digests)
      || admission?.status !== 'EVIDENCE_READY_FOR_REVIEW' || admission.revision !== candidate.revision
      || admission.runId !== candidate.runId || admission.runAttempt !== attempt
      || admission.verifiedFiles !== DIGEST_KEYS.length || !validDigests(admission.digests)) {
    return decision('BLOCKED', 'INVALID_INTENT_INPUT');
  }
  const admittedDigests = Object.fromEntries(DIGEST_KEYS.map(key => [key, admission.digests[key]]));
  if (!validDigests(admittedDigests) || !DIGEST_KEYS.every(key => input.digests[key] === admittedDigests[key])) {
    return decision('BLOCKED', 'ADMITTED_DIGEST_MISMATCH');
  }
  if (inspectMasterJournal(root).status !== 'EMPTY_FOR_REVIEW') return recovery('JOURNAL_NOT_EMPTY');
  try {
    // Persist the admitted snapshot, not an independently supplied digest map.
    const intent = { ...binding(candidate, attempt), digests: admittedDigests };
    writeRecord(checkedDirectory(root), INTENT, intent);
    return decision('INTENT_RECORDED_FOR_REVIEW', 'DURABLE_LOCAL_INTENT');
  } catch {
    return recovery('INTENT_WRITE_UNCERTAIN');
  }
}

// The receipt must originate from the trusted scanner submission associated with the intent;
// this reference journal validates identity but does not authenticate provider data.
export function recordMasterReceipt(root, receipt) {
  const current = inspectMasterJournal(root);
  if (current.reason !== 'RECEIPT_MISSING') return recovery('NO_UNRESOLVED_INTENT');
  if (!exactKeys(receipt, [...BINDING_KEYS.filter(key => key !== 'schema'), 'taskId'])) {
    return recovery('RECEIPT_INVALID_OR_FOREIGN');
  }
  const value = { ...receipt, schema: 1 };
  if (!validReceipt(value, current.intent)) return recovery('RECEIPT_INVALID_OR_FOREIGN');
  try {
    writeRecord(checkedDirectory(root), RECEIPT, value);
    return decision('RECEIPT_RECORDED_FOR_REVIEW', 'DURABLE_LOCAL_RECEIPT');
  } catch {
    return recovery('RECEIPT_WRITE_UNCERTAIN');
  }
}

// Reconciliation reads only the stored receipt, never a caller-supplied replacement.
// Even a successful review does not clear the journal or authorize another submission.
export function reviewMasterJournal(root, input) {
  const current = inspectMasterJournal(root);
  if (current.status !== 'RECEIPT_RECORDED_FOR_REVIEW') return recovery('BOUND_RECEIPT_UNAVAILABLE');
  const candidate = masterCandidate(input?.context, input?.event);
  if (!candidate || candidate.revision !== current.intent.revision
      || candidate.runId !== current.intent.runId || input.context.runAttempt !== current.intent.runAttempt) {
    return decision('BLOCKED', 'JOURNAL_CANDIDATE_MISMATCH');
  }
  return reconcileMasterAnalysis({ context: input.context, event: input.event,
    receipt: current.receipt, observation: input.observation });
}
