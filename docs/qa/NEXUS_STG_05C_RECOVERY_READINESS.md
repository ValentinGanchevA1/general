# STG-05C — Staging recovery readiness (2026-12-06)

Status: C.1 LOCAL PREPARATION PASS (operator evidence); actual backup/restore PENDING / STG-05 BLOCKED / PRODUCTION NO-GO. DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION.

Source: NEXUS-STAGING project dvpgvchvackudnjyosag, PostgreSQL 17.12, 71 applied migration filenames; reviewed Git head 05cb2366660172528ec8d58753b7a2fa752cc97e has 74 SQL files and 21/21 successful workflows. No backup or restore is attested by those workflows. No production data may be copied. The historical [November restore preflight](NEXUS_G88_STAGING_RESTORE_PREFLIGHT_2026-11-11.md) concerned a different source (G88, 85 names); its inventory and production-source procedure do not apply here.

## Recovery gate

1. Operator checks the exact staging project's Database > Backups dashboard for available recovery points, timestamps, retention and restore options. Record only non-sensitive metadata. Provider backup inventory is not exposed by the connected tools used in this audit. No restore button should be pressed.
2. Select a verified encrypted staging-only backup route. If managed backups are unavailable, plan a logical backup with PostgreSQL 17 compatible tooling and verified TLS; review Supabase roles, schema, data, extensions, auth/storage customizations and managed-schema exclusions. Never put URLs, secrets, dumps or user rows in GitHub/CI. A logical dump must be reviewed for credential material and encrypted before retention. Separate Storage object recovery from database metadata.
3. Obtain explicit approval for backup handling and isolated restore execution. Restore only to a separately verified disposable target, never G88 or the live NEXUS-STAGING project; disable provider side effects and isolate networking. If staging contains non-synthetic data, stop until approved handling and sanitization are established. No real provider credentials in CI.
4. Verify the restored exact 71-name ledger, schema objects, constraints, extension compatibility, owner/role memberships and effective ACLs; compare private row counts where authorized, not row contents. Rehearse forward application of only 0077_account_cleanup_outbox.sql, 0079_user_ugc_terms_acceptances.sql and 0080_function_search_path_hardening.sql against the restored disposable baseline, including rerun behavior and rollback/recovery. Do not edit historical migrations or stamp the ledger.
5. Document observed recovery duration, recovery point, manifest, scope, limitations, and secure evidence location. Record operator approval and recovery acceptance separately from migration and ACL change authorization. A dump existing or green synthetic bootstrap alone is insufficient.

Official references: https://supabase.com/docs/guides/platform/backups and https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore.

## Recovery acceptance (all remaining items pending)

- [ ] Verified backup metadata and scope; storage/role recovery caveats reviewed.
- [ ] Isolated restore target identity and data handling approved.
- [ ] Actual restoration succeeded and 71-name baseline verified.
- [ ] Disposable forward migration and ACL recovery rehearsal accepted against restored baseline.
- [ ] Measured recovery evidence and operator sign-off recorded.

No backup created, downloaded or restored by this documentation change. No managed SQL mutation, credential rotation, deployment or merge authorized.

## Backup route decision — operator evidence 2026-12-06

Operator-provided Database Backups screenshot shows Free Plan does not include scheduled project backups. The screenshot does not display the project reference, so attribution to NEXUS-STAGING is based on the operator's ongoing task. Selected route: staging-only logical backup, encrypted local retention and isolated restore rehearsal. No plan upgrade requested. PITR and actual recovery points are not attested by this screenshot.

