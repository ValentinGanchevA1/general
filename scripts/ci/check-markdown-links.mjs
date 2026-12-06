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

function writeBoundaries(next, i, char) {
  const space = /\s/u.test(char);
  next.open[i] = char === '[' ? i : next.open[i + 1];
  next.close[i] = char === ']' ? i : next.close[i + 1];
  next.nonspace[i] = space ? next.nonspace[i + 1] : i;
  next.bare[i] = space || char === ')' ? i : next.bare[i + 1];
  next.reference[i] = space ? i : next.reference[i + 1];
  next.angle[i] = char === '>' || char === '<' ? i : next.angle[i + 1];
  next.single[i] = char === "'" ? i : next.single[i + 1];
  next.double[i] = char === '"' ? i : next.double[i + 1];
}

// Index delimiter boundaries once. Recovery can revisit a candidate opener,
// but never rescans a destination suffix or an unmatched quoted title.
// All lookups are constant time; successful token slices are disjoint.
function linkBoundaries(line, metrics) {
  const size = line.length + 1;
  const next = {
    open: new Uint32Array(size),
    close: new Uint32Array(size),
    nonspace: new Uint32Array(size),
    bare: new Uint32Array(size),
    reference: new Uint32Array(size),
    angle: new Uint32Array(size),
    single: new Uint32Array(size),
    double: new Uint32Array(size),
  };
  for (const column of Object.values(next)) column[line.length] = line.length;
  for (let i = line.length - 1; i >= 0; i--) {
    writeBoundaries(next, i, line[i]);
    if (metrics) metrics.indexedCharacters++;
  }
  return next;
}

function readTarget(line, next, start, reference) {
  const angle = line[start] === '<';
  const from = start + Number(angle);
  let boundary = next.bare;
  if (angle) boundary = next.angle;
  else if (reference) boundary = next.reference;
  const end = boundary[from];
  if (end === from || (angle && line[end] !== '>')) return { end };
  return { from, to: end, end: end + Number(angle) };
}

function readInlineEnd(line, next, start) {
  let cursor = next.nonspace[start];
  const quote = line[cursor];
  if (cursor > start && (quote === '"' || quote === "'")) {
    const end = (quote === '"' ? next.double : next.single)[cursor + 1];
    if (end === line.length) return { end, valid: false };
    cursor = next.nonspace[end + 1];
  }
  const valid = line[cursor] === ')';
  return { end: cursor + Number(valid), valid };
}

function recoverAtBracket(next, start, end) {
  return Math.min(next.open[start], end);
}

function parseLinkToken(line, next, open, close) {
  const reference = line[close + 1] === ':' && close > open + 1 &&
    open <= 3 && /^ *$/u.test(line.slice(0, open));
  const inline = line[close + 1] === '(';
  if (!reference && !inline) return { next: close + 1 };
  const start = close + 2;
  const target = readTarget(line, next, next.nonspace[start], reference);
  const cursor = Math.max(start, target.end);
  if (target.from === undefined) return { next: recoverAtBracket(next, start, cursor) };
  const end = reference ? { end: cursor, valid: true } : readInlineEnd(line, next, cursor);
  if (!end.valid) return { next: recoverAtBracket(next, start, end.end) };
  return {
    next: end.end,
    token: {
      start: line[open - 1] === '!' ? open - 1 : open,
      end: end.end,
      label: line.slice(open + 1, close),
      target: line.slice(target.from, target.to),
      reference,
    },
  };
}

function linkTokens(line, metrics) {
  if (!line.includes('[')) return [];
  const next = linkBoundaries(line, metrics);
  const tokens = [];
  let cursor = 0;
  while (cursor < line.length) {
    const open = next.open[cursor];
    if (open === line.length) break;
    const close = next.close[open + 1];
    if (close === line.length) break;
    if (metrics) metrics.candidates++;
    const parsed = parseLinkToken(line, next, open, close);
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

// Only complete, quote-balanced tags outside code spans can declare anchors.
// The attribute name must be exactly id or name, not a suffix or quoted text.
function tagEnd(line, start) {
  let quote = '';
  for (let i = start; i < line.length; i++) {
    const char = line[i];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return { end: i + 1, valid: true };
    } else if (char === '<') {
      return { end: i, valid: false };
    }
  }
  return { end: line.length, valid: false };
}

function attributeNameEnd(tag, start) {
  let i = start;
  while (i < tag.length && !/[\s=/"'<>]/u.test(tag[i])) i++;
  return i;
}

function readAttribute(tag, start) {
  const nameEnd = attributeNameEnd(tag, start);
  if (nameEnd === start) return null;
  const name = tag.slice(start, nameEnd).toLowerCase();
  let end = skipSpace(tag, nameEnd);
  if (tag[end] !== '=') return { name, end };
  end = skipSpace(tag, end + 1);
  const quote = tag[end];
  if (quote === '"' || quote === "'") {
    const close = tag.indexOf(quote, end + 1);
    if (close < 0) return null;
    return { name, value: tag.slice(end + 1, close), end: close + 1 };
  }
  const from = end;
  while (end < tag.length && !/\s/u.test(tag[end])) end++;
  if (from === end) return null;
  // Unquoted anchor values are outside the supported subset.
  return { name, end };
}

function anchorAttributes(tag) {
  const prefix = tag.match(/^<(?:a|h[1-6])(?=\s|\/?$)/iu);
  if (!prefix) return [];
  const ids = [];
  const seen = new Set();
  let cursor = skipSpace(tag, prefix[0].length);
  while (cursor < tag.length && tag[cursor] !== '/') {
    const attribute = readAttribute(tag, cursor);
    if (!attribute) return [];
    if (!seen.has(attribute.name) && (attribute.name === 'id' || attribute.name === 'name')) {
      if (attribute.value) ids.push(attribute.value);
      seen.add(attribute.name);
    }
    cursor = skipSpace(tag, attribute.end);
  }
  if (cursor < tag.length && tag.slice(cursor) !== '/') return [];
  return ids;
}

function anchorsInText(line) {
  const ids = [];
  let cursor = 0;
  while (cursor < line.length) {
    const open = line.indexOf('<', cursor);
    if (open < 0) break;
    if (!/[A-Za-z/]/u.test(line[open + 1] ?? '')) {
      cursor = open + 1;
      continue;
    }
    const token = tagEnd(line, open + 1);
    cursor = token.end;
    if (token.valid) ids.push(...anchorAttributes(line.slice(open, token.end - 1)));
  }
  return ids;
}

function explicitAnchors(line) {
  return codeSegments(line).filter(segment => !segment.code)
    .flatMap(segment => anchorsInText(segment.value));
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
    if (segment.code && !insideLabel) continue;
    pieces.push(segment.value);
    const open = segment.value.lastIndexOf('[');
    const close = segment.value.lastIndexOf(']');
    if (open >= 0 || close >= 0) insideLabel = open > close;
  }
  return pieces.join('');
}

export function destinations(lines, metrics) {
  const result = [];
  for (const [index, raw] of lines.entries()) {
    for (const token of linkTokens(visibleLinkLine(raw), metrics)) {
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
