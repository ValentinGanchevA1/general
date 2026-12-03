import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function normalizeLcov(text, repoRoot, component) {
  const componentRoot = path.resolve(repoRoot, component);
  const sourceRoot = path.join(componentRoot, 'src');
  const output = [];
  const files = new Set();
  let active = false;
  let records = 0;
  let lines = 0;
  let hits = 0;
  let currentLines = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('SF:')) {
      if (active) throw new Error('Unterminated LCOV record');
      const raw = line.slice(3);
      if (!raw) throw new Error('Missing LCOV source');
      const source = path.resolve(componentRoot, raw);
      const relative = path.relative(sourceRoot, source);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative) ||
          !/\.[jt]sx?$/.test(source) || !fs.existsSync(source) || !fs.statSync(source).isFile()) {
        throw new Error('LCOV source is outside the expected source tree or missing');
      }
      const real = fs.realpathSync(source);
      if (!real.startsWith(fs.realpathSync(sourceRoot) + path.sep)) {
        throw new Error('LCOV symlink escapes source tree');
      }
      const repoRelative = path.relative(repoRoot, source).split(path.sep).join('/');
      if (files.has(repoRelative)) throw new Error('Duplicate LCOV source');
      files.add(repoRelative);
      output.push('SF:' + repoRelative);
      active = true;
      currentLines = 0;
    } else if (line.startsWith('DA:')) {
      if (!active) throw new Error('LCOV line without source');
      const match = /^DA:([1-9]\d*),(\d+)(?:,[^,]+)?$/.exec(line);
      if (!match) throw new Error('Malformed LCOV line data');
      const count = Number(match[2]);
      if (!Number.isSafeInteger(count)) throw new Error('Invalid LCOV hit count');
      lines++;
      currentLines++;
      if (count > 0) hits++;
      output.push(line);
    } else if (line === 'end_of_record') {
      if (!active || currentLines === 0) throw new Error('Empty LCOV record');
      active = false;
      records++;
      output.push(line);
    } else if (line) {
      output.push(line);
    }
  }
  if (active || !records || !lines || !hits) throw new Error('Missing, incomplete or zero-hit coverage evidence');
  return { text: output.join('\n') + '\n', records, lines, hits };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = process.cwd();
  const component = process.argv[2];
  if (!['apps/backend', 'apps/mobile'].includes(component)) throw new Error('Unexpected coverage component');
  const input = path.join(root, component, 'coverage', 'lcov.info');
  const normalized = normalizeLcov(fs.readFileSync(input, 'utf8'), root, component);
  const destination = path.join(root, 'coverage-evidence');
  fs.mkdirSync(destination, { recursive: true });
  const name = path.basename(component);
  fs.writeFileSync(path.join(destination, name + '.lcov'), normalized.text);
  const { records, lines, hits } = normalized;
  console.log(JSON.stringify({ component, records, lines, hits, lineCoveragePct: (100 * hits / lines).toFixed(2) }));
}
