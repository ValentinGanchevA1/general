import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

// Deliberately offline: no network requests or credentials on pull requests.
// Supported Markdown subset: inline links/images, reference definitions,
// ATX and Setext headings, explicit HTML id/name anchors, outside code fences.
// This is a conservative subset, not a CommonMark/GFM parser. CLI reads the Git
// index (staged content), never filesystem symlink targets.
function fenceMarker(line) {
  let start = 0;
  while (start < 3 && line[start] === ' ') start++;
  const char = line[start];
  if (char !== String.fromCharCode(96) && char !== '~') return null;
  let end = start;
  while (line[end] === char) end++;
  if (end - start < 3) return null;
  return { marker: line.slice(start, end), rest: line.slice(end) };
}

export function visibleLines(source) {
  const lines = source.split(/\r?\n/u);
  let fence = null;
  let comment = false;
  return lines.map((line) => {
    const marker = fenceMarker(line);
    if (fence) {
      if (marker && marker.marker[0] === fence[0] &&
          marker.marker.length >= fence.length && !marker.rest.trim()) fence = null;
      return '';
    }
    if (!comment && marker) {
      fence = marker.marker;
      return '';
    }
    let rest = line;
    let visible = '';
    while (rest) {
      if (comment) {
        const end = rest.indexOf('-->');
        if (end < 0) break;
        comment = false;
        rest = rest.slice(end + 3);
      } else {
        const start = rest.indexOf('<!--');
        if (start < 0) { visible += rest; break; }
        visible += rest.slice(0, start);
        comment = true;
        rest = rest.slice(start + 4);
      }
    }
    return /^(?: {4}|\t)/u.test(visible) ? '' : visible;
  });
}

// Scan inline code spans by matching entire delimiter runs. Each delimiter
// run is visited a bounded number of times, including unmatched runs.
function codeSpans(line) {
  const ticks = String.fromCharCode(96);
  const runs = [];
  for (let i = 0; i < line.length;) {
    if (line[i] !== ticks) { i++; continue; }
    const start = i;
    while (line[i] === ticks) i++;
    runs.push({ start, end: i, length: i - start });
  }
  const next = new Map();
  const closers = new Map();
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    closers.set(i, next.get(run.length));
    next.set(run.length, i);
  }
  const spans = [];
  for (let i = 0; i < runs.length; i++) {
    const close = closers.get(i);
    if (close === undefined) continue;
    spans.push({ start: runs[i].start, end: runs[close].end, value: line.slice(runs[i].end, runs[close].start) });
    i = close;
  }
  return spans;
}

function inlineText(line, heading) {
  const parts = [];
  let cursor = 0;
  let inLabel = false;
  for (const span of codeSpans(line)) {
    const before = line.slice(cursor, span.start);
    parts.push(before);
    for (const char of before) {
      if (char === '[') inLabel = true;
      if (char === ']') inLabel = false;
    }
    parts.push(heading || inLabel ? span.value : '');
    cursor = span.end;
  }
  parts.push(line.slice(cursor));
  return parts.join('');
}

function isSpace(char) {
  return char !== undefined && /\s/u.test(char);
}
function skipSpace(line, start) {
  let i = start;
  while (isSpace(line[i])) i++;
  return i;
}

// Small documented subset, not a CommonMark parser. Scan each label once;
// a new opening bracket restarts the label rather than repeatedly rescanning
// a malformed prefix. Angle destinations allow spaces, bare ones do not.
function linkDestination(line, start, reference) {
  let i = skipSpace(line, start);
  let target;
  if (line[i] === '<') {
    const begin = ++i;
    while (i < line.length && line[i] !== '>' && line[i] !== '<') i++;
    if (line[i] !== '>' || i === begin) return { end: i, target: null };
    target = line.slice(begin, i++);
  } else {
    const begin = i;
    while (i < line.length && !isSpace(line[i]) && line[i] !== ')' && line[i] !== '[') i++;
    if (i === begin) return { end: i, target: null };
    target = line.slice(begin, i);
  }
  if (reference) return { end: i, target };
  const after = i;
  i = skipSpace(line, i);
  if (i > after && (line[i] === '"' || line[i] === "'")) {
    const quote = line[i++];
    while (i < line.length && line[i] !== quote && line[i] !== '[') i++;
    if (line[i] !== quote) return { end: i, target: null };
    i = skipSpace(line, i + 1);
  }
  return { end: line[i] === ')' ? i + 1 : i, target: line[i] === ')' ? target : null };
}

