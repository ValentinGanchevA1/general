'use strict';

/** Offline lexical review index, not SQL parsing or authorization. */
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const rules = [
  ['acl', /\b(?:GRANT|REVOKE|ALTER\s+DEFAULT\s+PRIVILEGES)\b/gi],
  ['rls', /\b(?:ROW\s+LEVEL\s+SECURITY|(?:CREATE|ALTER|DROP)\s+POLICY)\b/gi],
  ['privilegedRoutine', /\bSECURITY\s+DEFINER\b/gi],
  ['extension', /\b(?:CREATE|ALTER|DROP)\s+EXTENSION\b/gi],
  ['roleOrOwnership', /\b(?:(?:CREATE|ALTER|DROP|SET|RESET)\s+ROLE|OWNER\s+TO|SET\s+SESSION\s+AUTHORIZATION)\b/gi],
  ['searchPath', /\bsearch_path\b/gi],
  ['view', /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\b/gi],
  ['routine', /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\b/gi],
  ['trigger', /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\b/gi],
  ['dynamicSql', /\b(?:EXECUTE|DO)\b/gi],
  ['managedSchema', /\b(?:auth|storage|vault|realtime)\s*\./gi],
];

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function indexSql(bytes) {
  const sql = bytes.toString('utf8');
  return rules.flatMap(([kind, pattern]) => {
    const lines = [...sql.matchAll(pattern)].map((match) =>
      sql.slice(0, match.index).split('\n').length);
    return [...new Set(lines)].map((line) => ({ kind, line }));
  });
}

function reviewManifest(manifest, readSql) {
  if (manifest?.directory !== 'apps/backend/migrations' ||
      !/^[a-f0-9]{40}$/.test(manifest.commit) ||
      !Array.isArray(manifest.files) || manifest.files.length === 0 ||
      manifest.migrationCount !== manifest.files.length) {
    throw new Error('Invalid migration manifest');
  }
  const seen = new Set();
  const files = manifest.files.map((file) => {
    if (!/^\d{4}_[a-zA-Z0-9_.-]+\.sql$/.test(file.filename) || seen.has(file.filename)) {
      throw new Error('Invalid or duplicate migration filename');
    }
    seen.add(file.filename);
    const bytes = readSql(file.filename);
    if (!Buffer.isBuffer(bytes) || bytes.length !== file.bytes || digest(bytes) !== file.sha256) {
      throw new Error('Migration bytes differ from reviewed manifest');
    }
    return { filename: file.filename, sha256: file.sha256, markers: indexSql(bytes) };
  });
  const fingerprint = digest(manifest.files.map((file) => file.sha256 + '  ' + file.filename + '\n').join(''));
  if (fingerprint !== manifest.manifestSha256) throw new Error('Manifest fingerprint mismatch');
  const totals = Object.fromEntries(rules.map(([kind]) => [kind,
    files.reduce((sum, file) => sum + file.markers.filter((marker) => marker.kind === kind).length, 0)]));
  return {
    commit: manifest.commit,
    manifestSha256: fingerprint,
    migrationCount: files.length,
    totals,
    files,
    disposition: 'LEXICAL_REVIEW_INDEX_ONLY_NOT_BOOTSTRAP_AUTHORIZATION',
  };
}

function main() {
  const manifestPath = process.argv[2];
  if (!manifestPath) throw new Error('Manifest path required');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const directory = join(__dirname, '..', 'migrations');
  const report = reviewManifest(manifest, (filename) => readFileSync(join(directory, filename)));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

if (require.main === module) {
  try {
    main();
  } catch {
    process.stderr.write('Migration security index unavailable (details redacted).\n');
    process.exitCode = 1;
  }
}
module.exports = { reviewManifest, indexSql };
