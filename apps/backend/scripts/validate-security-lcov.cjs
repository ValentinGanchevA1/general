'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const expected = [
  'src/modules/auth/access-token-epoch.ts',
  'src/modules/auth/recent-auth.ts',
  'src/modules/auth/jwt.strategy.ts',
  'src/modules/auth/password-reset.service.ts',
  'src/modules/auth/session-revocation-notifier.ts',
  'src/modules/users/users.service.ts',
  'src/realtime/ws-jwt.guard.ts',
  'src/realtime/realtime.gateway.ts',
  'src/modules/id-verification/gateways/id-verification.gateway.ts',
];

function validate(raw, backend, required = expected) {
  const found = new Set();
  const normalized = [];
  let total = 0, covered = 0;
  let record;
  const branches = { total: 0, covered: 0 };
  const functions = { total: 0, covered: 0 };
  const perFile = {};
  const fail = message => { throw new Error(message); };
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('SF:')) {
      if (record) fail('Unterminated LCOV record');
      const source = line.slice(3);
      const relative = path.relative(backend, path.resolve(backend, source)).split(path.sep).join('/');
      if (!required.includes(relative) || found.has(relative)) fail('Unexpected or duplicate source: ' + relative);
      if (!fs.statSync(path.join(backend, relative)).isFile()) fail('Missing source: ' + relative);
      record = { relative, lines: new Map(), branchHits: new Map(), functionNames: new Set(), functionHits: new Map(), lf: null, lh: null, brf: null, brh: null, fnf: null, fnh: null };
      normalized.push('SF:apps/backend/' + relative);
      continue;
    }
    if (line.startsWith('TN:') && !record) { normalized.push(line); continue; }
    if (!record) fail('LCOV data outside source record');
    if (line.startsWith('DA:')) {
      const match = /^DA:(\d+),(\d+)(?:,[^,]+)?$/.exec(line);
      if (!match) fail('Malformed DA');
      const number = Number(match[1]), hits = Number(match[2]);
      if (!Number.isSafeInteger(number) || number < 1 || !Number.isSafeInteger(hits) || record.lines.has(number)) fail('Invalid DA');
      record.lines.set(number, hits);
    } else if (line.startsWith('BRDA:')) {
      const match = /^BRDA:(\d+),(\d+),(\d+),(\d+|-)$/.exec(line);
      if (!match) fail('Malformed BRDA');
      const key = match.slice(1, 4).join(',');
      const hits = match[4] === '-' ? 0 : Number(match[4]);
      if (record.branchHits.has(key) || !Number.isSafeInteger(hits)) fail('Invalid BRDA');
      record.branchHits.set(key, hits);
    } else if (line.startsWith('FN:')) {
      const match = /^FN:\d+,(.+)$/.exec(line);
      if (!match || record.functionNames.has(match[1])) fail('Invalid FN');
      record.functionNames.add(match[1]);
    } else if (line.startsWith('FNDA:')) {
      const match = /^FNDA:(\d+),(.+)$/.exec(line);
      if (!match || !Number.isSafeInteger(Number(match[1])) || record.functionHits.has(match[2])) fail('Invalid FNDA');
      record.functionHits.set(match[2], Number(match[1]));
    } else if (/^(LF|LH|BRF|BRH|FNF|FNH):/.test(line)) {
      const colon = line.indexOf(':');
      const key = line.slice(0, colon).toLowerCase();
      if (record[key] !== null || !/^\d+$/.test(line.slice(colon + 1))) fail('Invalid line totals');
      record[key] = Number(line.slice(colon + 1));
      if (!Number.isSafeInteger(record[key])) fail('Invalid metric total');
    } else if (line === 'end_of_record') {
      const hits = [...record.lines.values()].filter(n => n > 0).length;
      if (!record.lines.size || record.lf !== record.lines.size || record.lh !== hits) fail('Inconsistent line totals: ' + record.relative);
      const branchCovered = [...record.branchHits.values()].filter(n => n > 0).length;
      const functionCovered = [...record.functionHits.values()].filter(n => n > 0).length;
      if (record.brf !== record.branchHits.size || record.brh !== branchCovered) fail('Inconsistent branch totals: ' + record.relative);
      if (record.fnf !== record.functionNames.size || record.fnh !== functionCovered
        || record.functionHits.size !== record.functionNames.size
        || [...record.functionHits.keys()].some(name => !record.functionNames.has(name))) fail('Inconsistent function totals: ' + record.relative);
      branches.total += record.brf;
      branches.covered += branchCovered;
      functions.total += record.fnf;
      functions.covered += functionCovered;
      perFile[record.relative] = { lines: { total: record.lf, covered: hits },
        branches: { total: record.brf, covered: branchCovered }, functions: { total: record.fnf, covered: functionCovered } };
      total += record.lf;
      covered += hits;
      found.add(record.relative);
      record = undefined;
    } else {
      fail('Unexpected LCOV field');
    }
    normalized.push(line);
  }
  if (record || found.size !== required.length || total === 0 || covered === 0) fail('Incomplete or empty security coverage');
  return { lcov: normalized.join('\n') + '\n', files: found.size, total, covered, branches, functions, perFile };
}

function main() {
  const checkoutSha = process.env.GITHUB_SHA;
  if (!checkoutSha || !/^[0-9a-f]{40}$/i.test(checkoutSha)) {
    throw new Error('Expected the checkout SHA in GITHUB_SHA');
  }
  const backend = path.resolve(__dirname, '..');
  const dir = path.join(backend, 'coverage/security');
  const target = path.join(dir, 'lcov.info');
  const result = validate(fs.readFileSync(target, 'utf8'), backend);
  const summary = JSON.parse(fs.readFileSync(path.join(dir, 'coverage-summary.json'), 'utf8'));
  if (summary.total?.lines?.total !== result.total || summary.total?.lines?.covered !== result.covered) throw new Error('LCOV/JSON line counts differ');
  for (const metric of ['branches', 'functions']) {
    if (summary.total?.[metric]?.total !== result[metric].total || summary.total?.[metric]?.covered !== result[metric].covered) throw new Error('LCOV/JSON ' + metric + ' counts differ');
  }
  for (const [source, metrics] of Object.entries(result.perFile)) {
    const row = summary[path.join(backend, source)];
    for (const [metric, counts] of Object.entries(metrics)) {
      if (row?.[metric]?.total !== counts.total || row?.[metric]?.covered !== counts.covered) throw new Error('Per-file LCOV/JSON mismatch: ' + source + ' ' + metric);
    }
  }
  fs.writeFileSync(target, result.lcov);
  const evidence = {
    scope: 'targeted backend security unit tests; not full repository or integration coverage',
    checkoutSha,
    pullRequestHead: process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.GITHUB_EVENT_PATH
      ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request?.head?.sha ?? null : null,
    files: result.files, lines: { total: result.total, covered: result.covered, percent: 100 * result.covered / result.total },
    branches: { ...result.branches, percent: result.branches.total ? 100 * result.branches.covered / result.branches.total : null },
    functions: { ...result.functions, percent: result.functions.total ? 100 * result.functions.covered / result.functions.total : null },
    perFile: result.perFile,
    lcovSha256: crypto.createHash('sha256').update(result.lcov).digest('hex'),
  };
  fs.writeFileSync(path.join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence));
}
module.exports = { validate };
if (require.main === module) main();