function scanLinks(line) {
  const matches = [];
  let start = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '[') { start = i; continue; }
    if (line[i] !== ']' || start < 0) continue;
    const labelStart = start;
    start = -1;
    const inline = line[i + 1] === '(';
    const reference = line[i + 1] === ':' && labelStart <= 3 &&
      line.slice(0, labelStart).trim() === '' && i > labelStart + 1;
    if (!inline && !reference) continue;
    const label = line.slice(labelStart + 1, i);
    const parsed = linkDestination(line, i + 2, reference);
    if (parsed.target !== null) {
      matches.push({ start: inline && line[labelStart - 1] === '!' ? labelStart - 1 : labelStart,
        end: parsed.end, label, target: parsed.target, reference });
    }
    // A malformed destination may stop at another label; process it next.
    i = Math.max(i, parsed.end - 1);
  }
  return matches;
}

function headingLinkText(source) {
  const parts = [];
  let cursor = 0;
  for (const link of scanLinks(source)) {
    if (link.reference) continue;
    parts.push(source.slice(cursor, link.start), link.label);
    cursor = link.end;
  }
  parts.push(source.slice(cursor));
  return parts.join('');
}

function tagTokens(line) {
  const tokens = [];
  let start = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '<') start = i;
    else if (line[i] === '>' && start >= 0) {
      tokens.push({ start, end: i + 1, text: line.slice(start + 1, i) });
      start = -1;
    }
  }
  return tokens;
}

function explicitAnchorIds(line) {
  const ids = [];
  for (const { text } of tagTokens(line)) {
    const nameEnd = text.search(/\s/u);
    if (nameEnd < 0) continue;
    const name = text.slice(0, nameEnd).toLowerCase();
    if (name !== 'a' && !/^h[1-6]$/u.test(name)) continue;
    // Attributes are parsed left to right; data-id is not an id attribute.
    let i = nameEnd;
    while (i < text.length) {
      i = skipSpace(text, i);
      const begin = i;
      while (i < text.length && !isSpace(text[i]) && text[i] !== '=') i++;
      const key = text.slice(begin, i).toLowerCase();
      i = skipSpace(text, i);
      if (text[i] !== '=') { if (i === begin) i++; continue; }
      i = skipSpace(text, i + 1);
      const quote = text[i];
      if (quote !== '"' && quote !== "'") {
        while (i < text.length && !isSpace(text[i])) i++;
        continue;
      }
      const valueStart = ++i;
      while (i < text.length && text[i] !== quote) i++;
      if (i < text.length && (key === 'id' || key === 'name') && i > valueStart) ids.push(text.slice(valueStart, i));
      i++;
    }
  }
  return ids;
}

function atxHeading(line) {
  let start = 0;
  while (start < 3 && line[start] === ' ') start++;
  let end = start;
  while (line[end] === '#') end++;
  if (end === start || end - start > 6 || !isSpace(line[end])) return null;
  const heading = line.slice(skipSpace(line, end)).trimEnd();
  let closingStart = heading.length;
  while (closingStart > 0 && heading[closingStart - 1] === '#') closingStart--;
  if (closingStart === 0) return null;
  if (closingStart < heading.length && isSpace(heading[closingStart - 1])) {
    return heading.slice(0, closingStart).trimEnd();
  }
  return heading;
}

// Plain identifiers, never HTML. Project text to a restricted alphabet.
export function headingSlug(source) {
  const label = inlineText(headingLinkText(source), true)
    .replace(/(^|[\s(])(_{1,2})([^_\n]+)\2(?=$|[\s).,!?:;])/gu, '$1$3');
  const parts = [];
  let cursor = 0;
  for (const token of tagTokens(label)) {
    parts.push(label.slice(cursor, token.start));
    cursor = token.end;
  }
  parts.push(label.slice(cursor));
  return parts.join('').toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/gu, '-');
}

export function headingIds(lines) {
  const ids = new Set();
  const generated = new Set();
  const suffixes = new Map();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const id of explicitAnchorIds(line)) ids.add(id);
    const atx = atxHeading(line);
    const setext = i > 0 && /^ {0,3}(?:=+|-+)\s*$/u.test(line) &&
      lines[i - 1].trim() && !/^\s*(?:#|[-*+] |\||>)/u.test(lines[i - 1]);
    if (!atx && !setext) continue;
    const label = headingSlug(atx ?? lines[i - 1].trim());
    let id = label;
    let suffix = suffixes.get(label) ?? 0;
    while (generated.has(id)) id = label + '-' + ++suffix;
    suffixes.set(label, suffix);
    generated.add(id);
    ids.add(id);
  }
  return ids;
}