CI at 675296ace2b14874fc73e018c5cb05d38a75979c: 21/21 workflows successful, including [staging rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47625007877) and [Android Build](https://github.com/ValentinGanchevA1/general/actions/runs/47625007822). This is not backup evidence.

### Local preparation (no managed connection)

Use a trusted WSL/Linux terminal and Docker. Check Docker daemon availability, PostgreSQL 17 compatible client tooling, encryption tooling, free disk space and a private backup directory outside the repository. Verify the pinned checkout and migration manifest. Review the current Supabase logical backup guide for managed-schema exclusions. Do not reuse the production credentials or the screenshots as credential sources.

Before export, independently verify staging project identity, verified TLS, selected backup account privileges, and whether staging contains non-synthetic data. Obtain explicit backup-handling approval. Before restoring, verify a fresh local PostgreSQL 17/PostGIS target with no published port, no production credentials, and no outbound provider side effects; use an isolated container/network. A plain PostGIS restore is not automatically equivalent to a Supabase restore; stop on missing managed roles/extensions/schemas and document scope. Preserve role ownership/ACL evidence separately, never silently drop ACL/ownership to obtain a passing restore. Encrypt dumps before retention, keep encryption keys separately, record a checksum of the encrypted artifact, and never upload the artifact to GitHub. Compare the restored 71 exact filenames and scoped metadata before running any forward rehearsal. Keep all managed changes held.

## STG-05C.1 — Local recovery preparation: operator PASS (2026-12-06)

Evidence supplied by the operator from Windows 10 / Ubuntu WSL2 / Docker Desktop, not independently executed or inspected by the reviewer. Run ID `20261206T133620Z-87204814`.

| Check | Observed result |
| --- | --- |
| Local container | `nexus-stg05c-20261206T133620Z-87204814` |
| Dedicated volume | `nexus-stg05c-20261206T133620Z-87204814-data` |
| Local database | `nexus_stg05c_restore` |
| Image digest | `postgis/postgis@sha256:01a6a70e41e6c4467c8f55f6063555ed72db2d6662cd0d571040d42eadaeb6f6` |
| PostGIS | 3.5.2, installed |
| Client tooling | pg_dump / pg_restore 17.5 |
| Network / ports / listener | none / 0 / TCP disabled |
| Empty application target | public.users and public.schema_migrations absent |
| Identity check | PASS; LOCAL PREFLIGHT PASS |
| Synthetic encryption / decryption / SHA-256 | PASS / PASS / PASS |

The first initialization preflight failed closed; a subsequent read-only check on the existing container passed. The precise root cause was not independently established. The operator supplied the final `evidence/preflight.txt` and `evidence/encryption-test.txt` output. Encryption tested synthetic text only; no real dump, export or restore. Local evidence remains outside the repository. No passwords, keys, raw logs or backup files retained here.

**C.1 PASS is preparation only.** Managed source is documented as PostgreSQL 17.12; local clients report 17.5. Before any approved backup/restore, review a current compatible patched PostgreSQL 17 image and verify actual extension versions, managed schemas, roles, ownership and ACL compatibility. Image digest identifies the pulled image, not independent supply-chain trust approval.

| Recovery step | Status |
| --- | --- |
| C.1 Local preparation | PASS (operator evidence) |
| C.2 Managed identity / TLS / backup-role and data-handling attestation | NEXT / OPEN |
| C.3 Encrypted staging-only export | HOLD — separate approval required |
| C.4 Isolated actual restore | HOLD |
| C.5 Verify exact historical 71-name ledger | HOLD — refresh source evidence first |
| C.6 Forward rehearsal against restored baseline | HOLD |
| C.7 Measured recovery / operator sign-off | HOLD |

Latest tested candidate `147d786e4dc0d7f80704d46b89eb2553911a967f`: 21/21 workflows successful, SonarCloud QG PASS, 32 successful and 4 skipped checks. [Disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47646622236). This is separate CI evidence, not a managed backup or recovery point. See the [blocker tracker](NEXUS_STG_05_BLOCKER_TRACKER.md) for separate local API acceptance evidence and outstanding gates.

Disposition: LOCAL_PREPARATION_ONLY / DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION. No managed connection, backup export or actual restore reported. STG-05 remains BLOCKED; PR #1243 remains DRAFT/HOLD.
