# RC01.05-C.3-E — Managed Backup Readiness & Evidence Registration

Date: 2026-12-28. Owner approved C.3-E for evidence registration, source reconciliation and preparation on draft PR #1287 only.

**C.3-D: OPERATOR_REPORTED_SYNTHETIC_LOCAL_PASS. C.3-E: evidence/source reconciled; managed capture HOLD. STG-05 BLOCKED / PRODUCTION NO-GO.** No managed connection, remote SQL, real backup, real restore, credential change, deployment, merge or release publication authorized or executed in C.3-E.

## Immutable evidence anchors

- RC01.03 parent: `49caa8c7a188337ea856a996b35a791226dedb5c` (PR #1284).
- Tested capture source: `b04c8f3bf69e45d383406c75845506e3ac199c9a` (PR #1287 C.3-C).
- Exact bytes of four kit dependencies matched their Git blobs at the tested commit:
  - `apps/backend/scripts/rc01-backup-capture-adapter.cjs`: `55818d82e546bf4102d9786eca3fb1c58650df5d`
  - `apps/backend/scripts/rc01-backup-harness.cjs`: `cb174cffb5e0f0f38d5b556200905097cd753080`
  - `apps/backend/scripts/rc01-backup-source-manifest.json`: `25570791246ee1ae53985416c71dd3389370b0ba`
  - `apps/backend/scripts/inf-09b-managed-baseline.json`: `86629224b75b288fa4d810392837e8946806b921`
- The source manifest binds 74 candidate migration files; the synthetic baseline contains the first 71 exact filenames.
- The three local fixture files in [rc01-c3d-local](rc01-c3d-local/) are the unchanged operator-delivered runner trio (corrected R2 integration script plus original shell scripts). SHA-256:
  - integration.cjs: `13c9c4aa701afecd3d51d21a5c9dd21a930a4f7544422a3d2ffc33106e45c7e6`
  - run-local.sh: `74c3e1e796b834cda87691894df32efbf830e9662bf6ea441eacaea8455a95a8`
  - inside.sh: `f3e5053e01a98c94182fa6228be1903cdd902ad65b27e79353028ea6a9006b6b`

The owner's terminal transcript is an operator attestation, not an independently witnessed Docker execution or a signed runtime artifact. The corrected file was delivered for replacement and the owner reported using it; source bytes were verified here, not re-hashed on the operator's machine. No dumps, keys, certificates, real row values or credentials were submitted or committed.

## C.3-D local result (operator transcript)

Docker Desktop Linux, WSL, preloaded images; PostgreSQL 17.12 / PostGIS 3.7.0 / Node 24.11.1. Image IDs reported:

- PostGIS: `sha256:6a01569e512c9a8650b51b60f167fbccc05f3604078f646b26162bddb77bcdc8`
- Node: `sha256:9a2ed90cd91b1f3412affe080b62e69b057ba8661d9844e143a6bbd76a23260f`

```text
v24.11.1
pg_dump (PostgreSQL) 17.12 (Debian 17.12-1.pgdg13+1)
LOCAL_PG_POSTGIS_FIXTURE PASS 170012 3.7.0
LOCAL_CAPTURE_AUTHENTICATED PASS 29887
LOCAL_PUBLIC_SCHEMA_TOC PASS owner=pg_database_owner skipped=1
LOCAL_PUBLIC_SCHEMA_ACL PASS
LOCAL_RESTORE_SCHEMA_LEDGER PASS 62/62 relations; 71/71 ledger; 59/59 empty app tables
{"status":"SYNTHETIC_LOCAL_PASS","network":"none","managedConnection":false,"productionData":false,"source":"49caa8c7a188337ea856a996b35a791226dedb5c","restoredRelations":62,"restoredLedger":71,"elapsedMs":3414,"scope":"schema shape and ledger transport, not real migration/managed driver acceptance"}
```

Initial local capture passed but restoration failed because template0 already contains the public schema. R2 requires exactly one public SCHEMA TOC entry and equality of its owner with the source and target owner, then comments out only that creation entry. The ACL entry is not suppressed. Restore retains --exit-on-error; afterward source/target public schema owner and effective ACL are compared exactly. No blanket ignore, DROP SCHEMA CASCADE or managed schema alteration. The fixture's 29,887 encrypted bytes and 3.414-second elapsed time are **not** a production backup size, RPO or RTO.

The local harness uses real local psql TLS (verify-full), a restricted synthetic migrator, actual exported repeatable-read snapshot and pg_dump/pg_restore. It uses an injected local psql JSON session shim (not the managed node-postgres factory) and a newly generated schema shape, not application migration SQL. The destination is a different database in the disposable cluster; it is not an independent provider recovery environment. Only fixture public schema shape/owners/column names, public schema ACL and migration filename transport were compared. Full table ACLs, types, constraints, indexes, functions, view semantics, RLS policy, ledger timestamps, real migrations, provider extensions/configuration, privileges and actual user/Storage data integrity are not qualified by this run.

## C.3-E independent offline source verification

At exact tested HEAD, re-fetched nine source/test blobs; local Git hashes matched 9/9. Re-ran 12 adapter + 11 harness + 4 historical offline tests using the pinned 74-file manifest under Node 24.24.0: 27/27 PASS, zero failed/skipped. R2 and both shell scripts syntax checked; Docker/PostgreSQL test was not rerun here. No production/source adapter edits, migration edits, CI configuration or deployment; new files only. CI intentionally suppressed with [skip ci] for this evidence-only update; no new CI success claimed.

## Managed backup readiness decision

The capture goal is a minimal, encrypted **staging public schema + migration ledger** recovery artifact, not full Supabase backup. Real schema definitions may contain sensitive information even if all application tables are empty. Do not push archives, decrypted metadata, keys, logs or credentials to GitHub. All readiness observations below must be fresh before capture; historical facts are not current state.

| Requirement | Status / mandatory action |
| --- | --- |
| Candidate source, synthetic transport | PASS within scope above; no managed acceptance |
| Staging identity and isolation | Historical C.2 only: NEXUS-STAGING, direct TLS, recorded catalog; re-attest exact staging identity, isolated backend/runtime and Data API exposure; production excluded |
| Role & TLS | Pending: existing `nexus_staging_migrator`, no role escalation, direct endpoint, trusted CA + hostname verification, read-only repeatable-read transaction, no parent membership/elevated rights; actual managed driver not tested |
| Catalog & ledger | Historical 62 relations, 71/74 ledger entries. Pending actual read-only revalidation of exact owner/kind/columns and names. Missing 0077_account_cleanup_outbox.sql, 0079_user_ugc_terms_acceptances.sql, 0080_function_search_path_hardening.sql are baseline exclusions, not permission to apply migrations |
| Empty-only classification | Pending: counts only, all 59 app tables and auth.users/storage.buckets/storage.objects zero, exact migration ledger. If missing privilege, nonzero count, RLS ambiguity or drift: STOP. Do not broaden grants, use admin fallback, select user rows or silently downgrade scope |
| Toolchain | PG17.12+ compatible pg_dump verified locally only; real driver/CA, direct route and provider extension dependencies unverified. Qualify actual driver with local synthetic TLS negative tests separately without weakening managed allowlist |
| Key & archive handling | Pending: private operator-owned destination outside repo/cloud sync, independent protected key custody, sufficient capacity, authenticated manifest, no overwrite, backup retention/deletion policy; do not generate or exchange real secrets here |
| Recovery acceptance | Pending separately approved actual capture then isolated restore/readback with exact owner/ACL and semantic parity; roles, sequence state, other schemas, extension configuration and Storage expressly excluded from this narrow artifact; assess additional coverage before release. Never restore into live staging or production in this gate |
| Release | STG-05 BLOCKED; production signing, Google Play rollout and merge remain unauthorized |

## Next decision — separate approval required

Proposed C.3-F: read-only managed staging readiness preflight (no capture, pg_dump, exported snapshot, files containing database contents, real restore, writes or credential changes). Revalidate staging identity and isolation, existing role/verified TLS, read-only catalog/ledger and count-only classification, plus operator toolchain/key-custody checklist. No user rows or secrets in evidence. If actual driver or required privilege is unavailable, stop and report the blocker; do not connect as another role or change infrastructure. This document does not authorize or execute C.3-F. After preflight and necessary local driver qualification, an explicit independent decision is required for restricted managed capture and subsequent disposable restore. No release gate bypass.

STG-05 BLOCKED / PRODUCTION NO-GO.
