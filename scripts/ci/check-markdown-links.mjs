import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

// Deliberately offline: no network requests or credentials on pull requests.
// Supported Markdown subset: inline links/images, reference definitions,
// ATX and Setext headings, explicit HTML id/name anchors, outside code fences.
// This is a conservative subset, not a CommonMark/GFM parser. CLI reads the Git
// index (staged content), never filesystem symlink targets.
export function visibleLines(source) {
  const lines = source.split(/\r?\n/u);
  let fence = null;
  let comment = false;
  return lines.map((line) => {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})/u);
    if (fence) {
      if (marker && marker[1][0] === fence[0] &&
          marker[1].length >= fence.length && !line.slice(marker[0].length).trim()) fence = null;
      return '';
    }
    if (!comment && marker) {
      fence = marker[1];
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

// Deliberately limited Markdown lexer. Each scan advances through the input;
// unmatched delimiters are not repeatedly retried by a backtracking expression.
function codeSegments(source) {
  const runs = [...source.matchAll(/\x60+/gu)];
  const next = new Map();
  const closeAt = new Map();
  for (let i = runs.length - 1; i >= 0; i--) {
    const length = runs[i][0].length;
    if (next.has(length)) closeAt.set(i, next.get(length));
    next.set(length, i);
  }
  const segments = [];
  let cursor = 0;
  let i = 0;
  while (i < runs.length) {
    const close = closeAt.get(i);
    if (close === undefined) {
      i++;
      continue;
    }
    const opening = runs[i];
    const closing = runs[close];
    segments.push(
      { code: false, value: source.slice(cursor, opening.index) },
      { code: true, value: source.slice(opening.index + opening[0].length, closing.index) },
    );
    cursor = closing.index + closing[0].length;
    i = close + 1;
  }
  segments.push({ code: false, value: source.slice(cursor) });
  return segments;
}

function skipSpace(line, cursor) {
  while (cursor < line.length && /\s/u.test(line[cursor])) cursor++;
  return cursor;
}

function readTarget(line, start, reference) {
  const angle = line[start] === '<';
  let cursor = start + Number(angle);
  const from = cursor;
  while (cursor < line.length) {
    const char = line[cursor];
    if (angle ? char === '>' || char === '<' : /\s/u.test(char) || (!reference && char === ')')) break;
    cursor++;
  }
  if (cursor === from || (angle && line[cursor] !== '>')) return { end: cursor };
  return { target: line.slice(from, cursor), end: cursor + Number(angle) };
}

function readInlineEnd(line, cursor) {
  const start = cursor;
  cursor = skipSpace(line, cursor);
  const quote = line[cursor];
  if (cursor > start && (quote === '"' || quote === "'")) {
    const end = line.indexOf(quote, cursor + 1);
    if (end < 0) return { end: line.length, valid: false };
    cursor = skipSpace(line, end + 1);
  }
  const valid = line[cursor] === ')';
  return { end: cursor + Number(valid), valid };
}

// A malformed destination or title must not hide a later supported link.
// Resume at the first unconsumed opener inside the failed candidate.
function recoverAtBracket(line, start, end) {
  const next = line.indexOf('[', start);
  return next >= 0 && next < end ? next : end;
}

function parseLinkToken(line, open, close) {
  const reference = line[close + 1] === ':' && close > open + 1 &&
    open <= 3 && /^ *$/u.test(line.slice(0, open));
  const inline = line[close + 1] === '(';
  if (!reference && !inline) return { next: close + 1 };
  const target = readTarget(line, skipSpace(line, close + 2), reference);
  const cursor = Math.max(close + 2, target.end);
  if (target.target === undefined) return { next: recoverAtBracket(line, close + 2, cursor) };
  const end = reference ? { end: cursor, valid: true } : readInlineEnd(line, cursor);
  if (!end.valid) return { next: recoverAtBracket(line, close + 2, end.end) };
  return {
    next: end.end,
    token: {
      start: line[open - 1] === '!' ? open - 1 : open,
      end: end.end,
      label: line.slice(open + 1, close),
      target: target.target,
      reference,
    },
  };
}

function linkTokens(line) {
  const tokens = [];
  let cursor = 0;
  while (cursor < line.length) {
    const open = line.indexOf('[', cursor);
    if (open < 0) break;
    const close = line.indexOf(']', open + 1);
    if (close < 0) break;
    const parsed = parseLinkToken(line, open, close);
    cursor = parsed.next;
    if (parsed.token) tokens.push(parsed.token);
  }
  return tokens;
}

function projectLinkLabels(source) {
  const pieces = [];
  let cursor = 0;
  for (const token of linkTokens(source)) {
    if (token.reference) continue;
    pieces.push(source.slice(cursor, token.start), token.label);
    cursor = token.end;
  }
  pieces.push(source.slice(cursor));
  return pieces.join('');
}

function emphasisAt(source, start) {
  if (start > 0 && !/[\s(]/u.test(source[start - 1])) return null;
  const length = source[start + 1] === '_' ? 2 : 1;
  const from = start + length;
  const close = source.indexOf('_', from);
  if (close <= from || (length === 2 && source[close + 1] !== '_')) return null;
  const end = close + length;
  if (end < source.length && !/[\s).,!?:;]/u.test(source[end])) return null;
  return { from, close, end };
}

function stripEmphasis(source) {
  const pieces = [];
  let cursor = 0;
  let start = source.indexOf('_');
  while (start >= 0) {
    const match = emphasisAt(source, start);
    if (match) {
      pieces.push(source.slice(cursor, start), source.slice(match.from, match.close));
      cursor = match.end;
      start = source.indexOf('_', cursor);
    } else {
      start = source.indexOf('_', start + 1);
    }
  }
  pieces.push(source.slice(cursor));
  return pieces.join('');
}

// Heading IDs are plain-text identifiers, never HTML. Preserve the final
// allowlist and do not treat tag removal as an HTML sanitizer.
export function headingSlug(source) {
  const label = stripEmphasis(codeSegments(projectLinkLabels(source)).map(segment => segment.value).join(''));
  const tokens = label.match(/<[^<>]*>|[^<>]+|[<>]/gu) ?? [];
  const plain = tokens.filter(token => !token.startsWith('<') || !token.endsWith('>')).join('');
  return plain.toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/gu, '-');
}

