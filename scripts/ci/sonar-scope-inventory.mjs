// Diagnostic only. Never pass this inventory to SonarScanner.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function parseTree(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (!text.endsWith('\0')) throw new Error('incomplete tree manifest');
  return text.slice(0, -1).split('\0').map((line) => {
    const match = /^(100644|100755|120000|160000) (blob|commit) ([a-f0-9]{40})\t([^\r\n\t]+)$/u.exec(line);
    if (!match) throw new Error('invalid tree record');
    const [, mode, type, sha, path] = match;
    return { mode, type, sha, path };
  });
}

export function languageOf(path) {
  if (/(?:^|\/)Dockerfile(?:\.[^/]+)?$/u.test(path)) return 'docker';
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/u.test(path)) return 'github-actions';
  const name = path.split('/').at(-1);
  const ext = name.includes('.') ? name.split('.').at(-1) : '';
  const map = {ts:'typescript',tsx:'typescript',js:'javascript',jsx:'javascript',mjs:'javascript',cjs:'javascript',py:'python',sql:'sql',json:'json',yaml:'yaml',yml:'yaml',html:'html',css:'css',kt:'kotlin',java:'java',swift:'swift',xml:'xml',sh:'shell',ps1:'powershell',rb:'ruby',gradle:'groovy',groovy:'groovy',bat:'batch',properties:'properties',tf:'terraform',c:'c',cpp:'cpp',h:'c-header',cs:'csharp',go:'go',rs:'rust',php:'php',vue:'vue',m:'objective-c',mm:'objective-c',ipynb:'notebook',pl:'perl',r:'r',scss:'css',less:'css',mts:'typescript',cts:'typescript'};
  if (name === 'Podfile') return 'ruby';
  if (name === 'gradlew') return 'shell';
  return Object.hasOwn(map, ext.toLowerCase()) ? map[ext.toLowerCase()] : 'other';
}

export function roleOf(path, language, mode) {
  if (mode === '120000' || mode === '160000') return 'REVIEW';
  if (language === 'other') return 'OTHER';
  if (path.startsWith('apps/backend/migrations/')) return 'MAIN';
  if (/^(?:\.semgrep\/tests\/|web\/e2e\/|apps\/mobile\/jest\/)/u.test(path)) return 'TEST';
  if (/(?:^|\/)(?:__tests__|__mocks__|tests|test)(?:\/|$)/u.test(path) ||
      /\.(?:test|spec|e2e)\.[^./]+$/u.test(path) ||
      /(?:^|\/)test_[^/]+\.py$/u.test(path) ||
      /(?:^|\/)test\.[cm]?js$/u.test(path)) return 'TEST';
  if (/(?:^|\/)(?:fixtures?|testdata)(?:\/|$)/u.test(path) ||
      /^(?:scripts\/|apps\/backend\/scripts\/)(?:test-|.*(?:privacy-e2e|privacy-setup|two-device-ui))/u.test(path) ||
      /^(?:docs\/qa\/|ops\/sql\/)/u.test(path)) return 'REVIEW';
  return 'MAIN';
}

export function inventory(entries) {
  const seen = new Set();
  const result = [];
  for (const {path, mode, type, sha} of entries) {
    if (typeof path !== 'string' || /[\\\u0000-\u001f\u007f]/u.test(path) ||
        path.split('/').some((part) => !part || part === '.' || part === '..') ||
        !/^[a-f0-9]{40}$/u.test(sha) || !['100644','100755','120000','160000'].includes(mode) ||
        type !== (mode === '160000' ? 'commit' : 'blob')) throw new Error('invalid inventory entry');
    if (seen.has(path)) throw new Error('duplicate inventory path');
    seen.add(path);
    const language = languageOf(path);
    const role = roleOf(path, language, mode);
    const row = [path, mode, language, role];
    if (path.startsWith('apps/backend/migrations/')) row.push(sha);
    result.push(row);
  }
  return result.sort((a, b) => {
    if (a[0] === b[0]) return 0;
    return a[0] < b[0] ? -1 : 1;
  });
}

export function validateInventory(actual, expected) {
  const byPath = new Map();
  for (const row of expected) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || byPath.has(row[0])) throw new Error('invalid or duplicate baseline assignment');
    byPath.set(row[0], row);
  }
  const seen = new Set();
  const differences = [];
  for (const row of actual) {
    if (seen.has(row[0])) throw new Error('duplicate actual assignment');
    seen.add(row[0]);
    const previous = byPath.get(row[0]);
    if (!previous) differences.push(['added', row[0]]);
    else if (JSON.stringify(previous) !== JSON.stringify(row)) differences.push(['changed', row[0]]);
  }
  for (const path of byPath.keys()) if (!seen.has(path)) differences.push(['missing', path]);
  if (differences.length) throw new Error('classification or migration drift: ' + JSON.stringify(differences));
}

export function summarize(rows) {
  const counts = {MAIN:0, TEST:0, REVIEW:0, OTHER:0};
  const languages = {};
  for (const [, , language, role] of rows) {
    counts[role]++;
    const bucket = languages[language] ??= {MAIN:0,TEST:0,REVIEW:0,OTHER:0};
    bucket[role]++;
  }
  return {total:rows.length,counts,languages,migrations:rows.filter(row=>row[0].startsWith('apps/backend/migrations/')).length};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const actual = inventory(parseTree(readFileSync(0)));
  const baseline = JSON.parse(readFileSync(new URL('./sonar-scope-baseline.json', import.meta.url), 'utf8'));
  if (baseline.schema !== 1) throw new Error('unsupported inventory baseline schema');
  validateInventory(actual, baseline.entries);
  console.log(JSON.stringify({ diagnosticOnly: true, ...summarize(actual) }));
}
