# NEXUS Release First — Phase II.2: migration collision and three-way reconciliation

**2026-12-07 · REVIEW ONLY · STG-05 BLOCKED · PRODUCTION NO-GO**

Owner authorization covers audit, proposal and documentation on PR #1263 only. No merge, close, deploy, remote SQL, credentials, migration edits/renames, rebase or release-gate bypass. The implementation proposal below is not authorization to execute it.

## Pinned references

- c2: `6d0ac08a333c5794ccc251da12edec190a434cc9`
- target: `d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b`
- master: `866b15ea736e6472f620be82ec02c174ad745e8a`
- integration: `4981fb18d435c7032d15e01efcfe0814ce5078f2`
- mb: `c7e0d161f83b931ab573d4eb9832081cc180f447`
- ib: `d2e13b7a114ab4ff9ea2468cd045b12dcfaf5c44`

PR #1228 remains Draft, actual target qa/stg-04j-c-integrated-candidate. The raw PR API reports mergeable=false/dirty. Independently of the compare ahead count, traversal of parent references from all three paginated raw GitHub compare results (100+100+13 unique commits) reaches target from C2. Compare reports 213 ahead/0 behind; against master 216 ahead/131 behind; against #1243 79 ahead/237 behind. Raw PR and ancestry evidence disagree about mergeability. Local credential-free git ls-remote failed DNS resolution; no independent local object graph or merge simulation completed. Recheck exact refs and perform offline merge-tree review before acceptance. No remote ref changes.

## Migration provenance

| Source | Introduced commit (UTC) | Git blob |
| --- | --- | --- |
| 0080_function_search_path_hardening.sql | d934754f074db09a33fc037d9670b131391405fd (2026-12-05 21:51:46) | 6178ccf19d13de02a550f73569f47afbd1b43115 |
| 0080_account_deletion_capability.sql | 861a3b51fa46bb01acb23664c3c98fddadde2dfd (2026-12-06 15:35:49) | 3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0 |

Git path history returns one introducing commit per path. Re-fetch at each introducing commit matches the pinned candidate blob. Search-path migration pins five functions (slugify, review update, event attendee Pulse share, PostHog deletion queue, DM membership sync); C2 atomic deletion migration defines restricted delete_account_atomic and updates claim/finish cleanup. They are complementary, not substitutes.

Migration tree counts: target=71, master=72, c2=74, integration=74. C2/integration common identical paths=73, union=75. Duplicate prefixes in union: 0080: 0080_account_deletion_capability.sql, 0080_function_search_path_hardening.sql. Existing common master migration blobs remain identical. Both branches share 0077_account_cleanup_outbox.sql and 0079_user_ugc_terms_acceptances.sql.

