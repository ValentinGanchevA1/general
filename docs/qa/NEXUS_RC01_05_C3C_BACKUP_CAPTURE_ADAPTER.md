# RC01.05-C.3-C — guarded capture adapter (source only)

**DRAFT / OFFLINE SYNTHETIC TESTS ONLY / NO MANAGED CAPTURE OR RESTORE AUTHORIZATION.**
Parent: PR #1287 at `db7b561abbf8ad232353e1f8a46a6aec04bd7c73`; underlying RC01.03 at `49caa8c7a188337ea856a996b35a791226dedb5c`. This extends the C.3-B offline guard; historical archive harnesses, migration fixtures and workflows remain unchanged.

## Guarded capture design

- Exact 74-file manifest; 71 expected ledger names; 62 non-extension relations, their exact kinds, owner and column names. No unknown app tables or unreviewed migration rows. Empty-only application inventory (all 60 ordinary tables except the 71-row migration tracker must have zero rows), auth and Storage counts must be zero; nonempty reference rows also stop the gate. No real data was queried or captured during C.3-C.
- Restricted identity: direct `db.dvpgvchvackudnjyosag.supabase.co:5432/postgres`, existing `nexus_staging_migrator`. No pooler, admin, runtime login or production target is accepted. No implicit environment credentials or connection URL. The separate real dependency factory requires explicitly supplied password and verified CA PEM; fixes certificate verification for Node pg and libpq verify-full. The actual CA, network path, role authentication and managed catalog privileges are not attested by synthetic tests.
- Inventory and exported snapshot share one repeatable-read read-only transaction. Check actual PostgreSQL 17 identity, nonprivileged login with no parent memberships, TLS, read-only and row_security=off (fail instead of silently counting only RLS-visible rows). Catalog/column scope must match. Only after all metadata passes does the adapter export the snapshot. No SQL writes or user-row reads in the inventory; counts and migration filenames only.
- Two positive-scope PG17 custom dump streams use **the identical exported snapshot**: `--schema-only --schema=public` and `--data-only --table=public.schema_migrations`. No blanket table data, large objects, auth/storage data or sequence values are selected. This deliberately does not constitute a full database/Storage backup; valid schema metadata may itself contain sensitive definitions, so handling and scope must still be reviewed. Never bypass snapshot errors, role boundaries or certificate verification.
- Real process design: fixed binary /usr/bin/pg_dump version 17.12+ within major 17, fixed allowlisted args, no shell, restricted subprocess env, temporary mode-0600 pgpass and CA files in a private directory, no password in argv/environment, stderr discarded, bounded SQL/process timeouts. Parent database session remains open until both child processes exit successfully; interrupted iteration kills the child. Rollback and session/temporary credential cleanup must finish before encrypted archive publication. No existing output is overwritten.
- Framed plaintext inside the existing authenticated C.3-B envelope: ASCII `NEXUS-RC01-PGDUMP-BUNDLE-V1\n`, then two ordered sections (schema, ledger). Each contains big-endian unsigned 32-bit chunk length followed by bytes (1 MiB maximum per chunk), ending with zero length. No additional sections/trailing bytes. First 5 bytes of each section must be PGDMP; this is a format sanity check, not pg_restore validation. AES-256-GCM ciphertext is streamed directly, SHA-256 recorded, final publication is atomic/no-overwrite. The future restore reader must authenticate the entire envelope **before** trusting/decrypting sections for use, reject malformed framing and validate both custom archives. No restore reader/executor is included.
- The adapter exposes no executable CLI; direct execution exits 2. `createPgDependencies` is separate and not constructed/called in tests. No automatic workflow changes, pg_dump subprocess, real pg connection, credential lookup, backup or restore ran during this review. A future invocation must be explicitly approved; code and flags do not confer permission.

## Offline verification

```sh
NEXUS_ARCHIVE_TEST_MANIFEST=apps/backend/scripts/rc01-backup-source-manifest.json \
  node --test apps/backend/scripts/rc01-backup-capture-adapter.test.cjs \
  apps/backend/scripts/rc01-backup-harness.test.cjs \
  apps/backend/scripts/staging-logical-archive.test.cjs
```

Local Node 24.24.0: 12/12 adapter tests, 11/11 offline harness and 4/4 historical tests PASS, 0 skips/failures. Fake SQL session and fake dump streams validate exact args, transaction ordering, scope, redaction, early failure, process exit/cancellation and no ciphertext publication on failure. No real pg_dump binary or actual pg driver/TLS/snapshot path has been exercised. Only synthetic encrypted test artifacts in disposable private dirs, cleaned up.

## Remaining hold

Separate local toolchain qualification and disposable PostgreSQL integration/restore rehearsal are required before considering managed capture. Verify migrator can safely inspect auth/storage counts without broadening permissions (otherwise stop and review an independently trusted readiness source). Attest actual CA trust, patch-level tools, extension dependencies/owners/ACLs and data handling. Revalidate fresh ledger and catalog, confirm a private external output directory/key and data classification, obtain explicit managed capture authorization. Do not select or restore to Production or the live staging project. Verify schema+ledger recovery semantics and explicitly account for excluded sequence state, roles, extension configuration, other schemas and Storage objects. No measured RPO/RTO yet.

STG-05 BLOCKED / PRODUCTION NO-GO.
