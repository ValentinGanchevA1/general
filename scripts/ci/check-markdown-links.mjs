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
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/u);
    if (fence) {
      if (marker && marker[1][0] === fence[0] &&
          marker[1].length >= fence.length && !marker[2].trim()) fence = null;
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

// Heading IDs are plain text identifiers, never HTML. Tokenize the supported
// inline tag subset and project the remaining text onto the slug alphabet.
// In particular, do not use a tag-stripping substitution as an HTML sanitizer.
export function headingSlug(source) {
  const label = source
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/(\x60+)(.*?)\1/gu, '$2')
    .replace(/(^|[\s(])(_{1,2})([^_\n]+)\2(?=$|[\s).,!?:;])/gu, '$1$3');
  const tokens = label.match(/<[^<>]*>|[^<>]+|[<>]/gu) ?? [];
  const plain = tokens.filter((token) => !token.startsWith('<') || !token.endsWith('>')).join('');
  return plain.toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/gu, '-');
}

export function headingIds(lines) {
  const ids = new Set();
  const generated = new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const match of line.matchAll(/<(?:a|h[1-6])\b[^>]*\b(?:id|name)=["']([^"']+)["']/giu)) ids.add(match[1]);
    const atx = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/u);
    const setext = i > 0 && /^ {0,3}(?:=+|-+)\s*$/u.test(line) &&
      lines[i - 1].trim() && !/^\s*(?:#|[-*+] |\||>)/u.test(lines[i - 1]);
    if (!atx && !setext) continue;
    const label = headingSlug(atx ? atx[1] : lines[i - 1].trim());
    let id = label;
    let suffix = 0;
    while (generated.has(id)) id = label + '-' + ++suffix;
    generated.add(id);
    ids.add(id);
  }
  return ids;
}

export function destinations(lines) {
  const result = [];
  for (const [index, raw] of lines.entries()) {
    // Preserve inline code in link labels but ignore stand-alone code examples.
    const line = raw.replace(/(\x60+)(.*?)\1/gu, (all, _tick, value, offset) =>
      raw.slice(0, offset).lastIndexOf('[') > raw.slice(0, offset).lastIndexOf(']') ? value : '');
    const pattern = /!?\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+["'][^"']*["'])?\s*\)|^ {0,3}\[[^\]]+\]:\s*(?:<([^>\n]+)>|(\S+))/gu;
    for (const m of line.matchAll(pattern)) result.push({ line: index + 1, target: m[1] ?? m[2] ?? m[3] ?? m[4] });
  }
  return result;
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
  return { documents: documents.size, checked, anchors, external: [...external].sort(), errors };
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
