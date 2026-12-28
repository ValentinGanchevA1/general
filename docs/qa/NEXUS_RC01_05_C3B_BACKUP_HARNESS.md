# RC01.05-C.3-B — offline backup harness candidate

**SOURCE_ONLY / NOT_CAPTURE_AUTHORIZATION / STG-05 BLOCKED / PRODUCTION NO-GO.**

Parent: PR #1284, commit `49caa8c7a188337ea856a996b35a791226dedb5c`. Do not merge to master, deploy, alter credentials, connect to managed services, export real data or restore anything under this approval.

## Evidence and design

- The committed `rc01-backup-source-manifest.json` is the metadata-only manifest from RC01.03 GitHub Actions artifact 17904187891. Its 74 ordered filename/blob pairs were compared to the exact parent's `qa-gate-2-3c-manifest.json`; all matched. The aggregate SHA-256 was independently recomputed as `8186a79ef55123ee5c7fa32a9f0a0ab4ffc62bf7bee04832298013a8a10ea9fb`. It is a pinned CI evidence fixture, not evidence that the remote database contains the applied bytes.
- The 2026-12-28 catalog acceptance found 71 distinct applied filenames, no unknown/duplicate names, and the same three missing SQL files: 0077 account cleanup outbox, 0079 Terms acceptance, 0080 function search path hardening. The historical 62-relation catalog fixture is preserved. The fresh audit found the same relation set.
- The old `staging-logical-archive.cjs` and tests remain untouched. That older capture tool's 72-file manifest is intentionally incompatible with the new 74-file candidate.
- The new harness accepts only exact RC01 manifest metadata, the exact 71-name ledger and known 62 relation names. It fails closed on a different project, role, manifest, TLS/read-only/snapshot assertion or unknown relation.
- Conservative initial data policy: every one of the 60 ordinary application tables must have zero rows except the 71-row migration tracker; auth users, storage buckets and storage objects must be zero. Nonempty seed/reference rows also block the gate. This is intentionally narrower than a synthetic-data classification policy. Review any nonzero data and its handling separately; do not relabel or delete rows to pass. No row counts were queried by this source-only PR.
- The proposed restricted source identity is the existing `nexus_staging_migrator`, not administrative `postgres` or the runtime login. Its actual login, TLS certificate chain, necessary backup privileges and access to managed-inventory metadata are untested; a separate approved adapter/attestation is required. Do not grant privileges to make this offline gate pass.
- `sealSyntheticStream` is an offline encryption primitive, not a backup command. It accepts a supplied binary stream, writes authenticated AES-256-GCM ciphertext directly to a private 0600 temporary file (no plaintext output file), computes the encrypted SHA-256, then publishes via a no-overwrite hard link in a private owned non-symlinked directory. The caller must supply a separately generated 32-byte key; keys are not persisted by the harness. A fresh 96-bit nonce is generated per seal. The temporary directory is cleaned on success/failure; the local copy of the key is zeroed, not the caller's key. Use a fresh key per actual archive in a future separately approved adapter. Never upload the key or a dump to GitHub.
- Format v1: ASCII header (magic, fixed commit, manifest digest, newlines), 12-byte nonce, AES-256-GCM ciphertext, 16-byte tag; header is authenticated additional data. Decryption/authentication is tested in memory with synthetic fixtures only. No restore implementation exists.
- Offline metadata is caller-supplied. The harness cannot attest real DNS, privileges, TLS, a consistent shared database snapshot, data classification or archive contents. It does not import pg/execute pg_dump or pg_restore, read connection URLs, or open a network connection. Direct CLI execution fails closed with exit 2. A future adapter must bind the same verified repeatable-read read-only snapshot to inventory and dump, verify object ownership/ACLs, use a selected PG17 compatible patch-level toolchain with verified TLS, and stream ciphertext to an approved private directory outside the repository. No permission is implied by a successful offline plan.

## Offline verification

Run from the repository root, with no credentials or provider state:

```sh
node --test apps/backend/scripts/rc01-backup-harness.test.cjs
NEXUS_ARCHIVE_TEST_MANIFEST=apps/backend/scripts/rc01-backup-source-manifest.json \
  node --test apps/backend/scripts/staging-logical-archive.test.cjs
```

Local review at the exact parent plus these draft files (Node 24.24.0, empty environment except PATH/HOME and test fixture path): 11/11 new tests and 4/4 historical tests PASS. Synthetic encryption output was written only to private disposable test directories and removed. No real backup, database/network connection, restore or remote SQL executed. GitHub CI is not evidence of this local run unless separately observed; no workflow changes are included.

## Execution hold

Before a managed backup: approve a separate source-only capture adapter and independently verify the data-handling classification, actual restricted access, TLS, source metadata, backup scope including roles/ACL and managed schema exclusions, local secure key/storage/tooling, and failure isolation. PostgreSQL dump does not contain Storage object bytes. A public-schema archive cannot by itself certify full Supabase recovery. Before restore: separate approval, tested disposable target with no ports/outbound provider integrations, compatible extensions, authenticated decrypt before use, no ownership/ACL stripping, compare ledger and scoped schema and rehearse the three missing migrations. Actual measured RPO/RTO and restore evidence remain pending. No production data permitted.