export function destinations(lines) {
  const result = [];
  for (const [index, raw] of lines.entries()) {
    for (const match of scanLinks(inlineText(raw, false))) result.push({ line: index + 1, target: match.target });
  }
  return result;
}

function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function checkLinks(files, documents) {
  const dirs = new Set(['.']);
  for (const file of files) {
    let dir = posix.dirname(file);
    while (!dirs.has(dir)) { dirs.add(dir); dir = posix.dirname(dir); }
  }
  const headings = new Map([...documents].map(([file, source]) => [file, headingIds(visibleLines(source))]));
  const errors = [];
  const external = new Set();
  let checked = 0;
  let anchors = 0;
  for (const [file, source] of documents) {
    for (const { line, target } of destinations(visibleLines(source))) {
      if (/^https?:\/\//iu.test(target)) { external.add(target); continue; }
      if (/^[a-z][a-z0-9+.-]*:|^\/\//iu.test(target)) continue;
      const hash = target.indexOf('#');
      const path = hash < 0 ? target : target.slice(0, hash);
      const fragment = hash < 0 ? '' : target.slice(hash + 1);
      const error = (reason) => errors.push({ file, line, target, reason });
      let resolved, anchor;
      try {
        const decoded = decodeURIComponent(path.split('?')[0]);
        resolved = decoded ? posix.normalize(decoded.startsWith('/') ? decoded.slice(1) : posix.join(posix.dirname(file), decoded)).replace(/\/$/u, '') : file;
        anchor = decodeURIComponent(fragment);
      } catch { error('invalid URL encoding'); continue; }
      checked++;
      if (resolved === '..' || resolved.startsWith('../') || (!files.has(resolved) && !dirs.has(resolved))) {
        error('missing tracked target'); continue;
      }
      if (anchor && headings.has(resolved)) {
        anchors++;
        if (!headings.get(resolved).has(anchor)) error('missing Markdown heading or explicit anchor');
      }
    }
  }
  return { documents: documents.size, checked, anchors, external: [...external].sort(compareText), errors };
}

export function readIndexEntries(index) {
  const files = new Map();
  for (const entry of index.split('\0').filter(Boolean)) {
    const m = entry.match(/^([0-7]{6}) ([0-9a-f]{40}|[0-9a-f]{64}) ([0-3])\t([\s\S]+)$/u);
    if (!m || m[3] !== '0') throw new Error('Unsupported or unmerged Git index entry');
    const [, mode, sha, , file] = m;
    if (mode === '100644' || mode === '100755') files.set(file, sha);
    else if (/\.md$/iu.test(file)) throw new Error('Non-regular Markdown index entry: ' + JSON.stringify(file));
  }
  return files;
}

// Linux CI and WSL use the system Git installation, not an executable found
// in the caller's PATH. Do not inherit Git configuration overrides or secrets.
function runGit(args, maxBuffer, execute) {
  return execute('/usr/bin/git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    encoding: 'utf8',
    maxBuffer,
    timeout: 10000,
    env: {
      PATH: '/usr/bin:/bin',
      LANG: 'C.UTF-8',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_NO_REPLACE_OBJECTS: '1',
    },
  });
}

export function readStagedDocuments(execute = execFileSync) {
  const entries = readIndexEntries(runGit(['ls-files', '--stage', '-z'], 16 * 1024 * 1024, execute));
  const files = new Set(entries.keys());
  const documents = new Map([...entries].filter(([file]) => /\.md$/iu.test(file)).map(([file, sha]) => [
    file, runGit(['cat-file', 'blob', sha], 4 * 1024 * 1024, execute),
  ]));
  return { files, documents };
}

export function main() {
  if (process.platform !== 'linux') throw new Error('Run this checker on Linux or WSL with /usr/bin/git');
  const { files, documents } = readStagedDocuments();
  const result = checkLinks(files, documents);
  for (const error of result.errors) console.error('Markdown link error: ' + JSON.stringify(error));
  console.log(JSON.stringify({ documents: result.documents, checked: result.checked, anchors: result.anchors, externalInventory: result.external.length, errors: result.errors.length }));
  if (process.argv.includes('--inventory')) console.log(JSON.stringify(result.external));
  if (result.errors.length) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
