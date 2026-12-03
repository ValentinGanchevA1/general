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
  const fail = message => { throw new Error(message); };
  for (const line of raw.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('SF:')) {
      if (record) fail('Unterminated LCOV record');
      const source = line.slice(3);
      const relative = path.relative(backend, path.resolve(backend, source)).split(path.sep).join('/');
      if (!required.includes(relative) || found.has(relative)) fail('Unexpected or duplicate source: ' + relative);
      if (!fs.statSync(path.join(backend, relative)).isFile()) fail('Missing source: ' + relative);
      record = { relative, lines: new Map(), lf: null, lh: null };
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
    } else if (line.startsWith('LF:') || line.startsWith('LH:')) {
      const key = line.startsWith('LF:') ? 'lf' : 'lh';
      if (record[key] !== null || !/^\d+$/.test(line.slice(3))) fail('Invalid line totals');
      record[key] = Number(line.slice(3));
    } else if (line === 'end_of_record') {
      const hits = [...record.lines.values()].filter(n => n > 0).length;
      if (!record.lines.size || record.lf !== record.lines.size || record.lh !== hits) fail('Inconsistent line totals: ' + record.relative);
      total += record.lf;
      covered += hits;
      found.add(record.relative);
      record = undefined;
    } else if (!/^(FN|FNDA|FNF|FNH|BRDA|BRF|BRH):/.test(line)) {
      fail('Unexpected LCOV field');
    }
    normalized.push(line);
  }
  if (record || found.size !== required.length || total === 0 || covered === 0) fail('Incomplete or empty security coverage');
  return { lcov: normalized.join('\n') + '\n', files: found.size, total, covered };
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
  fs.writeFileSync(target, result.lcov);
  const evidence = {
    scope: 'targeted backend security unit tests; not full repository or integration coverage',
    checkoutSha,
    pullRequestHead: process.env.GITHUB_EVENT_NAME === 'pull_request' && process.env.GITHUB_EVENT_PATH
      ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request?.head?.sha ?? null : null,
    files: result.files, lines: { total: result.total, covered: result.covered, percent: 100 * result.covered / result.total },
    lcovSha256: crypto.createHash('sha256').update(result.lcov).digest('hex'),
  };
  fs.writeFileSync(path.join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence));
}
module.exports = { validate };
if (require.main === module) main();
