# NEXUS — G88 production reconciliation evidence (2026-12-06)

**DRAFT / P0 NO-GO. Offline evidence only. No execution authorization.**

Audited Supabase G88 catalog via explicit read-only transactions on 2026-12-06; live Render deploy `dep-dcan2q5g1s2s73bml560`, master `866b15ea736e6472f620be82ec02c174ad745e8a`. The actual Render database connection target is not independently bound to this catalog. No production backup or restore is verified. No SQL statements were executed by this new offline package.

## Evidence contract

[Machine-readable manifest](./NEXUS_G88_PRODUCTION_RECONCILIATION_EVIDENCE_2026-12-06.json) records 85 ledger filenames, 72 exact master migration Git blobs and SHA-256 byte fingerprints, 71 matching names, 14 ledger-only names, one missing 0079; all 14 original timestamps and immutable Git source candidates plus partial catalog observations. The observed name set equals the unchanged historical 85-name fixture. The 15 historical source candidates (including restored 0076) were re-fetched at their original immutable refs and all blob identifiers matched. This verifies candidate sources, **not executed SQL bytes**: G88 ledger has no checksum. The November sources remain historical evidence.

| Category | Finding |
| --- | --- |
| 0036/0037/0038 | Historical renames; comment-only body difference documented, no runtime alias authorization |
| 0051 event reviews | Early PR #818 source differs from repeat-safe 0052; enabled trigger observed, full semantic equivalence unknown |
| 0054 PostHog | Archived PR #829 head bfae85de, exact candidate Git blob equals current 0062; executed bytes unknown |
| 0069 | Draft #1060 source and table/FKs/pending index observed; activation, ACL and execution lineage unknown |
| 0072–0077 | Draft/preview candidates; two identical-blob renumbering pairs, not permission to replay or collapse rows |
| 0076 | Restored master file, ledger present; Git candidate exact match, not checksum of production execution |
| 0079 | Ledger absent and public.user_ugc_terms_acceptances absent; legacy version-only user_terms_acceptances present |

The legacy Terms table has no hash, RLS disabled, checked anon/authenticated table/column access absent, service_role access present. Do not copy consent with an invented content hash. Require fresh affirmative hash-bound acceptance. Three aggregate adult privacy violations were zero at observation; users.visibility DEFAULT public persists. Preserve adult-only effects; do not activate Dating or room revocation outbox. No individual account data or credentials in the package.

## Offline verification

```bash
node --test apps/backend/scripts/production-reconciliation-evidence.test.cjs
node apps/backend/scripts/production-reconciliation-evidence.cjs
# Valid snapshot intentionally exits 2; invalid/changed evidence exits 1.
```

The validator pins SHA-256 fingerprints of all 72 master migration files and six protected runner/guard/fixture/source-inventory files; Git blob identifiers are retained as source provenance metadata, not used as a weak integrity hash. It recomputes sets, verifies exact historical candidate mapping, refuses altered authorization claims, and has no database client or execution path. It is an evidence consistency test, not a signature, live catalog attestation or proof of recovery. The real guard is tested with a mock that rejects anything other than two expected SELECTs. Preserve guard behavior and original SQL bytes. Do not import this manifest into the runner as an allowlist.

## Remaining gates

- R01/R04: evidence package and offline CI; source provenance mapped, actual execution provenance partial.
- R02: privately verify actual Render database host/port/database/user and provider separation.
- R03: separately approve production-only encrypted logical backup and isolated restore; verify extensions, ACL, data handling, measured RPO/RTO.
- R05: reproduce the exact 85-name ledger and schema shape on a disposable target with synthetic data; prove postconditions without replaying unknown production SQL.
- R06: review forward-only reconciliation and explicit 0079 plan; preserve all historical ledger records and guard.
- R07: test hash-bound fresh consent, wrong hash, idempotency, protected endpoint rejection and ACL.
- R08: separate owner approval for exact execution SHA, recovery point, lock window, rollback and deployment. Until then **PRODUCTION NO-GO / STG-05 BLOCKED**.

Related: [November reconciliation](./NEXUS_MIGRATION_RECONCILIATION_15_NAMES_2026-11-10.md), [historical runbook](./NEXUS_PRODUCTION_MIGRATION_DRIFT_READONLY_REHEARSAL_2026-11-10.md), [historical source manifest](./NEXUS_G88_15_SQL_SOURCE_CANDIDATES_2026-11-11.json).

## PROD-R05 synthetic rehearsal candidate

Prior exact-head `bbffc79ff62831341fe2021dd9d8b53ca79c2313` passed 8/8 workflows and SonarCloud (zero new issues/hotspots); Backend job [146156873617](https://github.com/ValentinGanchevA1/general/actions/runs/47673188882/job/146156873617) confirms 8/8 offline SHA-256 regression tests. The SHA-1 alert is resolved/outdated.

The new dedicated PR-only PG17 job uses a loopback service, run-specific disposable identity, empty public catalog preflight and no provider credentials. It constructs a **synthetic subset**, not a recovered schema: all 85 historical filenames, 14 recorded timestamps and synthetic timestamps for the other 71; three synthetic users (adult, unknown DOB, underage), one version-only consent, representative legacy relations, constraints, indexes and no-op marker triggers. No historical SQL replay or 0079 execution. Real runner receives only the exact two read queries and must reject 14 unknown names; before/after normalized catalog, ledger, users and legacy consent snapshots must match. Whole fixture transaction rolls back and public catalog must be empty afterwards. The actual source SHA-256 inventory remains enforced. Fresh CI required.

Not a full production schema equivalence test: marker triggers do not implement business logic; representative constraints/indexes are not exact complete ACL, extension, RLS or application contracts. No PostGIS-specific behavior tested, no real backup or provider connection. Production identity, verified recovery, full postconditions and separately approved forward-only plan remain open. No execution authorization.