function explicitAnchors(line) {
  const ids = [];
  for (const token of line.match(/<[^<>]*>/gu) ?? []) {
    if (!/^<(?:a|h[1-6])\b/iu.test(token)) continue;
    const attribute = token.match(/\b(?:id|name)=["']([^"']+)["']/iu);
    if (attribute) ids.push(attribute[1]);
  }
  return ids;
}

function atxLabel(line) {
  const prefix = line.match(/^ {0,3}#{1,6}\s+/u);
  if (!prefix) return null;
  const content = line.slice(prefix[0].length).trimEnd();
  if (!content) return null;
  let end = content.length;
  while (end > 0 && content[end - 1] === '#') end--;
  return content.slice(0, end).trimEnd();
}

export function headingIds(lines) {
  const ids = new Set();
  const generated = new Set();
  const suffixes = new Map();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const id of explicitAnchors(line)) ids.add(id);
    const atx = atxLabel(line);
    const setext = i > 0 && /^ {0,3}(?:=+|-+)\s*$/u.test(line) &&
      lines[i - 1].trim() && !/^\s*(?:#|[-*+] |\||>)/u.test(lines[i - 1]);
    if (atx === null && !setext) continue;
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

function visibleLinkLine(raw) {
  const pieces = [];
  let insideLabel = false;
  for (const segment of codeSegments(raw)) {
    if (!segment.code || insideLabel) pieces.push(segment.value);
    const open = segment.value.lastIndexOf('[');
    const close = segment.value.lastIndexOf(']');
    if (open >= 0 || close >= 0) insideLabel = open > close;
  }
  return pieces.join('');
}

export function destinations(lines) {
  const result = [];
  for (const [index, raw] of lines.entries()) {
    for (const token of linkTokens(visibleLinkLine(raw))) {
      result.push({ line: index + 1, target: token.target });
    }
  }
  return result;
}

function compareText(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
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
