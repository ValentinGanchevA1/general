// Dormant decision model. Inputs are normalized trusted observations, not raw API schemas.
// No network, persistence, token, scanner execution or authorization to resubmit.
import { masterCandidate } from './sonar-master-continuity.mjs';

const PROJECT = 'ValentinGanchevA1_general';
const BRANCH = 'master';

function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128
    && /^[A-Za-z0-9_-]+$/u.test(value);
}

function decision(status, reason) {
  return { status, reason };
}

function matchesReceipt(candidate, attempt, receipt) {
  return receipt?.project === PROJECT && receipt.branch === BRANCH
    && receipt.revision === candidate.revision && receipt.runId === candidate.runId
    && receipt.runAttempt === attempt && validId(receipt.taskId);
}

function matchesTask(receipt, task) {
  return task?.id === receipt.taskId && task.project === PROJECT
    && task.branch === BRANCH && task.type === 'REPORT';
}

function matchesAnalysis(candidate, task, analysis) {
  return validId(task.analysisId) && analysis?.id === task.analysisId
    && analysis.project === PROJECT && analysis.branch === BRANCH
    && analysis.revision === candidate.revision;
}

function terminalAnalysisDecision(candidate, task, observation) {
  if (!matchesAnalysis(candidate, task, observation.analysis)) {
    return decision('RECOVERY_REQUIRED', 'ANALYSIS_IDENTITY_UNVERIFIED');
  }
  if (observation.currentMasterSha !== candidate.revision
      || observation.latestMasterAnalysisId !== task.analysisId) {
    return decision('BLOCKED', 'STALE_OR_SUPERSEDED_ANALYSIS');
  }
  const gate = observation.gate;
  if (gate?.analysisId !== task.analysisId) {
    return decision('RECOVERY_REQUIRED', 'QUALITY_GATE_IDENTITY_UNVERIFIED');
  }
  if (gate.status === 'ERROR') return decision('BLOCKED', 'QUALITY_GATE_FAILED');
  if (gate.status !== 'OK') return decision('RECOVERY_REQUIRED', 'QUALITY_GATE_UNVERIFIED');
  return decision('ANALYSIS_RECONCILED_FOR_REVIEW', 'EXACT_REVISION_GATE_OK');
}

/**
 * Caller must persist submission intent before network submission, associate the receipt
 * with that intent, authenticate provider observations and bind gate response to the
 * analysis-specific request. Timeout is supplied by the caller's trusted deadline.
 * A success result is not an LCOV import proof or permission to submit another analysis.
 */
export function reconcileMasterAnalysis(input) {
  const candidate = masterCandidate(input?.context, input?.event);
  const attempt = input?.context?.runAttempt;
  if (!candidate || !Number.isSafeInteger(attempt) || attempt <= 0) {
    return decision('BLOCKED', 'INVALID_CANDIDATE');
  }
  if (!matchesReceipt(candidate, attempt, input.receipt)) {
    return decision('RECOVERY_REQUIRED', 'SUBMISSION_RECEIPT_UNVERIFIED');
  }
  const observation = input.observation;
  if (typeof observation?.timedOut !== 'boolean'
      || !matchesTask(input.receipt, observation.task)) {
    return decision('RECOVERY_REQUIRED', 'TASK_IDENTITY_UNVERIFIED');
  }
  const task = observation.task;
  switch (task.status) {
    case 'PENDING':
    case 'IN_PROGRESS':
      return observation.timedOut
        ? decision('RECOVERY_REQUIRED', 'TASK_NOT_TERMINAL_AT_DEADLINE')
        : decision('WAIT', 'TASK_NOT_TERMINAL');
    case 'FAILED':
    case 'CANCELED':
      return decision('BLOCKED', 'TASK_TERMINAL_UNSUCCESSFUL');
    case 'SUCCESS':
      return terminalAnalysisDecision(candidate, task, observation);
    default:
      return decision('RECOVERY_REQUIRED', 'UNKNOWN_TASK_STATUS');
  }
}
