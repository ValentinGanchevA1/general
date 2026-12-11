import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const packages = ['apps/backend', 'apps/mobile'];

/**
 * Resolve Istanbul paths relative to the package, repository or absolute
 * checkout. Only tracked TS/TSX source files in the expected package qualify.
 */
export function resolveSource(raw, { root, packageDir, tracked }) {
  if (!raw || /[\u0000-\u001f\u007f\\]/u.test(raw) ||
      raw.split('/').includes('..') || /^[A-Za-z]:/u.test(raw)) {
    throw new Error('Invalid LCOV source path');
  }
  const prefix = packageDir + '/src/';
  let sourcePath = raw;
  if (!path.isAbsolute(raw) && !raw.startsWith(packageDir + '/')) {
    sourcePath = packageDir + '/' + raw;
  }
  const absolute = path.resolve(root, sourcePath);
  const relative = path.relative(root, absolute).split(path.sep).join('/');
  if (!relative.startsWith(prefix) ||
      !(relative.endsWith('.ts') || relative.endsWith('.tsx')) || relative.endsWith('.d.ts') ||
      /\.(?:spec|test)\.tsx?$/u.test(relative) || !tracked.has(relative)) {
    throw new Error('LCOV source outside tracked package source scope: ' + relative);
  }
  if (realpathSync(absolute) !== absolute || !statSync(absolute).isFile()) {
    throw new Error('LCOV source must be a regular non-symlink file: ' + relative);
  }
  return relative;
}

/** Preserve coverage data while replacing SF with repository-relative paths. */
export function normalizeLcov(input, context) {
  const lines = input.replaceAll('\r\n', '\n').split('\n');
  const seen = new Set();
  let active = false;
  let records = 0;
  let dataLines = 0;
  const output = lines.map((line) => {
    if (line.startsWith('SF:')) {
      if (active) throw new Error('Unterminated LCOV record');
      const source = resolveSource(line.slice(3), context);
      if (seen.has(source)) throw new Error('Duplicate LCOV source: ' + source);
      seen.add(source);
      active = true;
      return 'SF:' + source;
    }
    if (line === 'end_of_record') {
      if (!active) throw new Error('LCOV record missing SF');
      active = false;
      records++;
    } else if (line.startsWith('DA:')) {
      if (!active || !/^DA:[1-9]\d*,\d+(?:,[^,\r\n]+)?$/u.test(line)) {
        throw new Error('Invalid LCOV line coverage entry');
      }
      dataLines++;
    } else if (line && !line.startsWith('TN:') && !active) {
      throw new Error('LCOV data outside source record');
    }
    return line;
  });
  if (active || records === 0 || dataLines === 0) {
    throw new Error('Empty or incomplete LCOV report');
  }
  return { text: output.join('\n'), records, dataLines };
}

/** Parse the NUL-delimited tracked-file inventory supplied by the CI checkout. */
export function parseTrackedPaths(bytes) {
  const manifest = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!manifest.endsWith('\0')) {
    throw new Error('Empty or unterminated tracked-file inventory');
  }
  const tracked = new Set();
  for (const entry of manifest.slice(0, -1).split('\0')) {
    if (!entry || entry.startsWith('/') || /^[A-Za-z]:/u.test(entry) ||
        entry.includes('\\') || entry.split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new Error('Invalid tracked-file inventory path');
    }
    if (tracked.has(entry)) throw new Error('Duplicate tracked-file inventory path');
    tracked.add(entry);
  }
  return tracked;
}

function main() {
  // Run from the repository root; the workflow supplies the tracked index via stdin.
  const root = realpathSync(process.cwd());
  const tracked = parseTrackedPaths(readFileSync(0));
  const results = packages.map((packageDir) => {
    const report = path.join(root, packageDir, 'coverage', 'lcov.info');
    if (realpathSync(report) !== report || !statSync(report).isFile()) {
      throw new Error('LCOV report must be a regular non-symlink file');
    }
    const input = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(report));
    return { packageDir, ...normalizeLcov(input, { root, packageDir, tracked }) };
  });
  for (const result of results) {
    const destination = path.join(root, result.packageDir, 'coverage', 'lcov.sonar.info');
    writeFileSync(destination, result.text, { flag: 'wx' });
    console.log(result.packageDir + ': ' + result.records + ' source records, ' + result.dataLines + ' line coverage entries');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
