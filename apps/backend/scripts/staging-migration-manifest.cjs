'use strict';

/** Offline manifest of exact committed SQL bytes; never connects to a DB. */
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const DIR = 'apps/backend/migrations';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function buildManifest(commit, tree, readBlob) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Expected full commit SHA');
  const files = [];
  const seen = new Set();
  for (const entry of tree.split('\0').filter(Boolean)) {
    const match = /^(100644|100755) blob ([a-f0-9]{40})\t([^\r\n]+)$/.exec(entry);
    if (!match) throw new Error('Unexpected migration tree entry');
    const [, , blob, filename] = match;
    if (!filename.endsWith('.sql')) continue;
    if (!/^\d{4}_[a-zA-Z0-9_.-]+\.sql$/.test(filename) || seen.has(filename)) {
      throw new Error('Invalid or duplicate migration filename');
    }
    const bytes = readBlob(blob);
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new Error('Empty or unreadable migration');
    seen.add(filename);
    files.push({ filename, gitBlob: blob, sha256: hash(bytes), bytes: bytes.length });
  }
  if (files.length === 0) throw new Error('No migration files');
  files.sort((a, b) => {
    if (a.filename < b.filename) return -1;
    if (a.filename > b.filename) return 1;
    return 0;
  });
  const manifestSha256 = hash(files.map((file) => file.sha256 + '  ' + file.filename + '\n').join(''));
  return {
    commit, directory: DIR, migrationCount: files.length, manifestSha256, files,
    disposition: 'COMMITTED_BYTES_ONLY_NOT_MIGRATION_AUTHORIZATION',
  };
}

function main() {
  const ref = process.argv[2] || 'HEAD';
  if (ref !== 'HEAD' && !/^[a-f0-9]{40}$/.test(ref)) throw new Error('Use HEAD or a full commit SHA');
  // CI and the documented local WSL/Linux invocation use the system Git.
  // Do not resolve an executable from a caller-controlled PATH.
  const git = (args, encoding) => execFileSync('/usr/bin/git', args, {
    encoding, maxBuffer: 16 * 1024 * 1024,
    env: { PATH: '/usr/bin:/bin', LANG: 'C', GIT_NO_REPLACE_OBJECTS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const commit = git(['rev-parse', '--verify', ref + '^{commit}'], 'utf8').trim();
  const tree = git(['ls-tree', '-z', commit + ':' + DIR], 'utf8');
  const manifest = buildManifest(commit, tree, (blob) => git(['cat-file', 'blob', blob]));
  process.stdout.write(JSON.stringify(manifest, null, 2) + '\n');
}

if (require.main === module) {
  try { main(); } catch { process.stderr.write('Migration manifest unavailable (details redacted).\n'); process.exitCode = 1; }
}
module.exports = { buildManifest };