[Production archive #1261](https://github.com/ValentinGanchevA1/general/blob/efedbb227c8666f8f63c23661850b4aab4a89c69/docs/qa/NEXUS_G88_PRODUCTION_RECONCILIATION_EVIDENCE_2026-12-06.json): 85 recorded ledger filenames, no 0080 prefix, historical 0077_adult_only_rc1_visibility.sql present (distinct from candidate outbox 0077). The archived source says 71 master matches, 14 ledger-only, 0079 missing; exact Render target binding and executed SQL bytes unverified. No new database query; no assertion that managed staging or every environment has never applied either 0080. Chronological priority is not execution provenance. Do not repair the 0077 or other historical production drift by renaming, replaying or stamping entries.

## Guard and test dependency review

| Source path / scope | Verified dependency and required preservation |
| --- | --- |
| apps/backend/scripts/check-migration-prefixes.mjs | Duplicate four-digit prefixes fail exit 1; retain guard. |
| apps/backend/scripts/migrate.js and migration-history-guard.js | Existing RENAMES are historical only; guard rejects unknown/untracked history before writes. Do not add a blanket alias, delete tracker rows or relax fail-closed behavior. |
| apps/backend/scripts/staging-migration-manifest.cjs | SHA-256 over exact SQL bytes and ordered filenames. Preserve historic digests; only a separately reviewed new manifest may describe a new candidate. |
| apps/backend/scripts/qa-gate-2-3c-manifest.json | Each candidate pins 74 paths, differs at final 0080 blob. Reconcile ACL/relation contract and new path set; not a blind digest replacement. |
| apps/backend/scripts/qa-gate-2-3c-runtime.cjs | Both pin 74 filenames and 71/72/73 prefix digests; integration verifies five pinned functions and four trigger bindings; C2 validates capability manifest. Preserve both sets of assertions. |
| apps/backend/scripts/qa-staging-outbox-upgrade.cjs | Both assume last three migrations and 71-file baseline; #1243 additionally tests 73→74 INF-10 with rollback, owner/ACL/OID/trigger identity. Future tests must explicitly enumerate approved sequence and verify each transition, not rely on slice(0,-3). |
| apps/backend/scripts/staging-logical-archive.test.cjs and archive guard | Both reject newer capture manifests and reconstruct pinned historical 72-file test fixture/71 baseline. Preserve refusal and historical capture authorization. New candidate must not grant archive capture permission. |
| .github/workflows/staging-role-rehearsal.yml | Independent Git byte/hash checks assert 74 entries, exact 0077/0079 and branch-specific 0080; #1243 INF-09C and C2 worker attestation tests must both survive. |
| apps/backend/scripts/qa-gate-2-3d-http.cjs and worker/runtime attestation | Preserve atomic rollback, live-subject guard, worker direct-operation denial and restrictive effective ACL/TLS checks; no automatic role provisioning. |
| #1261 production evidence validator | Separate protected historical 72-master-file evidence; never import into migration runner as allowlist. |

C2 independent CI manifest SHA256 fb2dee8427253f4420c09848e94600f6f5ee57338cff3371f924c03769763e5d; #1243 disposable CI checkout aec6ec053ab966f2cb3d45f963c2c6390936a805 manifest 8186a79ef55123ee5c7fa32a9f0a0ab4ffc62bf7bee04832298013a8a10ea9fb. Common 73-file prefix b4bb70e68b1267efa3b3b91f44b152e94767dbed75cc45ed85cfe5f57720f626. These are historical reviewed evidence, not interchangeable.

## File-level three-way matrix

Generated from six complete, non-truncated GitHub recursive tree responses (path, file mode and full object ID compared). Each row contains an exact path and display prefixes of object IDs; use pinned refs for full objects. A path is included if changed in any of the three comparisons. This is a conservative structural matrix, not a semantic review or a merge-conflict simulation; rename detection is not inferred. SAME_FINAL means both changed relative to ancestor and ended with identical object/mode; C2_ONLY/OTHER_ONLY means one side changed; BOTH_DIFFER means both changed and differ, requiring manual hunk-level review. Missing is represented by —. Actual target is its own ancestor per parent traversal. For master use mb; for #1243 use ib. Risk category is heuristic triage; security changes, tests and deletions still need human review regardless of classification.

| Comparison | C2 only | Other only | Same final | Both differ |
| --- | ---: | ---: | ---: | ---: |
| master | 120 | 111 | 28 | 33 |
| #1243 | 25 | 183 | 28 | 34 |
| actual target | 177 | 0 | 0 | 0 |

## Proposed unified candidate (NOT approved to implement)

1. Freeze refs; independently confirm local Git ancestry and conflict simulation. Keep original #1228 and #1243 unchanged; do not merge #1199. Use a new isolated master-based candidate only after approval. Re-evaluate the exact master at execution.
2. Resolve migration numbering from evidence. If separately authorized target/ledger review proves neither 0080 has been applied to any relevant persistent environment and 0081 is free/reserved, prefer retaining the earlier INF-08 0080 name and proposing a new unique filename for the unchanged account-deletion SQL (e.g. 0081). If one has been applied, preserve its original filename and exact bytes; review a new forward-only path for the other. If both have been applied in different environments, stop: design explicit environment-specific provenance/recovery and forward reconciliation; no automatic aliases, edits or replays. No number is approved in this review.
3. Preserve all common historical bytes, original Git commits and evidence. Review full 75-path candidate manifest only after naming decision; retain original 71/72/73/74 baseline evidence and archive refusal tests. No production ledger repair by this candidate.
4. Work through matrix BOTH_DIFFER paths first: auth/Terms/session epoch, Redis transport/readiness, realtime/privacy, account deletion/cleanup, mobile credential fencing and shared contracts. Then review one-sided changes and same-final invariants. Preserve master release/legal/age/dating/CI guards; no blanket ours/theirs.
5. Disposable PG17/PostGIS only: fresh bootstrap, approved baseline upgrades, injected rollback for each new migration, restore/replay and tracker timestamp retention; no duplicate prefix, exact manifest, function ownership/ACL/OID/trigger bindings, live-subject/atomic deletion, effective runtime grants, worker TLS/pool/credential binding, independent sessions, Redis/realtime/privacy and mobile regression. Run full exact-head CI and separately disposition Sonar findings; validate actual LCOV import.
6. Only after offline acceptance and separate owner authorization, managed read-only attestation of actual service→DB and Redis identities, TLS and ACL; no startup, data access, provisioning or deploy. Managed recovery, provider acceptance, connected-device QA and STG-05 sign-off remain independent.

## STG-05 disposition

- INT-01 C2 exact-head CI: PASS at 6d0ac08a (7 success, 1 neutral, 1 skipped).
- INT-02 ancestry: API parent traversal PASS; local independent simulation and inconsistent dirty metadata OPEN/BLOCKED.
- INT-03 file-level structural matrix: prepared; hunk/semantic reconciliation OPEN.
- MIG-01 common migration integrity: PASS (Git blob evidence, historical CI manifest).
- MIG-02 duplicate 0080: BLOCKED, source provenance mapped; execution provenance unknown.
- SEC-01 disposable deletion/ACL: PASS at pinned respective candidates only; combined acceptance OPEN.
- SEC-02 Sonar disposition: OPEN (C2 6 findings; #1243 9; zero hotspots is not full security acceptance).
- SEC-03 scanner import: OPEN; managed identity, worker TLS/ACL, Redis isolation, backup/restore, real-provider and physical-device QA remain UNVERIFIED/OPEN.
- #1263 previous head 0fbda3f8: 16 success, 2 skipped; this documentation commit requires fresh CI.
- STG-05 BLOCKED / PRODUCTION NO-GO / MANY WORLDS FROZEN.

## Appendix — all changed paths (349)

Columns T/M/I = classification against target/master/integration respectively; object columns: target, master ancestor, integration ancestor, C2, master, integration. Object IDs are abbreviated to 12 hex characters; comparisons used full IDs and modes.

| Path | Risk | T | M | I | Target | Master ancestor | Integration ancestor | C2 | Master | #1243 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `.github/workflows/android-apk.yml` | CI | — | OTHER_ONLY | OTHER_ONLY | 100644:3058d69146bb | 100644:3058d69146bb | 100644:3058d69146bb | 100644:3058d69146bb | 100644:8fbeba7c72d3 | 100644:8fbeba7c72d3 |
| `.github/workflows/android-build.yml` | CI | — | OTHER_ONLY | OTHER_ONLY | 100644:746d9a932a5b | 100644:746d9a932a5b | 100644:746d9a932a5b | 100644:746d9a932a5b | 100644:4bf800fc806a | 100644:4bf800fc806a |
| `.github/workflows/android-dependency-provenance.yml` | CI | — | — | OTHER_ONLY | — | — | — | — | — | 100644:16838767a2f5 |
| `.github/workflows/android-release.yml` | CI | — | OTHER_ONLY | OTHER_ONLY | 100644:1aae09dacb7d | 100644:1aae09dacb7d | 100644:1aae09dacb7d | 100644:1aae09dacb7d | 100644:f92d714c90b7 | 100644:f92d714c90b7 |
| `.github/workflows/android-two-device-privacy-e2e.yml` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:84fa09c91553 | 100644:84fa09c91553 | 100644:84fa09c91553 | 100644:84fa09c91553 | 100644:3beb5678c14a | 100644:3beb5678c14a |
| `.github/workflows/ci.yml` | CI | — | OTHER_ONLY | OTHER_ONLY | 100644:c7118e65fb06 | 100644:c7118e65fb06 | 100644:c7118e65fb06 | 100644:c7118e65fb06 | 100644:0336ac4e34a5 | 100644:0336ac4e34a5 |
| `.github/workflows/codeql.yml` | CI | — | — | OTHER_ONLY | 100644:a1238ccd8786 | 100644:a1238ccd8786 | 100644:a1238ccd8786 | 100644:a1238ccd8786 | 100644:a1238ccd8786 | 100644:a713e361e063 |
| `.github/workflows/markdown-link-integrity.yml` | CI | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:b21f56bd7e11 | 100644:b21f56bd7e11 |
| `.github/workflows/marketplace-concurrency.yml` | CI | — | — | OTHER_ONLY | 100644:dee6b30e9707 | 100644:dee6b30e9707 | 100644:dee6b30e9707 | 100644:dee6b30e9707 | 100644:dee6b30e9707 | 100644:40d6efd27587 |
| `.github/workflows/public-docs-http-evidence.yml` | CI | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:7efa7641b8d8 | 100644:7efa7641b8d8 |
| `.github/workflows/qa-log-redaction.yml` | CI | — | — | OTHER_ONLY | — | — | — | — | — | 100644:b3d0cfa1c3a3 |
| `.github/workflows/render-build-regression.yml` | CI | C2_ONLY | C2_ONLY | — | 100644:99948877da1d | 100644:99948877da1d | 100644:72fac2a0ed37 | 100644:72fac2a0ed37 | 100644:99948877da1d | 100644:72fac2a0ed37 |
| `.github/workflows/safe-local-qa-seeder.yml` | CI | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:f5d6e4354a76 | 100644:f5d6e4354a76 |
| `.github/workflows/sonar-lcov-evidence.yml` | CI | — | — | OTHER_ONLY | — | — | — | — | — | 100644:1c628af81cb3 |
| `.github/workflows/sonar-vii-admin-verification.yml` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:470cef7a0a0e | 100644:470cef7a0a0e |
| `.github/workflows/sonar-vii-numeric-regression.yml` | CI | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:edc9f766160a | 100644:edc9f766160a |
| `.github/workflows/staging-isolation-offline.yml` | CI | C2_ONLY | C2_ONLY | — | 100644:0669baa96b13 | 100644:0669baa96b13 | 100644:421c68245f8d | 100644:421c68245f8d | 100644:0669baa96b13 | 100644:421c68245f8d |
| `.github/workflows/staging-role-rehearsal.yml` | GATE | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:6c793925bb0f | 100644:fc81704795da | 100644:83966c0f38ae | 100644:19cc6a398665 | 100644:fc81704795da | 100644:9916dee65ea9 |
| `.github/workflows/synthetic-monitor.yml` | CI | — | — | OTHER_ONLY | 100644:68f21346f003 | 100644:68f21346f003 | 100644:68f21346f003 | 100644:68f21346f003 | 100644:68f21346f003 | 100644:3f395ceb55b3 |
| `.github/workflows/web-preview.yml` | CI | C2_ONLY | C2_ONLY | — | 100644:cadb2e084f33 | 100644:cadb2e084f33 | 100644:b5f91cdafb60 | 100644:b5f91cdafb60 | 100644:cadb2e084f33 | 100644:b5f91cdafb60 |
| `ARCHITECTURE.md` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:a5dc75856cff | 100644:a5dc75856cff | 100644:a5dc75856cff | 100644:a5dc75856cff | 100644:e6318ef7cc0f | 100644:e6318ef7cc0f |
| `PRODUCT.md` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:873584f06042 | 100644:873584f06042 | 100644:873584f06042 | 100644:873584f06042 | 100644:b3b40b97cf04 | 100644:b3b40b97cf04 |
| `README.md` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:5875d7f2d4b6 | 100644:5875d7f2d4b6 | 100644:5875d7f2d4b6 | 100644:5875d7f2d4b6 | 100644:1db22d8cca52 | 100644:1db22d8cca52 |
| `ROADMAP.md` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:3bf7ef226d64 | 100644:3bf7ef226d64 | 100644:3bf7ef226d64 | 100644:3bf7ef226d64 | 100644:34996d01b522 | 100644:34996d01b522 |
| `SPECIFICATION.md` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:2b2d2fd86f47 | 100644:2b2d2fd86f47 | 100644:2b2d2fd86f47 | 100644:2b2d2fd86f47 | 100644:669f139ee220 | 100644:669f139ee220 |
| `apps/admin/e2e/verification-socket.e2e.mjs` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:a34db6bb95d6 | 100644:a34db6bb95d6 | — | 100644:a34db6bb95d6 |
| `apps/admin/e2e/verification-socket.fixture.tsx` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:d9fe5a4478b0 | 100644:d9fe5a4478b0 | — | 100644:d9fe5a4478b0 |
| `apps/admin/src/features/verification/components/VerificationDetailModal.tsx` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:ffa241bd62e2 | 100644:ffa241bd62e2 | 100644:ffa241bd62e2 | 100644:ffa241bd62e2 | 100644:22675c5177fd | 100644:22675c5177fd |
| `apps/admin/src/features/verification/components/VerificationTable.tsx` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:aa9025ed7728 | 100644:aa9025ed7728 | 100644:aa9025ed7728 | 100644:aa9025ed7728 | 100644:1f2e41df8d57 | 100644:1f2e41df8d57 |
| `apps/admin/src/features/verification/components/verificationDetailActions.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:67eb2489883f | 100644:67eb2489883f |
| `apps/admin/src/features/verification/hooks/useVerificationSocket.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:33273858a1d0 | 100644:33273858a1d0 | 100644:65de7dfa45d6 | 100644:65de7dfa45d6 | 100644:33273858a1d0 | 100644:65de7dfa45d6 |
| `apps/admin/src/lib/api-client.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:07670ed9dd3a | 100644:07670ed9dd3a | 100644:67d418e03810 | 100644:67d418e03810 | 100644:07670ed9dd3a | 100644:67d418e03810 |
| `apps/backend/migrations/0077_account_cleanup_outbox.sql` | MIGRATION | C2_ONLY | C2_ONLY | — | — | — | 100644:a9163f2746ad | 100644:a9163f2746ad | — | 100644:a9163f2746ad |
| `apps/backend/migrations/0079_user_ugc_terms_acceptances.sql` | MIGRATION | C2_ONLY | SAME_FINAL | — | — | — | 100644:1145b9490b1b | 100644:1145b9490b1b | 100644:1145b9490b1b | 100644:1145b9490b1b |
| `apps/backend/migrations/0080_account_deletion_capability.sql` | MIGRATION | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:3e0aee2f98ad | — | — |
| `apps/backend/migrations/0080_function_search_path_hardening.sql` | MIGRATION | — | — | OTHER_ONLY | — | — | — | — | — | 100644:6178ccf19d13 |
| `apps/backend/package.json` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:5bb71ead57ff | 100644:5bb71ead57ff | 100644:5bb71ead57ff | 100644:5bb71ead57ff | 100644:55c819b4ed14 | 100644:55c819b4ed14 |
| `apps/backend/scripts/approve-id-verification.mjs` | SECURITY | — | — | OTHER_ONLY | 100644:be62697ebb5d | 100644:be62697ebb5d | 100644:be62697ebb5d | 100644:be62697ebb5d | 100644:be62697ebb5d | 100644:d3370a55f9a6 |
| `apps/backend/scripts/gate-2-3e-provider-preflight.cjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:3e1aea94f553 |
| `apps/backend/scripts/gate-2-3e-provider-preflight.test.cjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:540332f87a2a |
| `apps/backend/scripts/inf-08-function-hardening.sql` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:c87d70a7b795 |
| `apps/backend/scripts/inf-09b-managed-baseline.json` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:86629224b75b |
| `apps/backend/scripts/migration-reconciliation-report.test.cjs` | GATE | — | OTHER_ONLY | OTHER_ONLY | 100644:2b7387b122f3 | 100644:2b7387b122f3 | 100644:2b7387b122f3 | 100644:2b7387b122f3 | 100644:aff337a41dc9 | 100644:626181670a92 |
| `apps/backend/scripts/qa-account-cleanup-recovery.cjs` | SECURITY | C2_ONLY | C2_ONLY | C2_ONLY | — | — | 100644:1420aa57b3b0 | 100644:1cf208ba72ea | — | 100644:1420aa57b3b0 |
| `apps/backend/scripts/qa-account-deletion-evidence.cjs` | SECURITY | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:501ade330964 | — | — |
| `apps/backend/scripts/qa-account-deletion-evidence.test.cjs` | SECURITY | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:26cdba679f3a | — | — |
| `apps/backend/scripts/qa-c2-final-acl-overlay.cjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:85b86a4b093e |
| `apps/backend/scripts/qa-c2-final-acl-overlay.json` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:163222938738 |
| `apps/backend/scripts/qa-c2-final-acl-overlay.test.cjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:a5fadc09b30d |
| `apps/backend/scripts/qa-empty-db-bootstrap.cjs` | REVIEW | — | — | OTHER_ONLY | 100644:bc16962ceaa7 | 100644:bc16962ceaa7 | 100644:bc16962ceaa7 | 100644:bc16962ceaa7 | 100644:bc16962ceaa7 | 100644:c9717357a1b3 |
| `apps/backend/scripts/qa-gate-2-3c-manifest.json` | GATE | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:99446723b71d | — | 100644:281de116cd64 | 100644:90a9f61022c2 | — | 100644:dba6b659dc23 |
| `apps/backend/scripts/qa-gate-2-3c-runtime.cjs` | GATE | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:bb3b19fd7936 | — | 100644:66defb244cf4 | 100644:668d9715df40 | — | 100644:743a456f76a9 |
| `apps/backend/scripts/qa-gate-2-3d-http.cjs` | GATE | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:6323a7f20bbb | — | 100644:8d7b79e3ea73 | 100644:91bba7662d05 | — | 100644:c61643e99cc2 |
| `apps/backend/scripts/qa-inf-09b-acl.cjs` | GATE | — | — | OTHER_ONLY | — | — | — | — | — | 100644:b0542f3eb5e5 |
| `apps/backend/scripts/qa-inf-09c-privileged.cjs` | GATE | — | — | OTHER_ONLY | — | — | — | — | — | 100644:3abe5b32aca7 |
| `apps/backend/scripts/qa-socket-sigterm.cjs` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:31649266e874 | 100644:31649266e874 | — | 100644:31649266e874 |
| `apps/backend/scripts/qa-staging-outbox-upgrade.cjs` | REVIEW | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | 100644:696b828a6e64 | 100644:335ff579b1ec | — | 100644:dfc91824cc76 |
| `apps/backend/scripts/qa-staging-role-rehearsal.cjs` | GATE | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:93ea9fc6a0e0 | 100644:4a069190ed93 | 100644:79efdd55bad1 | 100644:44da11ab3fcd | 100644:4a069190ed93 | 100644:9e51e7a4308c |
| `apps/backend/scripts/qa-staging-runtime-acl-expansion.cjs` | REVIEW | — | C2_ONLY | OTHER_ONLY | 100644:9a2d0be1b7c0 | — | 100644:9a2d0be1b7c0 | 100644:9a2d0be1b7c0 | — | 100644:abbb3e0e2f67 |
| `apps/backend/scripts/qa-staging-runtime-extension.cjs` | REVIEW | C2_ONLY | C2_ONLY | C2_ONLY | 100644:d1b16b18c7bb | 100644:d1b16b18c7bb | 100644:d1b16b18c7bb | 100644:7a46d38f98a8 | 100644:d1b16b18c7bb | 100644:d1b16b18c7bb |
| `apps/backend/scripts/qa-staging-runtime-tls.sh` | REVIEW | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:3d91f6704337 | — | — |
| `apps/backend/scripts/seed-ci-runner.cjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:f749437d494b | 100644:f749437d494b |
| `apps/backend/scripts/seed.js` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:e899ef9fb88c | 100644:e899ef9fb88c | 100644:e899ef9fb88c | 100644:e899ef9fb88c | 100644:a8297fb0496d | 100644:a8297fb0496d |
| `apps/backend/scripts/seed.pg.test.cjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:558bc36fb320 | 100644:558bc36fb320 |
| `apps/backend/scripts/seed.test.cjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:9e1cb0864e3e | 100644:9e1cb0864e3e |
| `apps/backend/scripts/staging-logical-archive.cjs` | GATE | C2_ONLY | C2_ONLY | — | — | — | 100644:b5046920f32a | 100644:b5046920f32a | — | 100644:b5046920f32a |
| `apps/backend/scripts/staging-logical-archive.test.cjs` | GATE | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | 100644:8079aa2f1a02 | 100644:027e48508620 | — | 100644:03f5972c075b |
| `apps/backend/scripts/staging-runtime-attestation-drivers.cjs` | GATE | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:0431f275f999 | — | — |
| `apps/backend/scripts/staging-runtime-attestation-tls.test.cjs` | GATE | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:f5cbffed2569 | — | — |
| `apps/backend/scripts/staging-runtime-attestation.cjs` | GATE | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:68c22c865b4b | — | — |
| `apps/backend/scripts/validate-security-lcov.cjs` | REVIEW | C2_ONLY | C2_ONLY | — | — | — | 100644:be2b2d5cf163 | 100644:be2b2d5cf163 | — | 100644:be2b2d5cf163 |
| `apps/backend/scripts/validate-security-lcov.test.cjs` | REVIEW | C2_ONLY | C2_ONLY | — | — | — | 100644:3bdea9c90f9e | 100644:3bdea9c90f9e | — | 100644:3bdea9c90f9e |
| `apps/backend/src/app.module.ts` | REVIEW | — | — | OTHER_ONLY | 100644:3fde78adc936 | 100644:3fde78adc936 | 100644:3fde78adc936 | 100644:3fde78adc936 | 100644:3fde78adc936 | 100644:d51a3c9eb93c |
| `apps/backend/src/common/moderation-data-source.ts` | REVIEW | C2_ONLY | C2_ONLY | — | — | — | 100644:4042ae1ce151 | 100644:4042ae1ce151 | — | 100644:4042ae1ce151 |
| `apps/backend/src/common/privileged-db-connections.spec.ts` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:52a507885e51 |
| `apps/backend/src/common/privileged-db-connections.ts` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:edf68edcda06 |
| `apps/backend/src/common/s3.service.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:638767e1f006 | 100644:638767e1f006 | 100644:e0140c8d7007 | 100644:e0140c8d7007 | 100644:638767e1f006 | 100644:e0140c8d7007 |
| `apps/backend/src/config/redis-client.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | 100644:20f11656a011 | 100644:20f11656a011 | 100644:2d09e55f7b79 | 100644:2d09e55f7b79 | 100644:2d09e55f7b79 | 100644:2d09e55f7b79 |
| `apps/backend/src/config/redis-readiness.service.spec.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | — | — | 100644:f4552535aa05 | 100644:f4552535aa05 | 100644:f4552535aa05 | 100644:f4552535aa05 |
| `apps/backend/src/config/redis-readiness.service.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | — | — | 100644:308aa3661c13 | 100644:308aa3661c13 | 100644:308aa3661c13 | 100644:308aa3661c13 |
| `apps/backend/src/config/redis-shutdown.spec.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | — | — | 100644:00672f2c0a67 | 100644:00672f2c0a67 | 100644:00672f2c0a67 | 100644:00672f2c0a67 |
| `apps/backend/src/config/redis-startup.spec.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | — | — | 100644:cd9860dfd14e | 100644:cd9860dfd14e | 100644:cd9860dfd14e | 100644:cd9860dfd14e |
| `apps/backend/src/config/redis.module.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | 100644:45e09544d160 | 100644:45e09544d160 | 100644:1fd6055c3f85 | 100644:1fd6055c3f85 | 100644:1fd6055c3f85 | 100644:1fd6055c3f85 |
| `apps/backend/src/config/redis.provider.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | 100644:7d145467c113 | 100644:7d145467c113 | 100644:419fbf8fe32e | 100644:419fbf8fe32e | 100644:419fbf8fe32e | 100644:419fbf8fe32e |
| `apps/backend/src/config/staging-runtime-attestation-workers.ts` | GATE | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:457a1bd8bf16 | — | — |
| `apps/backend/src/config/staging-runtime-attestation.spec.ts` | GATE | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:c168c67e0554 | — | — |
| `apps/backend/src/config/staging-runtime-attestation.ts` | GATE | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:444e19f4fbff | — | — |
| `apps/backend/src/main.ts` | REVIEW | C2_ONLY | SAME_FINAL | — | 100644:ff5dfad9e465 | 100644:ff5dfad9e465 | 100644:7137e918973d | 100644:7137e918973d | 100644:7137e918973d | 100644:7137e918973d |
| `apps/backend/src/modules/alerts/alerts.controller.ts` | REVIEW | C2_ONLY | SAME_FINAL | SAME_FINAL | 100644:b1a15bf74fec | 100644:b1a15bf74fec | 100644:b1a15bf74fec | 100644:823900d92e3f | 100644:823900d92e3f | 100644:823900d92e3f |
| `apps/backend/src/modules/alerts/alerts.module.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:a8fa2768411d | 100644:a8fa2768411d | 100644:a8fa2768411d | 100644:a8fa2768411d | 100644:aa184ea307a3 | 100644:aa184ea307a3 |
| `apps/backend/src/modules/analytics/posthog-privacy.service.spec.ts` | SECURITY | — | — | OTHER_ONLY | 100644:41f28bc4db07 | 100644:41f28bc4db07 | 100644:41f28bc4db07 | 100644:41f28bc4db07 | 100644:41f28bc4db07 | 100644:9a4ea33b9785 |
| `apps/backend/src/modules/analytics/posthog-privacy.service.ts` | SECURITY | — | — | OTHER_ONLY | 100644:bf0f2c58a3b1 | 100644:bf0f2c58a3b1 | 100644:bf0f2c58a3b1 | 100644:bf0f2c58a3b1 | 100644:bf0f2c58a3b1 | 100644:bd829cb35270 |
| `apps/backend/src/modules/auth/auth.controller.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:0c63f074fe2e | 100644:0c63f074fe2e | 100644:0c63f074fe2e | 100644:0c63f074fe2e | 100644:5641cbba9c1e | 100644:7572b6a02920 |
| `apps/backend/src/modules/auth/auth.module.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | C2_ONLY | 100644:ca43e87e3155 | 100644:ca43e87e3155 | 100644:b97122b8241e | 100644:b8bbf756e92a | 100644:b0761301c095 | 100644:b97122b8241e |
| `apps/backend/src/modules/auth/auth.service.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:f81dfc955908 | 100644:f81dfc955908 | 100644:d8500a4b1ad7 | 100644:d8500a4b1ad7 | 100644:f81dfc955908 | 100644:d8500a4b1ad7 |
| `apps/backend/src/modules/auth/dto.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:14fb9237e424 | 100644:14fb9237e424 | 100644:14fb9237e424 | 100644:c99566dde572 | 100644:51d1b6cbb11f | 100644:a27d3316d1a4 |
| `apps/backend/src/modules/auth/jwt.strategy.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:e51e0b2f1a8f | 100644:e51e0b2f1a8f | 100644:c7aa6d771652 | 100644:c7aa6d771652 | 100644:e51e0b2f1a8f | 100644:c7aa6d771652 |
| `apps/backend/src/modules/auth/jwt.strategy.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:c28af4c7e840 | 100644:c28af4c7e840 | 100644:7fb5b5e176d0 | 100644:7fb5b5e176d0 | 100644:c28af4c7e840 | 100644:7fb5b5e176d0 |
| `apps/backend/src/modules/auth/password-reset-mailer.spec.ts` | SECURITY | — | — | OTHER_ONLY | 100644:5b9c7d22db3d | 100644:5b9c7d22db3d | 100644:5b9c7d22db3d | 100644:5b9c7d22db3d | 100644:5b9c7d22db3d | 100644:979993096f2a |
| `apps/backend/src/modules/auth/password-reset-mailer.ts` | SECURITY | C2_ONLY | C2_ONLY | OTHER_ONLY | 100644:a7aa0037b025 | 100644:a7aa0037b025 | 100644:227ce909876f | 100644:227ce909876f | 100644:a7aa0037b025 | 100644:e967a18fbbef |
| `apps/backend/src/modules/auth/password-reset.service.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | OTHER_ONLY | 100644:80ebc810b371 | 100644:80ebc810b371 | 100644:d3a56af4b278 | 100644:d3a56af4b278 | 100644:80ebc810b371 | 100644:bf76573f0eac |
| `apps/backend/src/modules/auth/password-reset.service.ts` | SECURITY | C2_ONLY | C2_ONLY | OTHER_ONLY | 100644:95544a58e41b | 100644:95544a58e41b | 100644:5dc0768f5bea | 100644:5dc0768f5bea | 100644:95544a58e41b | 100644:747dc179ed5b |
| `apps/backend/src/modules/auth/presence-privacy-notifier.ts` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:5ceb1440f91c | 100644:5ceb1440f91c | — | 100644:5ceb1440f91c |
| `apps/backend/src/modules/auth/recent-auth.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:1c0a12de34dd | 100644:1c0a12de34dd | — | 100644:1c0a12de34dd |
| `apps/backend/src/modules/auth/recent-auth.ts` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:0457bafea2a8 | 100644:0457bafea2a8 | — | 100644:0457bafea2a8 |
| `apps/backend/src/modules/auth/session-revocation-notifier.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:c7739014e0f3 | 100644:c7739014e0f3 | — | 100644:c7739014e0f3 |
| `apps/backend/src/modules/auth/session-revocation-notifier.ts` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:1b003eeb9434 | 100644:1b003eeb9434 | — | 100644:1b003eeb9434 |
| `apps/backend/src/modules/auth/socket-epoch-sweep.spec.ts` | SECURITY | C2_ONLY | SAME_FINAL | SAME_FINAL | — | — | — | 100644:373c67f3b66a | 100644:373c67f3b66a | 100644:373c67f3b66a |
| `apps/backend/src/modules/auth/socket-epoch-sweep.ts` | SECURITY | C2_ONLY | SAME_FINAL | SAME_FINAL | — | — | — | 100644:aa638abbf677 | 100644:aa638abbf677 | 100644:aa638abbf677 |
| `apps/backend/src/modules/auth/terms-privacy-reduction.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | — | — | 100644:2a4c4926eb39 | 100644:2a4c4926eb39 | 100644:2a4c4926eb39 | 100644:2a4c4926eb39 |
| `apps/backend/src/modules/auth/ugc-terms-acceptance.guard.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | SAME_FINAL | — | — | 100644:7027165aa09a | 100644:41004deda7a2 | 100644:7027165aa09a | 100644:41004deda7a2 |
| `apps/backend/src/modules/auth/ugc-terms-acceptance.guard.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | — | — | 100644:e7295fcffe6e | 100644:e7295fcffe6e | 100644:e7295fcffe6e | 100644:e7295fcffe6e |
| `apps/backend/src/modules/auth/ugc-terms-acceptance.service.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | SAME_FINAL | — | — | 100644:3c1fb967d487 | 100644:ea6bdb0e3619 | 100644:3c1fb967d487 | 100644:ea6bdb0e3619 |
| `apps/backend/src/modules/auth/ugc-terms-acceptance.service.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | SAME_FINAL | — | — | 100644:7bc828409126 | 100644:fa4c04e23e59 | 100644:7bc828409126 | 100644:fa4c04e23e59 |
| `apps/backend/src/modules/auth/ugc-terms.controller.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | — | 100644:5094f8fcccae | — | 100644:84ad2cc2cefe |
| `apps/backend/src/modules/auth/ugc-terms.controller.ts` | SECURITY | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:e00ff7ce60ee | — | — |
| `apps/backend/src/modules/chat/chat-authorization.sql.ts` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:086fa84614fd | 100644:086fa84614fd | — | 100644:086fa84614fd |
| `apps/backend/src/modules/chat/chat-realtime-access.service.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:c70fc7b78c4a | 100644:c70fc7b78c4a | 100644:d78bde2f362b | 100644:d78bde2f362b | 100644:c70fc7b78c4a | 100644:d78bde2f362b |
| `apps/backend/src/modules/chat/chat-realtime-access.service.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:12f1f5436f76 | 100644:12f1f5436f76 | 100644:f08873c23d26 | 100644:f08873c23d26 | 100644:12f1f5436f76 | 100644:f08873c23d26 |
| `apps/backend/src/modules/chat/chat.controller.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:b57e216846c1 | 100644:b57e216846c1 | 100644:91a062c954e5 | 100644:91a062c954e5 | 100644:b57e216846c1 | 100644:91a062c954e5 |
| `apps/backend/src/modules/chat/chat.module.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:2e5b3a9c0667 | 100644:2e5b3a9c0667 | 100644:2e5b3a9c0667 | 100644:2e5b3a9c0667 | 100644:f94197f3f4b1 | 100644:f94197f3f4b1 |
| `apps/backend/src/modules/chat/chat.service.spec.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:7a687713742e | 100644:7a687713742e | 100644:98353a3f8c57 | 100644:98353a3f8c57 | 100644:7a687713742e | 100644:98353a3f8c57 |
| `apps/backend/src/modules/chat/chat.service.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:2c0a3dff246f | 100644:2c0a3dff246f | 100644:66ca4aedb6f3 | 100644:66ca4aedb6f3 | 100644:2c0a3dff246f | 100644:66ca4aedb6f3 |
| `apps/backend/src/modules/chat/dm-conversation-membership.integration.spec.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:2f0eaa720aad | 100644:2f0eaa720aad | 100644:2f0eaa720aad | 100644:2f0eaa720aad | 100644:71a566ebb13a | 100644:71a566ebb13a |
| `apps/backend/src/modules/chat/group-conversations.controller.ts` | REVIEW | C2_ONLY | SAME_FINAL | SAME_FINAL | 100644:515225465029 | 100644:515225465029 | 100644:515225465029 | 100644:399b1e1f3818 | 100644:399b1e1f3818 | 100644:399b1e1f3818 |
| `apps/backend/src/modules/chat/location-share.integration.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:453b7e6eff2c | 100644:453b7e6eff2c | 100644:86c9ddcedafe | 100644:86c9ddcedafe | 100644:453b7e6eff2c | 100644:86c9ddcedafe |
| `apps/backend/src/modules/chat/location-share.privacy.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:a2967ef33ab1 | 100644:a2967ef33ab1 | 100644:404eaf330b75 | 100644:404eaf330b75 | 100644:a2967ef33ab1 | 100644:404eaf330b75 |
| `apps/backend/src/modules/chat/location-share.service.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:edce201aa1f3 | 100644:edce201aa1f3 | 100644:b57b7c14022d | 100644:b57b7c14022d | 100644:edce201aa1f3 | 100644:b57b7c14022d |
| `apps/backend/src/modules/chat/location-share.service.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:8e769be1e194 | 100644:8e769be1e194 | 100644:e3d862a391e3 | 100644:e3d862a391e3 | 100644:8e769be1e194 | 100644:e3d862a391e3 |
| `apps/backend/src/modules/content-reports/content-reports.integration.spec.ts` | REVIEW | — | — | OTHER_ONLY | 100644:57c011cc312e | 100644:57c011cc312e | 100644:57c011cc312e | 100644:57c011cc312e | 100644:57c011cc312e | 100644:1b97c252e86e |
| `apps/backend/src/modules/content-reports/content-reports.service.spec.ts` | REVIEW | — | — | OTHER_ONLY | 100644:df91ea5022ed | 100644:df91ea5022ed | 100644:df91ea5022ed | 100644:df91ea5022ed | 100644:df91ea5022ed | 100644:a4ea84e3894a |
| `apps/backend/src/modules/content-reports/content-reports.service.ts` | REVIEW | C2_ONLY | C2_ONLY | OTHER_ONLY | 100644:d2de5f299a8f | 100644:d2de5f299a8f | 100644:62d6655418e9 | 100644:62d6655418e9 | 100644:d2de5f299a8f | 100644:f5ba5d5d3fb2 |
| `apps/backend/src/modules/dating/dating-feature.ts` | REVIEW | C2_ONLY | SAME_FINAL | — | — | — | 100644:a1cf26f3da0a | 100644:a1cf26f3da0a | 100644:a1cf26f3da0a | 100644:a1cf26f3da0a |
| `apps/backend/src/modules/dating/dating.service.spec.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:b27e0e23d316 | 100644:b27e0e23d316 |
| `apps/backend/src/modules/dating/dating.service.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:4f73cfd4194e | 100644:4f73cfd4194e | 100644:4f73cfd4194e | 100644:4f73cfd4194e | 100644:feda0da3b3ec | 100644:feda0da3b3ec |
| `apps/backend/src/modules/discovery/discovery-entity-resolver.service.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | SAME_FINAL | 100644:74b5a30ffd1f | 100644:74b5a30ffd1f | 100644:89f027dfc095 | 100644:d3a9f62c9931 | 100644:ff8f8fd780c5 | 100644:d3a9f62c9931 |
| `apps/backend/src/modules/discovery/discovery-entity-resolver.service.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | SAME_FINAL | 100644:855900f6a45e | 100644:855900f6a45e | 100644:2fc0788ad01b | 100644:15a175c1e58d | 100644:54df387b1237 | 100644:15a175c1e58d |
| `apps/backend/src/modules/discovery/discovery-privacy.integration.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | SAME_FINAL | — | — | 100644:2ac559a4b714 | 100644:d2e44a5804a0 | — | 100644:d2e44a5804a0 |
| `apps/backend/src/modules/discovery/discovery.full-schema-http.integration.spec.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:ff3feb2d0bb3 | 100644:ff3feb2d0bb3 | 100644:ff3feb2d0bb3 | 100644:ff3feb2d0bb3 | 100644:9f9fc4c19162 | 100644:9f9fc4c19162 |
| `apps/backend/src/modules/discovery/discovery.service.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:4e1e6e4935ea | 100644:4e1e6e4935ea | 100644:f391f87ff22b | 100644:0c38a8bf5a4e | 100644:85eaecd974d3 | 100644:eeb142b6fd16 |
| `apps/backend/src/modules/discovery/discovery.service.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | SAME_FINAL | 100644:2c524c0e2718 | 100644:2c524c0e2718 | 100644:52e3bb7a3d3b | 100644:688bf08ce384 | 100644:2d3aecbc7e7c | 100644:688bf08ce384 |
| `apps/backend/src/modules/discovery/ranking/sql-thin-candidates.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:b5552adc2d32 | 100644:b5552adc2d32 | 100644:d759aadd18b7 | 100644:d759aadd18b7 | 100644:b5552adc2d32 | 100644:d759aadd18b7 |
| `apps/backend/src/modules/events/event-reviews.controller.ts` | REVIEW | C2_ONLY | SAME_FINAL | SAME_FINAL | 100644:ab81a1f3031f | 100644:ab81a1f3031f | 100644:ab81a1f3031f | 100644:9b87eb22b5c5 | 100644:9b87eb22b5c5 | 100644:9b87eb22b5c5 |
| `apps/backend/src/modules/events/event-reviews.integration.spec.ts` | REVIEW | — | — | OTHER_ONLY | 100644:ed41fb139b6f | 100644:ed41fb139b6f | 100644:ed41fb139b6f | 100644:ed41fb139b6f | 100644:ed41fb139b6f | 100644:2ad9ab62c284 |
| `apps/backend/src/modules/events/event-reviews.service.spec.ts` | REVIEW | — | — | OTHER_ONLY | 100644:fd8ed922b833 | 100644:fd8ed922b833 | 100644:fd8ed922b833 | 100644:fd8ed922b833 | 100644:fd8ed922b833 | 100644:89941997cef3 |
| `apps/backend/src/modules/events/event-reviews.service.ts` | REVIEW | — | — | OTHER_ONLY | 100644:bab4c196d8ff | 100644:bab4c196d8ff | 100644:bab4c196d8ff | 100644:bab4c196d8ff | 100644:bab4c196d8ff | 100644:e7e50b95b503 |
| `apps/backend/src/modules/events/events.controller.ts` | REVIEW | C2_ONLY | SAME_FINAL | SAME_FINAL | 100644:c8d0d454fd34 | 100644:c8d0d454fd34 | 100644:c8d0d454fd34 | 100644:49bfc1df4d27 | 100644:49bfc1df4d27 | 100644:49bfc1df4d27 |
| `apps/backend/src/modules/events/events.module.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:2fed6b349648 | 100644:2fed6b349648 | 100644:2fed6b349648 | 100644:2fed6b349648 | 100644:d3a69493cc8f | 100644:d3a69493cc8f |
| `apps/backend/src/modules/events/events.service.spec.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:6dbbb2cd531b | 100644:6dbbb2cd531b | 100644:6dbbb2cd531b | 100644:6dbbb2cd531b | 100644:ff6fd89f7202 | 100644:ff6fd89f7202 |
| `apps/backend/src/modules/events/events.service.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:a385f537809d | 100644:a385f537809d | 100644:a385f537809d | 100644:a385f537809d | 100644:cb9515f1cc0c | 100644:cb9515f1cc0c |
| `apps/backend/src/modules/feed/feed.controller.ts` | REVIEW | C2_ONLY | SAME_FINAL | SAME_FINAL | 100644:94b038daf526 | 100644:94b038daf526 | 100644:94b038daf526 | 100644:9287c625062b | 100644:9287c625062b | 100644:9287c625062b |
| `apps/backend/src/modules/feed/feed.module.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:2523b933fab2 | 100644:2523b933fab2 | 100644:2523b933fab2 | 100644:2523b933fab2 | 100644:d3047a4d0048 | 100644:d3047a4d0048 |
| `apps/backend/src/modules/friends/friends-presence.integration.spec.ts` | REVIEW | C2_ONLY | C2_ONLY | — | — | — | 100644:b8a5ddd6bd16 | 100644:b8a5ddd6bd16 | — | 100644:b8a5ddd6bd16 |
| `apps/backend/src/modules/friends/friends.service.spec.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:cbf7130b1185 | 100644:cbf7130b1185 | 100644:3bc27bb72801 | 100644:3bc27bb72801 | 100644:cbf7130b1185 | 100644:3bc27bb72801 |
| `apps/backend/src/modules/friends/friends.service.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:7962937b6d65 | 100644:7962937b6d65 | 100644:ebb33fab3961 | 100644:ebb33fab3961 | 100644:7962937b6d65 | 100644:ebb33fab3961 |
| `apps/backend/src/modules/gifts/gifts.controller.ts` | REVIEW | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:e3c4ef355d4f | 100644:e3c4ef355d4f | 100644:e3c4ef355d4f | 100644:30fae9c6af1c | 100644:e3c4ef355d4f | 100644:30fae9c6af1c |
| `apps/backend/src/modules/health/health.controller.spec.ts` | REVIEW | C2_ONLY | SAME_FINAL | — | 100644:b65c9724ef39 | 100644:b65c9724ef39 | 100644:ced5c2ce9e81 | 100644:ced5c2ce9e81 | 100644:ced5c2ce9e81 | 100644:ced5c2ce9e81 |
| `apps/backend/src/modules/health/health.controller.ts` | REVIEW | C2_ONLY | SAME_FINAL | — | 100644:0c667e02b9e9 | 100644:0c667e02b9e9 | 100644:825c9367fb30 | 100644:825c9367fb30 | 100644:825c9367fb30 | 100644:825c9367fb30 |
| `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.socket-integration.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | 100644:fb4a18246d3f | 100644:a660b095975d | — | 100644:e03261a7d7ce |
| `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | — | 100644:f3f405588582 | 100644:f3f405588582 | 100644:f7cd17b20caf | 100644:f7cd17b20caf | 100644:65e2b48dddf0 | 100644:f7cd17b20caf |
| `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | — | 100644:29c2c0f43181 | 100644:29c2c0f43181 | 100644:1795650b903b | 100644:1795650b903b | 100644:6567b56c12f2 | 100644:1795650b903b |
| `apps/backend/src/modules/id-verification/id-verification.service.spec.ts` | SECURITY | — | — | OTHER_ONLY | 100644:db11418cd328 | 100644:db11418cd328 | 100644:db11418cd328 | 100644:db11418cd328 | 100644:db11418cd328 | 100644:3948ea9caca3 |
| `apps/backend/src/modules/id-verification/id-verification.service.ts` | SECURITY | C2_ONLY | C2_ONLY | OTHER_ONLY | 100644:fe4419b1fdf8 | 100644:fe4419b1fdf8 | 100644:d4d1e5a7c412 | 100644:d4d1e5a7c412 | 100644:fe4419b1fdf8 | 100644:6ae8cb3aaf9e |
| `apps/backend/src/modules/id-verification/trust-ops.service.spec.ts` | SECURITY | — | — | OTHER_ONLY | 100644:a5ae70828eb0 | 100644:a5ae70828eb0 | 100644:a5ae70828eb0 | 100644:a5ae70828eb0 | 100644:a5ae70828eb0 | 100644:39d6d0629970 |
| `apps/backend/src/modules/listings/listings.controller.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | SAME_FINAL | 100644:5779ed2d43a3 | 100644:5779ed2d43a3 | 100644:5779ed2d43a3 | 100644:377197669c33 | 100644:33f0008a68ff | 100644:377197669c33 |
| `apps/backend/src/modules/listings/listings.module.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:82df46506613 | 100644:82df46506613 | 100644:82df46506613 | 100644:82df46506613 | 100644:388098a6545d | 100644:388098a6545d |
| `apps/backend/src/modules/listings/marketplace.controller.ts` | REVIEW | C2_ONLY | SAME_FINAL | SAME_FINAL | 100644:09a5b1f07544 | 100644:09a5b1f07544 | 100644:09a5b1f07544 | 100644:9916a6770e7a | 100644:9916a6770e7a | 100644:9916a6770e7a |
| `apps/backend/src/modules/notifications/notifications.service.spec.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:dfa50df3ac9a | 100644:dfa50df3ac9a | 100644:c2e4cbc0061d | 100644:c2e4cbc0061d | 100644:dfa50df3ac9a | 100644:c2e4cbc0061d |
| `apps/backend/src/modules/notifications/notifications.service.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:20998de058df | 100644:20998de058df | 100644:7d3005d33084 | 100644:7d3005d33084 | 100644:20998de058df | 100644:7d3005d33084 |
| `apps/backend/src/modules/presence/presence.service.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:4ce2263db161 | 100644:4ce2263db161 | 100644:3616cc244378 | 100644:3616cc244378 | 100644:4ce2263db161 | 100644:3616cc244378 |
| `apps/backend/src/modules/stories/stories-cleanup.service.spec.ts` | SECURITY | — | C2_ONLY | — | 100644:e930a8657edb | — | 100644:e930a8657edb | 100644:e930a8657edb | — | 100644:e930a8657edb |
| `apps/backend/src/modules/stories/stories-cleanup.service.ts` | SECURITY | — | C2_ONLY | — | 100644:dd1b4b34b8fb | 100644:b28f7b6abe2a | 100644:dd1b4b34b8fb | 100644:dd1b4b34b8fb | 100644:b28f7b6abe2a | 100644:dd1b4b34b8fb |
| `apps/backend/src/modules/stories/stories.controller.ts` | REVIEW | C2_ONLY | SAME_FINAL | SAME_FINAL | 100644:45bf74f4bd8d | 100644:45bf74f4bd8d | 100644:45bf74f4bd8d | 100644:9969ce6e399d | 100644:9969ce6e399d | 100644:9969ce6e399d |
| `apps/backend/src/modules/stories/stories.module.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:a05cb592b8dd | 100644:a05cb592b8dd | 100644:a05cb592b8dd | 100644:a05cb592b8dd | 100644:96aaeffda4ba | 100644:96aaeffda4ba |
| `apps/backend/src/modules/users/account-cleanup-processor.ts` | SECURITY | C2_ONLY | C2_ONLY | C2_ONLY | — | — | 100644:9900b4c49bdf | 100644:b77c23c8f98c | — | 100644:9900b4c49bdf |
| `apps/backend/src/modules/users/account-cleanup-runner.ts` | SECURITY | C2_ONLY | C2_ONLY | C2_ONLY | — | — | 100644:1318684e61ff | 100644:005ce7f8e374 | — | 100644:1318684e61ff |
| `apps/backend/src/modules/users/account-deletion-worker.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:9c8f7ef910de | — | 100644:21ae594020ae | 100644:ab920edb8b23 | — | 100644:7ba17d0ab56b |
| `apps/backend/src/modules/users/deletion-challenge.service.ts` | REVIEW | C2_ONLY | C2_ONLY | OTHER_ONLY | — | — | 100644:07f226b48b63 | 100644:07f226b48b63 | — | 100644:df2c72544aa0 |
| `apps/backend/src/modules/users/users.controller.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | — | 100644:09eeeac707f5 | 100644:09eeeac707f5 | 100644:cfe644bf315b | 100644:cfe644bf315b | 100644:f4b411f7a814 | 100644:cfe644bf315b |
| `apps/backend/src/modules/users/users.module.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | OTHER_ONLY | 100644:ac7b1b4aaafd | 100644:9e05195c2d14 | 100644:f00470b885c2 | 100644:f00470b885c2 | 100644:a1417d0a2c46 | 100644:d583359bc961 |
| `apps/backend/src/modules/users/users.occupation.spec.ts` | REVIEW | — | — | OTHER_ONLY | 100644:e1b4d6ac6888 | 100644:e1b4d6ac6888 | 100644:e1b4d6ac6888 | 100644:e1b4d6ac6888 | 100644:e1b4d6ac6888 | 100644:4897ce216949 |
| `apps/backend/src/modules/users/users.public-privacy.spec.ts` | SECURITY | — | — | OTHER_ONLY | 100644:65d4eaa8b436 | 100644:65d4eaa8b436 | 100644:65d4eaa8b436 | 100644:65d4eaa8b436 | 100644:65d4eaa8b436 | 100644:41595330039a |
| `apps/backend/src/modules/users/users.service.spec.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:e7881cd78d24 | 100644:f187f0986365 | 100644:2638af0abf15 | 100644:88a2673cd932 | 100644:3d385e95036c | 100644:ce2607cfaa19 |
| `apps/backend/src/modules/users/users.service.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | OTHER_ONLY | 100644:32e8c4c86871 | 100644:568a33b0389d | 100644:d554248ab3e7 | 100644:d554248ab3e7 | 100644:c46b916bdb66 | 100644:ccf249d087d3 |
| `apps/backend/src/modules/users/worker-pool-session.ts` | REVIEW | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:cc28c24a9590 | — | — |
| `apps/backend/src/modules/users/worker-runtime-pool.integration.spec.ts` | REVIEW | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:26d807c96da7 | — | — |
| `apps/backend/src/modules/verification/verification.service.spec.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:205b25afe6e0 | 100644:205b25afe6e0 | 100644:205b25afe6e0 | 100644:205b25afe6e0 | 100644:40ecf42ab6b5 | 100644:40ecf42ab6b5 |
| `apps/backend/src/modules/verification/verification.service.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:13c3f7c1fd79 | 100644:13c3f7c1fd79 | 100644:13c3f7c1fd79 | 100644:13c3f7c1fd79 | 100644:123cfd8d6d0a | 100644:123cfd8d6d0a |
| `apps/backend/src/qa-gate-2-3d.integration.spec.ts` | GATE | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:e84601cf3934 | — | 100644:ea5830767a53 | 100644:457b291e0fa8 | — | 100644:221f30da4b91 |
| `apps/backend/src/realtime/discovery-realtime.publisher.concurrency.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:aaccf11ad663 | 100644:aaccf11ad663 | 100644:e5ce509c3ba3 | 100644:dc6791aa6de1 | 100644:aaccf11ad663 | 100644:dc6791aa6de1 |
| `apps/backend/src/realtime/discovery-realtime.publisher.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:1699e8655ad8 | 100644:1699e8655ad8 | 100644:a8397d53baaf | 100644:64692232f90e | 100644:1699e8655ad8 | 100644:64692232f90e |
| `apps/backend/src/realtime/discovery-realtime.publisher.ts` | SECURITY | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:994316b00146 | 100644:994316b00146 | 100644:3859bdb45769 | 100644:95f8ee6c247a | 100644:994316b00146 | 100644:95f8ee6c247a |
| `apps/backend/src/realtime/discovery-subscription.gateway.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:a703b2679650 | 100644:a703b2679650 | 100644:a703b2679650 | 100644:212782ababd1 | 100644:a703b2679650 | 100644:212782ababd1 |
| `apps/backend/src/realtime/discovery-subscription.gateway.ts` | SECURITY | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:c8c1dd903f55 | 100644:c8c1dd903f55 | 100644:c8c1dd903f55 | 100644:84a7c6ad4e75 | 100644:c8c1dd903f55 | 100644:84a7c6ad4e75 |
| `apps/backend/src/realtime/realtime-adult-revocation.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | OTHER_ONLY | 100644:db501818ab2c | 100644:db501818ab2c | 100644:d00c0dd2a2cf | 100644:d00c0dd2a2cf | 100644:3541d679c50e | 100644:4eea2408a0e1 |
| `apps/backend/src/realtime/realtime-age-handshake.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | — | 100644:f89b71cb6f95 | 100644:f89b71cb6f95 | 100644:038630a3b1a4 | 100644:038630a3b1a4 | 100644:a65073030d38 | 100644:038630a3b1a4 |
| `apps/backend/src/realtime/realtime-credential-sweep.spec.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:5038017900db | 100644:ff21890c05b7 |
| `apps/backend/src/realtime/realtime-emitter.service.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:3a858c186ffe | 100644:3a858c186ffe | 100644:6ffeb24ddc4b | 100644:6ffeb24ddc4b | 100644:3a858c186ffe | 100644:6ffeb24ddc4b |
| `apps/backend/src/realtime/realtime-recipient-privacy.spec.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:b3eb7e44ec0e | 100644:b3eb7e44ec0e | 100644:b3eb7e44ec0e | 100644:b3eb7e44ec0e | 100644:f9123738bba1 | 100644:dc1082592263 |
| `apps/backend/src/realtime/realtime-session-revocation.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | 100644:b0b51994fc4e | 100644:91cc7a690818 | — | 100644:9bd9e8177b1a |
| `apps/backend/src/realtime/realtime.dto.ts` | SECURITY | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:da628690237f | 100644:da628690237f | 100644:a5af10ef6270 | 100644:4ec11bc4fb27 | 100644:da628690237f | 100644:4ec11bc4fb27 |
| `apps/backend/src/realtime/realtime.gateway.chat.spec.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:95ea60c8bf69 | 100644:95ea60c8bf69 | 100644:95ea60c8bf69 | 100644:95ea60c8bf69 | 100644:3d8531569cb2 | 100644:f42869b3f4cd |
| `apps/backend/src/realtime/realtime.gateway.socket-integration.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:591d9f4fc044 | 100644:568f1ad5bee9 | 100644:63b22f8c5439 | 100644:2eb0282a7367 | 100644:5a2d1a0f8e55 | 100644:d8c13b620c70 |
| `apps/backend/src/realtime/realtime.gateway.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:a62f2f7a46f0 | 100644:a62f2f7a46f0 | 100644:ba4233917de8 | 100644:cfb03b0557e2 | 100644:093aada74eb2 | 100644:a15880846dfc |
| `apps/backend/src/realtime/realtime.location-revocation.spec.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:047bc13aed68 | 100644:047bc13aed68 | 100644:047bc13aed68 | 100644:047bc13aed68 | 100644:a5f440f1a2ba | 100644:d98a6ee0d780 |
| `apps/backend/src/realtime/realtime.redis-adapter.integration.spec.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:9154c99c9df7 | 100644:9154c99c9df7 | 100644:9154c99c9df7 | 100644:9154c99c9df7 | 100644:4cc9dea84436 | 100644:036e1186540b |
| `apps/backend/src/realtime/realtime.socketio-location-revocation.integration.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | — | 100644:d02df7dcd7fe | 100644:d02df7dcd7fe | 100644:22c45b42d97a | 100644:22c45b42d97a | 100644:104d88853741 | 100644:22c45b42d97a |
| `apps/backend/src/realtime/redis-io.adapter.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | — | 100644:aa6ef2c4a822 | 100644:aa6ef2c4a822 | 100644:d9a6a2207dc7 | 100644:d9a6a2207dc7 | 100644:b435aa9537c2 | 100644:d9a6a2207dc7 |
| `apps/backend/src/realtime/socket-io-redis.config.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | 100644:c5f16fbc59da | 100644:c5f16fbc59da | 100644:b82b616de2eb | 100644:b82b616de2eb | 100644:b82b616de2eb | 100644:b82b616de2eb |
| `apps/backend/src/realtime/socket-io-wire-test-client.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:3adad2274ce9 | — | 100644:ca93b7799867 | 100644:ca93b7799867 | — | 100644:ca93b7799867 |
| `apps/backend/src/realtime/socket-session-epoch.spec.ts` | SECURITY | C2_ONLY | SAME_FINAL | SAME_FINAL | — | — | — | 100644:b283d545881b | 100644:b283d545881b | 100644:b283d545881b |
| `apps/backend/src/realtime/socket-session-epoch.ts` | SECURITY | C2_ONLY | SAME_FINAL | SAME_FINAL | — | — | — | 100644:1ff33a22686b | 100644:1ff33a22686b | 100644:1ff33a22686b |
| `apps/backend/src/realtime/ws-jwt.guard.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | OTHER_ONLY | 100644:888f8695fbda | 100644:888f8695fbda | 100644:f2de85c40ddd | 100644:f2de85c40ddd | 100644:82496f027fe4 | 100644:fdcc6e75dae3 |
| `apps/backend/src/realtime/ws-jwt.guard.ts` | SECURITY | C2_ONLY | SAME_FINAL | — | 100644:6b89f120a885 | 100644:6b89f120a885 | 100644:3813e486c875 | 100644:3813e486c875 | 100644:3813e486c875 | 100644:3813e486c875 |
| `apps/mobile/android/gradle/wrapper/gradle-wrapper.jar` | REVIEW | — | — | OTHER_ONLY | 100644:51cbd2a6f812 | 100644:51cbd2a6f812 | 100644:51cbd2a6f812 | 100644:51cbd2a6f812 | 100644:51cbd2a6f812 | 100644:9bbc975c742b |
| `apps/mobile/android/gradle/wrapper/gradle-wrapper.properties` | REVIEW | — | — | OTHER_ONLY | 100644:37f853b1c84d | 100644:37f853b1c84d | 100644:37f853b1c84d | 100644:37f853b1c84d | 100644:37f853b1c84d | 100644:c99f97449423 |
| `apps/mobile/android/gradlew` | REVIEW | — | — | OTHER_ONLY | 100755:249efbb032ce | 100755:249efbb032ce | 100755:249efbb032ce | 100755:249efbb032ce | 100755:249efbb032ce | 100755:d24fc200c47e |
| `apps/mobile/android/gradlew.bat` | REVIEW | — | — | OTHER_ONLY | 100644:03754c4c3d92 | 100644:03754c4c3d92 | 100644:03754c4c3d92 | 100644:03754c4c3d92 | 100644:03754c4c3d92 | 100644:640d68685c14 |
| `apps/mobile/scripts/legal-publication-gate.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:ac4aedb67548 | 100644:ac4aedb67548 | 100644:ac4aedb67548 | 100644:ac4aedb67548 | 100644:f2877e80ee1f | 100644:f2877e80ee1f |
| `apps/mobile/scripts/legal-publication-gate.test.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:3ef851d15e86 | 100644:3ef851d15e86 | 100644:3ef851d15e86 | 100644:3ef851d15e86 | 100644:be9b1cc6cd72 | 100644:be9b1cc6cd72 |
| `apps/mobile/src/api/client.spec.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:ccddf120fce1 | 100644:ccddf120fce1 | 100644:ccddf120fce1 | 100644:fe10d5f889cf | 100644:b339ffb920ae | 100644:f61773f7bb0c |
| `apps/mobile/src/api/client.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:dc9bdd670094 | 100644:dc9bdd670094 | 100644:dc9bdd670094 | 100644:dde997606cda | 100644:4127c9529f32 | 100644:23cf38372526 |
| `apps/mobile/src/api/tokenStore.spec.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:deb23ef53cc5 | 100644:deb23ef53cc5 | 100644:deb23ef53cc5 | 100644:16021b6a1102 | 100644:fe2203fcb54c | 100644:58acbfb76146 |
| `apps/mobile/src/api/tokenStore.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:0b2d16e6ae02 | 100644:0b2d16e6ae02 | 100644:0b2d16e6ae02 | 100644:3b1471e5a375 | 100644:275d11363a81 | 100644:6df2e090f299 |
| `apps/mobile/src/components/map/MapFilterRow.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:91cd54838b06 | 100644:91cd54838b06 | 100644:91cd54838b06 | 100644:91cd54838b06 | 100644:d2aa8a8dbb7c | 100644:d2aa8a8dbb7c |
| `apps/mobile/src/constants/app.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:2141a081e780 | 100644:2141a081e780 | 100644:2141a081e780 | 100644:2141a081e780 | 100644:18bcaad0d18a | 100644:18bcaad0d18a |
| `apps/mobile/src/features/auth/authSlice.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:04b42a786b82 | 100644:04b42a786b82 | 100644:04b42a786b82 | 100644:e36f0189dc2d | 100644:04b42a786b82 | 100644:7a0d4e004751 |
| `apps/mobile/src/features/auth/termsAcceptanceSlice.spec.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:9d0d5fb50531 | 100644:9d0d5fb50531 |
| `apps/mobile/src/features/auth/termsAcceptanceSlice.ts` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:3b6c5ca867a9 | 100644:3b6c5ca867a9 |
| `apps/mobile/src/features/chat/useLiveLocationShare.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:21f46b323148 | 100644:21f46b323148 | 100644:d24e8c3a8a7a | 100644:13a6d9f1015a | 100644:21f46b323148 | 100644:9afbfabd2b56 |
| `apps/mobile/src/features/chat/usePeerLocationLease.spec.tsx` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | 100644:92f6c39eea99 | 100644:9d33b2ad6dc3 | — | 100644:08cb18fb5452 |
| `apps/mobile/src/features/chat/usePeerLocationLease.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | 100644:0ae0418109db | 100644:6fc11564c86b | — | 100644:6fb7b44e4739 |
| `apps/mobile/src/features/discovery/useDiscovery.spec.tsx` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:4a086a6b66f9 | 100644:4a086a6b66f9 | 100644:81902627262d | 100644:3b1f12306d86 | 100644:4a086a6b66f9 | 100644:242f51f33aff |
| `apps/mobile/src/features/discovery/useDiscovery.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:3929ed9535f9 | 100644:3929ed9535f9 | 100644:a2d7cac6d15d | 100644:c2b32bf70d3a | 100644:3929ed9535f9 | 100644:80ae8fee732d |
| `apps/mobile/src/features/friends/friendsSlice.spec.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:22eed545790d | 100644:22eed545790d | 100644:814b4f7c5dd4 | 100644:814b4f7c5dd4 | 100644:22eed545790d | 100644:814b4f7c5dd4 |
| `apps/mobile/src/features/friends/friendsSlice.ts` | REVIEW | C2_ONLY | C2_ONLY | OTHER_ONLY | 100644:e4067afeb8d8 | 100644:e4067afeb8d8 | 100644:d93478553b37 | 100644:d93478553b37 | 100644:e4067afeb8d8 | 100644:aa1dc3c02e2d |
| `apps/mobile/src/features/map/pinInteraction.machine.spec.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:67fc1dde07ec | 100644:67fc1dde07ec | 100644:67fc1dde07ec | 100644:67fc1dde07ec | 100644:897ff0775dc1 | 100644:897ff0775dc1 |
| `apps/mobile/src/features/map/usePinInteraction.ts` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:4330711d92cf | 100644:4330711d92cf | 100644:4330711d92cf | 100644:4330711d92cf | 100644:c0f0ba3f808e | 100644:c0f0ba3f808e |
| `apps/mobile/src/lib/pushNotifications.spec.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | — | 100644:53c55b0e3f91 | — | 100644:36bf90aa864f |
| `apps/mobile/src/lib/pushNotifications.ts` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | 100644:7abbae8e0a41 | 100644:7abbae8e0a41 | 100644:7abbae8e0a41 | 100644:a13ac83e6256 | 100644:7abbae8e0a41 | 100644:ba2d32dc5950 |
| `apps/mobile/src/navigation/AppNavigator.spec.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:4224f5676491 | 100644:4224f5676491 |
| `apps/mobile/src/navigation/AppNavigator.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:2d744b1282e5 | 100644:2d744b1282e5 | 100644:2d744b1282e5 | 100644:2d744b1282e5 | 100644:4b3dfa5be51f | 100644:4b3dfa5be51f |
| `apps/mobile/src/navigation/focusUserOnMap.ts` | REVIEW | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:9013751edaf3 | 100644:9013751edaf3 | 100644:9013751edaf3 | 100644:0809d6d43aa1 | 100644:9013751edaf3 | 100644:0809d6d43aa1 |
| `apps/mobile/src/realtime/socketOutboxReplay.ts` | SECURITY | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:d4c64d875a10 | — | — |
| `apps/mobile/src/realtime/useSocket.session.spec.tsx` | SECURITY | C2_ONLY | C2_ONLY | BOTH_DIFFER | — | — | — | 100644:b19172aa26a4 | — | 100644:40a2bbb8d57e |
| `apps/mobile/src/realtime/useSocket.ts` | SECURITY | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:9997b665714b | 100644:9997b665714b | 100644:9997b665714b | 100644:45397f2733e1 | 100644:7944ffb5a675 | 100644:91c9ae5b874c |
| `apps/mobile/src/screens/EventCreateScreen.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:39a91b1f7e9a | 100644:39a91b1f7e9a | 100644:39a91b1f7e9a | 100644:39a91b1f7e9a | 100644:a9d452ac209f | 100644:a9d452ac209f |
| `apps/mobile/src/screens/FriendsListScreen.tsx` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:4c7269381842 | 100644:4c7269381842 | 100644:6f7f7b1da55a | 100644:6f7f7b1da55a | 100644:4c7269381842 | 100644:6f7f7b1da55a |
| `apps/mobile/src/screens/ListingCreateScreen.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:531609162981 | 100644:531609162981 | 100644:531609162981 | 100644:531609162981 | 100644:156b74b813ca | 100644:156b74b813ca |
| `apps/mobile/src/screens/ListingDetailScreen.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:b8a3a006166a | 100644:b8a3a006166a | 100644:b8a3a006166a | 100644:b8a3a006166a | 100644:fcec2aa817a3 | 100644:fcec2aa817a3 |
| `apps/mobile/src/screens/MapScreen.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:b91738984aed | 100644:b91738984aed | 100644:b91738984aed | 100644:b91738984aed | 100644:d313f43a9c0d | 100644:d313f43a9c0d |
| `apps/mobile/src/screens/ProfileEditScreen.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:5a5cdfd38da6 | 100644:5a5cdfd38da6 | 100644:5a5cdfd38da6 | 100644:5a5cdfd38da6 | 100644:a2c9aa2b05a1 | 100644:a2c9aa2b05a1 |
| `apps/mobile/src/screens/TermsAcceptanceScreen.tsx` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:d4a3eb038aa4 | 100644:d4a3eb038aa4 |
| `apps/mobile/src/store/index.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | OTHER_ONLY | 100644:c604eb2add53 | 100644:c604eb2add53 | 100644:2529cbd797eb | 100644:2529cbd797eb | 100644:f055d4ac2953 | 100644:f6b6310a6f68 |
| `docs/EVENT_REVIEWS.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:76af7b98e240 | 100644:76af7b98e240 | 100644:76af7b98e240 | 100644:76af7b98e240 | 100644:0dad171bd47a | 100644:0dad171bd47a |
| `docs/GOOGLE_PLAY_RELEASE_2026-11-05.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:40657a4fc8a0 | 100644:40657a4fc8a0 | 100644:40657a4fc8a0 | 100644:40657a4fc8a0 | 100644:ac0e04fbffe3 | 100644:ac0e04fbffe3 |
| `docs/IA_NAVIGATION.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:8b02e66c6caa | 100644:8b02e66c6caa | 100644:8b02e66c6caa | 100644:8b02e66c6caa | 100644:f4ae7b48c734 | 100644:f4ae7b48c734 |
| `docs/ID_VERIFICATION_OPS.md` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:f49b667bdb78 | 100644:f49b667bdb78 | 100644:f49b667bdb78 | 100644:f49b667bdb78 | 100644:4d8f6c48b7a5 | 100644:4d8f6c48b7a5 |
| `docs/INTERACTIONS_HUB.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:b333b0eed1f5 | 100644:b333b0eed1f5 | 100644:b333b0eed1f5 | 100644:b333b0eed1f5 | 100644:66c9dad41ef5 | 100644:66c9dad41ef5 |
| `docs/MAP_CORE_10K_SPEC.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:b87b5a7c867e | 100644:b87b5a7c867e | 100644:b87b5a7c867e | 100644:b87b5a7c867e | 100644:f68e6de862a6 | 100644:f68e6de862a6 |
| `docs/MAP_V1_DOD.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:ed9c238307c0 | 100644:ed9c238307c0 | 100644:ed9c238307c0 | 100644:ed9c238307c0 | 100644:7991dffd9b91 | 100644:7991dffd9b91 |
| `docs/PASSWORD_RECOVERY.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:907a56c5e5ff | 100644:907a56c5e5ff | 100644:907a56c5e5ff | 100644:907a56c5e5ff | 100644:e4e80ea1088a | 100644:e4e80ea1088a |
| `docs/PLAY_CLOSED_TESTING.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:e917e49d9c17 | 100644:e917e49d9c17 | 100644:e917e49d9c17 | 100644:e917e49d9c17 | 100644:3eecc978d255 | 100644:3eecc978d255 |
| `docs/POSTHOG_ANALYTICS_V1_1.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:f5627490c7d6 | 100644:f5627490c7d6 | 100644:f5627490c7d6 | 100644:f5627490c7d6 | 100644:a0d0b733cf77 | 100644:a0d0b733cf77 |
| `docs/PRODUCT_ANALYTICS_V1.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:cf3d89132111 | 100644:cf3d89132111 | 100644:cf3d89132111 | 100644:cf3d89132111 | 100644:ad25f85dd4ab | 100644:ad25f85dd4ab |
| `docs/REDIS_DURABILITY.md` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:1b2ed49230cd | 100644:1b2ed49230cd | 100644:1b2ed49230cd | 100644:1b2ed49230cd | 100644:8450003cf5b7 | 100644:8450003cf5b7 |
| `docs/RELEASE_READINESS_V1.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:2827b2750806 | 100644:2827b2750806 | 100644:2827b2750806 | 100644:2827b2750806 | 100644:e17f73841d57 | 100644:e17f73841d57 |
| `docs/RENDER_PRODUCTION_CUTOVER.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:ec63124077a7 | 100644:ec63124077a7 | 100644:ec63124077a7 | 100644:ec63124077a7 | 100644:6f41e72a3eb7 | 100644:6f41e72a3eb7 |
| `docs/STATUS_CURRENT.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:7c23a712be16 | 100644:7c23a712be16 | 100644:7c23a712be16 | 100644:7c23a712be16 | 100644:e6108a00470e | 100644:e6108a00470e |
| `docs/WEB_CLIENT_V1.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:b83a1c84e05f | 100644:b83a1c84e05f | 100644:b83a1c84e05f | 100644:b83a1c84e05f | 100644:2d2eb2dfd199 | 100644:2d2eb2dfd199 |
| `docs/WEB_MAP_STACK_ADR.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:3ee6e3b8a710 | 100644:3ee6e3b8a710 | 100644:3ee6e3b8a710 | 100644:3ee6e3b8a710 | 100644:2043d9419f79 | 100644:2043d9419f79 |
| `docs/legal-review/NEXUS_PLAY_READINESS_REVIEW_2026-11-26.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:69f5c4db5531 | 100644:69f5c4db5531 |
| `docs/legal-review/NEXUS_TERMS_APPROVAL.example.json` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:9561c58a9260 | 100644:9561c58a9260 | 100644:9561c58a9260 | 100644:9561c58a9260 | 100644:d5b59cbd4e62 | 100644:d5b59cbd4e62 |
| `docs/legal-review/NEXUS_TERMS_PUBLICATION_GUIDE.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:6840ff900a73 | 100644:6840ff900a73 | 100644:6840ff900a73 | 100644:6840ff900a73 | 100644:9bb0ae89444a | 100644:9bb0ae89444a |
| `docs/legal/terms/index.html` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:f92da13a03f4 | 100644:f92da13a03f4 | 100644:f92da13a03f4 | 100644:f92da13a03f4 | 100644:c40fca20e334 | 100644:c40fca20e334 |
| `docs/maplibre-rollout.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:0ac7fff4edbc | 100644:0ac7fff4edbc | 100644:0ac7fff4edbc | 100644:0ac7fff4edbc | 100644:f789e8dc7e27 | 100644:f789e8dc7e27 |
| `docs/ops/NEXUS_C2_5_READ_ONLY_ATTESTATION.md` | DOCS | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:a937dcfc4ee3 | — | — |
| `docs/ops/NEXUS_STAGING_RUNTIME_ATTESTATION.md` | DOCS | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:1f039147be67 | — | — |
| `docs/ops/NEXUS_STAGING_UPSTASH_REDIS_SETUP.md` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:558e2c63e111 | 100644:558e2c63e111 | 100644:558e2c63e111 | 100644:558e2c63e111 | 100644:648abb7ce60b | 100644:648abb7ce60b |
| `docs/play-console-launch-checklist.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:944f59f10619 | 100644:944f59f10619 | 100644:944f59f10619 | 100644:944f59f10619 | 100644:74db68cb72c4 | 100644:74db68cb72c4 |
| `docs/play-console-submission-2026-11-26.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:f8c40855d963 | 100644:f8c40855d963 |
| `docs/qa/NEXUS_ACCESS_TOKEN_REVOCATION_GATE.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:7ef513e8b760 | 100644:7ef513e8b760 | 100644:7ef513e8b760 | 100644:7ef513e8b760 | 100644:937e48ae9600 | 100644:937e48ae9600 |
| `docs/qa/NEXUS_ACCOUNT_DELETION_OUTBOX_REHEARSAL.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:d0d9c537bf83 | 100644:d0d9c537bf83 | 100644:d0d9c537bf83 | 100644:d0d9c537bf83 | 100644:fe4dbaeaa647 | 100644:fe4dbaeaa647 |
| `docs/qa/NEXUS_ACCOUNT_DELETION_SECURITY_GATE.md` | DOCS | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:164fb223c19b | 100644:164fb223c19b | 100644:164fb223c19b | 100644:87355b4dc86c | 100644:55a8861d2823 | 100644:55a8861d2823 |
| `docs/qa/NEXUS_ATOMIC_ACCOUNT_DELETION_CAPABILITY.md` | DOCS | C2_ONLY | C2_ONLY | C2_ONLY | — | — | — | 100644:00b426de0ec0 | — | — |
| `docs/qa/NEXUS_AUTHORIZATION_WRITER_READER_INVENTORY.md` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:ebbbe5e15878 | 100644:ebbbe5e15878 | — | 100644:ebbbe5e15878 |
| `docs/qa/NEXUS_CHAT_AUTHORIZATION_PERFORMANCE_REVIEW.md` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:1c8aa5f4a989 | 100644:1c8aa5f4a989 | — | 100644:1c8aa5f4a989 |
| `docs/qa/NEXUS_DISTRIBUTED_PRIVACY_FENCING_DESIGN.md` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:b0af64d6ae69 | 100644:b0af64d6ae69 | — | 100644:b0af64d6ae69 |
| `docs/qa/NEXUS_GATE_2_3C_DISPOSABLE_ACL.md` | DOCS | — | C2_ONLY | — | 100644:6eaa93be3f56 | — | 100644:6eaa93be3f56 | 100644:6eaa93be3f56 | — | 100644:6eaa93be3f56 |
| `docs/qa/NEXUS_GATE_2_3D_DELETION_WORKER.md` | DOCS | C2_ONLY | C2_ONLY | C2_ONLY | 100644:01a4f7769e9f | — | 100644:01a4f7769e9f | 100644:630453fe2d97 | — | 100644:01a4f7769e9f |
| `docs/qa/NEXUS_INF_09B_ACL_RECONCILIATION.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:2da934302abc |
| `docs/qa/NEXUS_INF_09C6_MODERATION_FALLBACK_REMOVAL.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:fe51bbe895dc |
| `docs/qa/NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:a5dc127e2601 |
| `docs/qa/NEXUS_INF_09C_APPLICATION_ROUTING.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:dc01d53c8730 |
| `docs/qa/NEXUS_INF_09C_PRIVILEGED_IDENTITIES.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:695f1368d0b4 |
| `docs/qa/NEXUS_PLAY_RELEASE_GATE_2026-12-03.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:08d9ca55213c | 100644:08d9ca55213c |
| `docs/qa/NEXUS_PUBLIC_PROFILE_MAP_PRIVACY_AUDIT.md` | SECURITY | C2_ONLY | C2_ONLY | — | — | — | 100644:64bb309fada2 | 100644:64bb309fada2 | — | 100644:64bb309fada2 |
| `docs/qa/NEXUS_REDIS_STARTUP_SAFETY.md` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:992b4da964b4 | 100644:992b4da964b4 |
| `docs/qa/NEXUS_SAFE_LOCAL_SEEDER.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:4dad48df3509 | 100644:4dad48df3509 |
| `docs/qa/NEXUS_STAGING_FRESH_BOOTSTRAP_GATE.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:95000f493556 | 100644:95000f493556 | 100644:95000f493556 | 100644:95000f493556 | 100644:ece6ce456cdc | 100644:125828bcb58f |
| `docs/qa/NEXUS_STAGING_ROLE_REHEARSAL.md` | DOCS | C2_ONLY | C2_ONLY | C2_ONLY | 100644:745de9cae0d7 | 100644:745de9cae0d7 | 100644:745de9cae0d7 | 100644:f6913524f98b | 100644:745de9cae0d7 | 100644:745de9cae0d7 |
| `docs/qa/NEXUS_STAGING_RUNTIME_PRIVILEGE_EXTENSION.md` | DOCS | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:8d56d689e729 | 100644:8d56d689e729 | 100644:8d56d689e729 | 100644:9aa80931e083 | 100644:7792b4718c4c | 100644:7792b4718c4c |
| `docs/qa/NEXUS_STAGING_SECURITY_PHASE_II.md` | DOCS | C2_ONLY | C2_ONLY | C2_ONLY | 100644:23b6b8e222d3 | 100644:23b6b8e222d3 | 100644:23b6b8e222d3 | 100644:608fa56a8348 | 100644:23b6b8e222d3 | 100644:23b6b8e222d3 |
| `docs/qa/NEXUS_STG_05C_RECOVERY_READINESS.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:cfa63192ec9a |
| `docs/qa/NEXUS_STG_05_BLOCKER_TRACKER.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:e3b646980e0f |
| `docs/qa/NEXUS_WORLDS_2_MOBILE_ACCEPTANCE.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:4e89859ebd2f | 100644:4e89859ebd2f | 100644:4e89859ebd2f | 100644:4e89859ebd2f | 100644:5245afd86483 | 100644:5245afd86483 |
| `docs/qa/NEXUS_WORLDS_QA_BUILD_RUNBOOK.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:aba10bb2a848 | 100644:aba10bb2a848 | 100644:aba10bb2a848 | 100644:aba10bb2a848 | 100644:a3481a7703b8 | 100644:a3481a7703b8 |
| `docs/qa/SONAR_05_ANDROID_DEPENDENCY_PROVENANCE.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:e13ef36955c1 |
| `docs/qa/SONAR_06_COVERAGE_REPORTING_INTEGRITY.md` | DOCS | — | — | OTHER_ONLY | — | — | — | — | — | 100644:286b438fa1b8 |
| `docs/qa/SONAR_VII_ANDROID_SIGNING_ISOLATION.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:bb04bc8584b2 | 100644:bb04bc8584b2 |
| `docs/staging-v8-isolation.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:f53480676cb4 | 100644:f53480676cb4 | 100644:f53480676cb4 | 100644:f53480676cb4 | 100644:4da95f115996 | 100644:4da95f115996 |
| `docs/worlds/W2-6-ANDROID-QA-CHECKLIST.md` | DOCS | — | OTHER_ONLY | OTHER_ONLY | 100644:0cd61e323dc0 | 100644:0cd61e323dc0 | 100644:0cd61e323dc0 | 100644:0cd61e323dc0 | 100644:732cd7876f91 | 100644:732cd7876f91 |
| `package.json` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:9d7a8a89ef12 | 100644:9d7a8a89ef12 | 100644:9d7a8a89ef12 | 100644:9d7a8a89ef12 | 100644:615212c1e969 | 100644:615212c1e969 |
| `packages/shared/src/api.ts` | REVIEW | C2_ONLY | C2_ONLY | — | 100644:dc3372aae83f | 100644:dc3372aae83f | 100644:be63a3eed319 | 100644:be63a3eed319 | 100644:dc3372aae83f | 100644:be63a3eed319 |
| `packages/shared/src/events.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | BOTH_DIFFER | 100644:a2bf8e7b61d5 | 100644:a2bf8e7b61d5 | 100644:02fbb038cc90 | 100644:a98e2722c194 | 100644:402df85aef1f | 100644:47d4aa205121 |
| `packages/shared/src/index.ts` | REVIEW | C2_ONLY | BOTH_DIFFER | — | 100644:a78e441599ba | 100644:a78e441599ba | 100644:0537a26dc52e | 100644:0537a26dc52e | 100644:09caa41658d5 | 100644:0537a26dc52e |
| `packages/shared/src/marketplaceDiscovery.ts` | SECURITY | C2_ONLY | C2_ONLY | SAME_FINAL | 100644:9dc1de9364b6 | 100644:9dc1de9364b6 | 100644:20f2558d450e | 100644:4d5da90eeed2 | 100644:9dc1de9364b6 | 100644:4d5da90eeed2 |
| `packages/shared/src/presence-lease.ts` | REVIEW | C2_ONLY | C2_ONLY | — | — | — | 100644:a63083b16371 | 100644:a63083b16371 | — | 100644:a63083b16371 |
| `packages/shared/src/ugc-terms.ts` | REVIEW | C2_ONLY | SAME_FINAL | — | — | — | 100644:9cced2ccf3fd | 100644:9cced2ccf3fd | 100644:9cced2ccf3fd | 100644:9cced2ccf3fd |
| `scripts/android-two-device-privacy-e2e.sh` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | 100644:609dbf7a481a | 100644:609dbf7a481a | 100644:609dbf7a481a | 100644:609dbf7a481a | 100644:a728de3f695f | 100644:a728de3f695f |
| `scripts/ci/admin-verification-detail.test.mjs` | SECURITY | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:b91617bddedd | 100644:b91617bddedd |
| `scripts/ci/check-markdown-links.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:1fbe7df27c0f | 100644:1fbe7df27c0f |
| `scripts/ci/check-markdown-links.test.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:b2ac2b885858 | 100644:b2ac2b885858 |
| `scripts/ci/check-play-release-workflow.test.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:9309e0a6d079 | 100644:9309e0a6d079 | 100644:9309e0a6d079 | 100644:9309e0a6d079 | 100644:e637e33677d2 | 100644:e637e33677d2 |
| `scripts/ci/gradle-provenance.cjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:77616c43edad |
| `scripts/ci/gradle-provenance.test.cjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:c877d0369347 |
| `scripts/ci/normalize-lcov.mjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:11f1c0cbb727 |
| `scripts/ci/normalize-lcov.test.mjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:250d2d319014 |
| `scripts/ci/numeric-api-modernization.test.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:7d3b32758606 | 100644:7d3b32758606 |
| `scripts/ci/probe-public-doc-urls.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:0e6da5d32e17 | 100644:0e6da5d32e17 |
| `scripts/ci/probe-public-doc-urls.test.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:4d6a9748b0a2 | 100644:4d6a9748b0a2 |
| `scripts/ci/verify-qa-apk.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | — | — | — | — | 100644:8c5767a86e18 | 100644:8c5767a86e18 |
| `scripts/legal/prepare-approved-terms.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:5811b83ca539 | 100644:5811b83ca539 | 100644:5811b83ca539 | 100644:5811b83ca539 | 100644:cc95264ed0dd | 100644:cc95264ed0dd |
| `scripts/legal/prepare-approved-terms.test.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:8b195f1d948a | 100644:8b195f1d948a | 100644:8b195f1d948a | 100644:8b195f1d948a | 100644:244f8e473050 | 100644:244f8e473050 |
| `scripts/qa-safe-log.cjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:5ba583562b87 |
| `scripts/qa-safe-log.test.cjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:c776a6b1d3a3 |
| `scripts/synthetic-monitor-security.mjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:297e2403a0c6 |
| `scripts/synthetic-monitor-security.test.mjs` | REVIEW | — | — | OTHER_ONLY | — | — | — | — | — | 100644:24b9d8615f09 |
| `scripts/synthetic-monitor.mjs` | REVIEW | — | — | OTHER_ONLY | 100644:dc4ba465d588 | 100644:dc4ba465d588 | 100644:dc4ba465d588 | 100644:dc4ba465d588 | 100644:dc4ba465d588 | 100644:3dc3c20f679b |
| `scripts/test-gamification.cjs` | REVIEW | — | — | OTHER_ONLY | 100644:3b8c0ba8f37c | 100644:3b8c0ba8f37c | 100644:3b8c0ba8f37c | 100644:3b8c0ba8f37c | 100644:3b8c0ba8f37c | 100644:d2e0302573e8 |
| `scripts/test-geofence-push.cjs` | REVIEW | — | — | OTHER_ONLY | 100644:b816a6483217 | 100644:b816a6483217 | 100644:b816a6483217 | 100644:b816a6483217 | 100644:b816a6483217 | 100644:ea5a86951b35 |
| `tools/figma/nexa-library/code.js` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:118c86bf1afe | 100644:118c86bf1afe | 100644:118c86bf1afe | 100644:118c86bf1afe | 100644:80ce1b8e3a18 | 100644:80ce1b8e3a18 |
| `tools/figma/nexa-library/plugin.template.js` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:e150348ede39 | 100644:e150348ede39 | 100644:e150348ede39 | 100644:e150348ede39 | 100644:c40bf700c98c | 100644:c40bf700c98c |
| `tools/figma/nexa-library/test.mjs` | REVIEW | — | OTHER_ONLY | OTHER_ONLY | 100644:590ccdd15b70 | 100644:590ccdd15b70 | 100644:590ccdd15b70 | 100644:590ccdd15b70 | 100644:3cb2b8df63ac | 100644:3cb2b8df63ac |
| `web/e2e/connections-actions.e2e.mjs` | REVIEW | C2_ONLY | C2_ONLY | OTHER_ONLY | 100644:95773416e9a4 | 100644:95773416e9a4 | 100644:6b84ef32a859 | 100644:6b84ef32a859 | 100644:95773416e9a4 | 100644:8b9042d96ab1 |
| `web/e2e/presence-cache.contract.test.mjs` | REVIEW | C2_ONLY | C2_ONLY | — | — | — | 100644:74487ecd15d5 | 100644:74487ecd15d5 | — | 100644:74487ecd15d5 |
| `web/src/app.ts` | REVIEW | C2_ONLY | C2_ONLY | OTHER_ONLY | 100644:35df4de7cf57 | 100644:35df4de7cf57 | 100644:7dcde22ebd27 | 100644:7dcde22ebd27 | 100644:35df4de7cf57 | 100644:7c7465d0d2cc |
| `web/src/presence-cache.ts` | REVIEW | C2_ONLY | C2_ONLY | — | — | — | 100644:e4603beb38ce | 100644:e4603beb38ce | — | 100644:e4603beb38ce |
| `web/src/realtime.ts` | SECURITY | C2_ONLY | C2_ONLY | — | 100644:c507cac1f6cc | 100644:c507cac1f6cc | 100644:c3a39f92b5d7 | 100644:c3a39f92b5d7 | 100644:c507cac1f6cc | 100644:c3a39f92b5d7 |
