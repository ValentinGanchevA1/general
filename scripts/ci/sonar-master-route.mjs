// Dormant master routing entrypoint. No network, OIDC, scanner or workflow activation.
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { masterCandidate } from './sonar-master-continuity.mjs';

const MAX_EVENT_BYTES = 25 * 1024 * 1024;

function positiveId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d*$/u.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function resolveMasterRoute(env, event) {
  const context = {
    eventName: env.GITHUB_EVENT_NAME,
    repository: env.GITHUB_REPOSITORY,
    repositoryId: positiveId(env.GITHUB_REPOSITORY_ID),
    ref: env.GITHUB_REF,
    sha: env.GITHUB_SHA,
    runId: positiveId(env.GITHUB_RUN_ID),
  };
  const candidate = masterCandidate(context, event);
  const runAttempt = positiveId(env.GITHUB_RUN_ATTEMPT);
  if (!candidate || !runAttempt) return null;
  return { ...candidate, runAttempt };
}

function readRunnerEvent(filename) {
  if (typeof filename !== 'string' || !path.isAbsolute(filename)) throw new Error('invalid event path');
  const fd = openSync(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_EVENT_BYTES) throw new Error('invalid event file');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    if (offset !== stat.size) throw new Error('event file size changed');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset)));
  } finally {
    closeSync(fd);
  }
}

function main() {
  try {
    if (process.argv.length !== 2) throw new Error('unexpected arguments');
    const route = resolveMasterRoute(process.env, readRunnerEvent(process.env.GITHUB_EVENT_PATH));
    if (!route) throw new Error('invalid master event');
    // All values are fixed names, validated lowercase SHA or positive safe integers.
    // The future job may append this stdout to GITHUB_OUTPUT only on success.
    console.log([
      'revision=' + route.revision,
      'run-id=' + route.runId,
      'run-attempt=' + route.runAttempt,
      'context-name=' + route.contextName,
      'lcov-name=' + route.lcovName,
    ].join('\n'));
  } catch {
    // No event contents, credentials or filesystem paths are printed.
    console.error('MASTER_ROUTE_BLOCKED');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
