import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function resolveSource(raw, repoRoot, componentRoot, sourceRoot) {
  if (!raw) throw new Error('Missing LCOV source');
  const source = path.resolve(componentRoot, raw);
  const relative = path.relative(sourceRoot, source);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative) ||
      !/\.[jt]sx?$/.test(source) || !fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error('LCOV source is outside the expected source tree or missing');
  }
  if (!fs.realpathSync(source).startsWith(fs.realpathSync(sourceRoot) + path.sep)) {
    throw new Error('LCOV symlink escapes source tree');
  }
  return path.relative(repoRoot, source).split(path.sep).join('/');
}

function startRecord(state, line, roots) {
  if (state.current) throw new Error('Unterminated LCOV record');
  const source = resolveSource(line.slice(3), roots.repoRoot, roots.componentRoot, roots.sourceRoot);
  if (state.files.has(source)) throw new Error('Duplicate LCOV source');
  state.files.add(source);
  state.current = { lines: new Set(), hits: 0, declaredLines: null, declaredHits: null };
  return 'SF:' + source;
}

function readLineData(record, line) {
  if (!record) throw new Error('LCOV line without source');
  const match = /^DA:([1-9]\d*),(\d+)(?:,[^,]+)?$/.exec(line);
  if (!match) throw new Error('Malformed LCOV line data');
  const number = Number(match[1]);
  const count = Number(match[2]);
  if (!Number.isSafeInteger(number) || !Number.isSafeInteger(count) || record.lines.has(number)) {
    throw new Error('Invalid or duplicate LCOV line data');
  }
  record.lines.add(number);
  if (count > 0) record.hits++;
}

function readTotals(record, line) {
  if (!record || !/^L[FH]:\d+$/.test(line)) throw new Error('Invalid LCOV totals');
  const field = line.startsWith('LF:') ? 'declaredLines' : 'declaredHits';
  const value = Number(line.slice(3));
  if (record[field] !== null || !Number.isSafeInteger(value)) throw new Error('Invalid or duplicate LCOV total');
  record[field] = value;
}

function finishRecord(state) {
  const record = state.current;
  if (!record || record.declaredLines !== record.lines.size || record.declaredHits !== record.hits) {
    throw new Error('Incomplete or inconsistent LCOV record totals');
  }
  // Type-only TS modules can legitimately have LF:0/LH:0.
  if (!record.lines.size) state.zeroLineRecords++;
  state.lines += record.lines.size;
  state.hits += record.hits;
  state.records++;
  state.current = null;
}

function consumeLine(state, line, roots) {
  if (line.startsWith('SF:')) return startRecord(state, line, roots);
  if (line.startsWith('DA:')) readLineData(state.current, line);
  if (line.startsWith('LF:') || line.startsWith('LH:')) readTotals(state.current, line);
  if (line === 'end_of_record') finishRecord(state);
  return line;
}

export function normalizeLcov(text, repoRoot, component) {
  const componentRoot = path.resolve(repoRoot, component);
  const roots = { repoRoot, componentRoot, sourceRoot: path.join(componentRoot, 'src') };
  const state = { files: new Set(), current: null, records: 0, lines: 0, hits: 0, zeroLineRecords: 0 };
  const output = [];
  for (const line of text.split(/\r?\n/)) {
    if (line) output.push(consumeLine(state, line, roots));
  }
  const { current, records, lines, hits, zeroLineRecords } = state;
  if (current || !records || !lines || !hits) throw new Error('Missing, incomplete or zero-hit coverage evidence');
  return { text: output.join('\n') + '\n', records, lines, hits, zeroLineRecords };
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
  const { records, lines, hits, zeroLineRecords } = normalized;
  console.log(JSON.stringify({ component, records, lines, hits, zeroLineRecords, lineCoveragePct: (100 * hits / lines).toFixed(2) }));
}
