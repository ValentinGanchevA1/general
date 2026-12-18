# NEXUS — Stable Google Play Release critical path (2026-12-09)

**Status: Alpha observational evidence available; STG-05 BLOCKED; Production NO-GO.** Release First directive remains in force. This is a progress checkpoint and prioritized execution specification, not authorization for implementation, migration, merge, deployment, provider changes, signing or publishing.

## Pinned snapshot

Master 866b15ea736e6472f620be82ec02c174ad745e8a; current C2 target e8f9d62b6071492750bb133099382e231500c099. 27 open PRs, 25 drafts, 2 non-drafts. Exact-head checks observed 2026-12-09:

| PR | Head | Success / total | Other checks | Disposition |
|---|---|---:|---|---|
| #1228 | 6d0ac08a333c5794ccc251da12edec190a434cc9 | 7/9 | neutral 1, skipped 1 | ACTIVE; unmergeable; Sonar 6 new issues, 0 hotspots |
| #1261 | efedbb227c8666f8f63c23661850b4aab4a89c69 | 17/19 | skipped 2 | ACTIVE/HOLD; prior check API uncertainty resolved; 0 new findings |
| #1258 | 2e77cc27b53fd261030043e0fd8695701101cc72 | 20/22 | skipped 2 | ACTIVE; disposable signing evidence only |
| #1243 | 4981fb18d435c7032d15e01efcfe0814ce5078f2 | 32/36 | skipped 4 incl. two-device location/P1 | HOLD; Sonar 9 new issues |
| #1224 | a8af100117cc4360ce46d6fcc3bab5fe95141c76 | 13/14 | skipped 1 | HOLD; approval NO-GO |
| #1260 | fb150a438ae1918950e3c5bd16dee2621c754883 | 16/20 | skipped 4 incl. OIDC scanner | HOLD; actual LCOV ingestion unverified |
| #1259 | 0ae1ef3ba3fbdc863a71e978a6744fe1761b795e | 15/17 | skipped 2 | docs merge candidate, separate approval |
| #1265 | 763128cfe8f54acbdf40102348158fa370c35125 | 16/18 | skipped 2 | docs ready for review, conditional smoke test |
| #1263 | 3bdaf580948bdce12f94c7640ac50bdc4afa3471 | 15/17 | skipped 2 | parent documentation CI PASS |
| #1264 | d6dbfc00f8dbf92f4c801bfcf7a7bd48219473b1 | 30/32 | skipped 2 incl. two-device location | HOLD; 31 workflow files incl. signing; review pins/permissions and release reproducibility before approval |

All ten above had no failed/pending checks; Sonar reported 0% new-code coverage on these summaries, not proof of missing tests or imported LCOV. All remaining 17 PR heads also inspected: #1110, #1109, #1074, #1059 have failed checks; #1073 cancelled iOS check. These are frozen/close-candidate scopes; retain status, do not remediate unrelated features. #1199 DO NOT MERGE. Keep active WIP 3 (#1228, #1261, #1258), evidence PRs outside implementation WIP. No Phase II.8 unified candidate observed among open PRs.

## Release gate decisions (ordered dependencies)

| Gate | Owner/workstream | Required output and acceptance | Current |
|---|---|---|---|
| REL-01 scope | Owner | Freeze launch scope: map/discovery, auth, safe interactions, necessary core capabilities; Dating OFF, MANY WORLDS deferred. Inventory every exposed feature, remove from listing or disable non-ready features only by approved tested configuration. | Scope directive exists; final feature matrix OPEN |
| REL-02 candidate | #1228/#1243 | Explicit approval for isolated master-based validation candidate, review native conflict evidence (28 #1243/C2 conflicts and automatic merges), preserve master legal/age/Dating/release guards and all historical migration bytes. Resolve 0080/0081 naming only after target/provenance checks and owner authorization. No retarget/rebase of original PRs. | BLOCKED |
| REL-03 offline remediation | #1228, II.7-B | REM-01–05 + ACL-R01–16/OFF-01–17 on real disposable PG17/PostGIS/Redis services, mocked providers: location expiry, stories durable recovery, analytics retention isolation, account deletion capability/intent, epoch/privacy, worker TLS/pool/ACL drift. All applicable tests and exact-head CI pass; individual Sonar findings dispositioned, actual LCOV import demonstrated. Stop if new persistence/migration needs approval. | NOT RUN unified |
| REL-04 recovery & identity | #1261 | Verify actual runtime DB/Redis targets without granting tracker access to runtime; approved backup plus isolated restore and measured recovery; reconcile 85 ledger/14 ledger-only, preserve timestamps, no blanket aliases or blind replay. Confirm 0079 absence and migration dependency order. | BLOCKED |
| REL-05 managed staging | #1224 | Separate owner approval only after REL-02–04. Exact candidate staging migration/ACL cutover, verified restricted API/worker login, TLS, Redis isolation, readiness, no unexplained permission denials, real-provider sandbox and negative tests; rollback/recovery proven; STG-05 explicit sign-off. | NO-GO |
| REL-06 production backend | #1261/#1228 | Separately approved production migration and backend deploy with restore/rollback plan, staging parity, owner sign-off; verify auth/map/chat/privacy/deletion and Terms/age, safe scheduler/provider behavior, operational monitoring. Never postgres/service_role as workaround. | NO-GO |
| REL-07 signing | #1258 | Reconcile against current master, protected environments and independently approved upload certificate pin; freeze signed build SHA; verify max Play versionCode across all tracks; build signed AAB with publish=false only after approval, verify AAB digest/signature/merged manifest, retain exact artifact. | Disposable PASS only |
| REL-08 Play compliance | Owner + #1259/#1265 | Verify Console App content: 18+ target audience, IARC rating, Data safety, child safety standards/reporting/contact, privacy/Terms URLs and hash-bound enforcement, external + in-app deletion, reviewer access, permission declarations, listing/countries, SDK data flows. Master targetSdk/compileSdk 36 and source removes READ_MEDIA_IMAGES/VIDEO; actual distributed AAB must confirm. | UNKNOWN Console / source scoped PASS |
| REL-09 closed test | Owner + #1265 | Install/update through actual Play opt-in with exact signed candidate; Huawei Nova 11 and second Android, Android 13+ picker and newer OS, clean install/upgrade, cold/warm login, map, event/RSVP, interactions/chat, two-client block/report/revocation, denied permission/offline, deletion and recovery; no unexplained P0/P1 failures. Capture tester feedback and Vitals. For applicable personal accounts 12 continuously opted-in testers for 14 days; confirm Console eligibility and apply for production access. | Conditional Alpha smoke only |
| REL-10 public release | Owner | Approved production access, exact tested artifact promoted, all required Console declarations and review complete, Bulgaria initially subject to owner confirmation; monitor crashes/ANR, auth, API errors, DB/Redis and moderation. Separate explicit publication approval; first production rollout may not support staged percentage. Stop further rollout/updates and use approved recovery plan on regression; no destructive database rollback. | NO-GO |

Parallel work: REL-08 Console evidence and tester enrollment may proceed while offline remediation runs, but never invite testers to unsafe builds. REL-07 signing verification can progress independently until actual signed build gate. No fixed release date until dependency gates accepted.

## Current release blockers and facts

[II.5](NEXUS_RELEASE_FIRST_PHASE_II_5_MANAGED_PROVENANCE_2026-12-07.md), [II.6](NEXUS_RELEASE_FIRST_PHASE_II_6_LEDGER_FINGERPRINTS_2026-12-07.md), [II.7](NEXUS_RELEASE_FIRST_PHASE_II_7_ACL_ROOT_CAUSE_2026-12-07.md), [II.7-B](NEXUS_RELEASE_FIRST_PHASE_II_7_B_ACL_RUNTIME_RECONCILIATION_2026-12-07.md) are the accepted documentary baselines, not fresh managed observations. Current named targets lacked both 0080 effects and 0079; historical execution elsewhere and actual binding unverified. Historical staging 32 SQLSTATE 42501 events (30 location, 1 stories, 1 analytics); 35 mismatching ACL contracts, 2 absent relations, 76 missing and 9 excess operation groups, 80 excess column-operation pairs. Do not blanket grant or disable retention/cleanup to pass. Conditional numbering preserves INF-08E 0080 and C2 proposed 0081, not authorized. Production ledger drift is separate.

Android evidence #1265 is conditional only; QA-001 login retry, QA-005 permissions, QA-006 rating/18+ need priority; avatar/marker/contrast retests remain. #1259 photo StoryViewer PASS for observed media; video playback/Play delivery not verified. Historical Alpha version 1.0.1 (13) is not current exact candidate evidence. Do not assign versionCode 14 without Console max check.

Master source inspection: apps/mobile/android/build.gradle compileSdkVersion=36 and targetSdkVersion=36; app/build.gradle has versionName 1.0.1, versionCode override and merged manifest broad-media gate; AndroidManifest.xml removes READ_MEDIA_IMAGES and READ_MEDIA_VIDEO, legacy READ_EXTERNAL_STORAGE maxSdkVersion=32. android-release.yml manual master-only signing, separate publish opt-in, legal version/hash check and generated AAB permission verification. #1258 strengthens signing; actual environment protections and artifact parity not verified.

Official Play references (checked 2026-12-09): target API requirements https://support.google.com/googleplay/android-developer/answer/11926878 ; applicable personal-account closed testing https://support.google.com/googleplay/android-developer/answer/14151465 ; release rollout https://support.google.com/googleplay/android-developer/answer/9859348 ; child safety https://support.google.com/googleplay/android-developer/answer/14747720 ; account deletion https://support.google.com/googleplay/android-developer/answer/13327111 ; sensitive permissions https://support.google.com/googleplay/android-developer/answer/16558241 . Actual private Console status is UNKNOWN, not inferred from listing.

## Immediate execution decision

Owner to approve Phase II.8 disposable-only implementation as one isolated candidate (not parallel new features); separate explicit migration numbering decision and managed remediation approval. Start with REM-01/02 and REL-04 evidence, while owner verifies Console track/tester/production access and declarations. Keep #1264 HOLD; #1265 documentation review only. No merge, close, deploy, remote SQL, credentials, migration edits/renames, rebase or runtime source changes performed by this checkpoint. New documentation commit requires its own CI.

---

## 2026-12-10 checkpoint — Phase II.8-C3-A / C3-B (documentation only)

**Disposition: LOCAL PATCHES READY FOR RECONCILIATION; MIG-DEC-01 HOLD; REL-02 BLOCKED; REL-03 NOT RUN unified; STG-05 BLOCKED; production NO-GO.** This addendum records the owner-approved disposable implementation workstream and subsequent evidence; the 2026-12-09 approved plan remains preserved at commit `30313c269394fd2e48db7e67b0112e20fd1bdef3`. The isolated unified candidate has not been created. This checkpoint does not grant migration numbering, managed cutover, signing, merge or publication approval.

### Exact-head GitHub evidence, rechecked 2026-12-10

| PR | Head | Successful / total | Other checks | Sonar quality gate / new issues |
|---|---|---:|---|---|
| [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) | `6d0ac08a333c5794ccc251da12edec190a434cc9` | 7/9 | 1 neutral Socket Security, 1 skipped Supabase Preview | PASS / 6 |
| [#1243](https://github.com/ValentinGanchevA1/general/pull/1243) | `4981fb18d435c7032d15e01efcfe0814ce5078f2` | 32/36 | 4 skipped, incl. two-AVD location and P1 critical path | PASS / 9 |
| [#1224](https://github.com/ValentinGanchevA1/general/pull/1224) | `a8af100117cc4360ce46d6fcc3bab5fe95141c76` | 13/14 | 1 skipped | PASS / 0 |
| [#1261](https://github.com/ValentinGanchevA1/general/pull/1261) | `efedbb227c8666f8f63c23661850b4aab4a89c69` | 17/19 | 2 skipped | PASS / 0 |
| [#1258](https://github.com/ValentinGanchevA1/general/pull/1258) | `2e77cc27b53fd261030043e0fd8695701101cc72` | 20/22 | 2 skipped | PASS / 0 |
| [#1260](https://github.com/ValentinGanchevA1/general/pull/1260) | `fb150a438ae1918950e3c5bd16dee2621c754883` | 16/20 | 4 skipped, including disabled OIDC scanner | PASS / 0 |
| [#1263](https://github.com/ValentinGanchevA1/general/pull/1263) | `30313c269394fd2e48db7e67b0112e20fd1bdef3` | 15/17 | 2 skipped | PASS / 0 |

All seven remain open drafts; no failed or pending checks were returned for these exact heads. These checks do not cover the local patch stack or this new documentation revision. Actual LCOV import remains unverified: [#1260 preflight run](https://github.com/ValentinGanchevA1/general/actions/runs/47721515407), [disabled scanner job](https://github.com/ValentinGanchevA1/general/actions/runs/47721515407/job/146311011707). No fresh whole-portfolio count or Console audit was performed. Actual #1228 base observed today is `d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b`, not the historical `e8f9d62b6071492750bb133099382e231500c099` recorded above; do not retarget/rebase original PRs. #1243 and #1263 base remains master `866b15ea736e6472f620be82ec02c174ad745e8a`.

### Local remediation evidence (not committed runtime source)

| Package | Scope | Previously recorded offline checks | Disposition |
|---|---|---:|---|
| C3-A1 | Redis managed TLS, caller option allowlist | 24/24 | PATCH READY |
| C3-A2 | Worker bootstrap / cleanup early-return guard | 20/20 | PATCH READY |
| C3-A3.1 | Session-bound analytics/moderation query and transaction attestation | 19/19 | PATCH READY |
| C3-A3.2 | Effective relation/column/sequence ACL exact matcher | 28/28 | PATCH READY |
| C3-A3.3 / A5 | Routine/default ACL, disposable drift suite and stack preflight | 53/53 + 7/7 | TESTS READY; limited scope |
| C3-A4 | Five-identity credential binding and observed drift latch | 43/43 | PATCH READY |
| C3-B | Conditional migration inventory preflight | 8/8 | SOURCE PASS; HOLD |

The local evidence text files were inspected today and all eight patch digests recomputed. The migration preflight self-test was rerun today (8/8). Other counts are carried forward from those local reports, not fresh reruns or full Jest acceptance. Counts overlap and are not an aggregate integration-test metric. Node 22.16.0 / TypeScript 5.8.3, source subsets, mocked/stubbed dependencies or synthetic Git fixtures were used. Actual PG17/PostGIS/Redis runtime, TLS handshake, complete strict repository typecheck, Jest, full patch-stack application to the real reconciled checkout and new exact-head CI/Sonar remain NOT RUN. The 22 new actual analytics/moderation integration cases (including 18 drift cases) are authored, not executed. Gate 2.3D uses plaintext loopback and legacy direct-DML deletion; C2.5-D uses separate TLS and atomic capability fixtures. They must be reconciled and independently accepted. Routine/default ACL coverage is limited to non-extension routines in public/extensions and migrator defaults; additional schemas/extension ACLs, performance and concurrent administrator drift are not proven. C3-A4 binding covers pinned managed staging, not production. REM-01–05, ACL-R01–16 and OFF-01–17 remain unaccepted as a unified gate, including location privacy, durable stories recovery and analytics worker lifecycle.

### Local patch artifact manifest (SHA-256, checked 2026-12-10)

These are local deliverables, not GitHub artifacts or applied commits. Retain the original files and verify their hashes before applying; do not infer acceptance from the digests.

| File | SHA-256 |
|---|---|
| NEXUS-II8-C3A-redis-tls.patch | `8e0a3f71354c6d432cc3bfbf9179fa9e75abb8bb0f873a561a3764322cd560f7` |
| NEXUS-II8-C3A2-worker-startup.patch | `4a58d07d01aff0ebcd87e48855c6cb0087dd79929d2b3e712bab3b8a18af975c` |
| NEXUS-II8-C3A3-privileged-session-core.patch | `58579a204b135eb346d7cae7d8bb6f2f28d06082f38b4cdb2698b4714125390a` |
| NEXUS-II8-C3A3-privileged-session-integration-types.patch | `4f2e2f5617b2b8f0da7347460c01f8992af197352dc77ae15828e91858354c63` |
| NEXUS-II8-C3A32-effective-acl.patch | `9abac64aacb0b2c125c8dcb3933ec29ba69320c3360dc38b8dac46917f54c44b` |
| NEXUS-II8-C3A4-credential-binding-core.patch | `221a1d7f100124d34efce2d7ebd25607df4b211bc275beaac250e0b385d86fae` |
| NEXUS-II8-C3A4-credential-binding-integration.patch | `a7d47d085bf8f3506dcc38c7c870deb9eeeb30d535b137bae1dc54afae975461` |
| NEXUS-II8-C3A5-acl-drift.patch | `10b8243ea8529982e427aa36c2318a7aa1c614907515fd2f76bffd3cacd5c5ed` |

Local preflight tools: NEXUS-II8-C3A5-patch-stack-preflight.cjs (requires repository, exact candidate SHA and patch directory; synthetic preflight evidence only) and NEXUS-II8-C3B-migration-preflight.cjs (supports --self-test and read-only Git inventory). No patch binaries or evidence logs uploaded by this checkpoint.

### MIG-DEC-01 / C3-B source review

Fresh full Git-tree comparison: master 72, #1228 74, #1243 74 migrations; 73 identical common paths, no same-filename blob conflicts, all master migration blobs retained in the 75-path union. Only duplicate prefix is 0080. Both 0081 prefixes are unoccupied in the checked source trees. Both QA manifests have identical non-migration sections and 73 identical migration entries; this is not semantic ACL acceptance.

| Conditional final filename | Original Git blob | Decision |
|---|---|---|
| 0077_account_cleanup_outbox.sql | `a9163f2746ada5664663c5a6939e4d1efd53031f` | Preserve |
| 0079_user_ugc_terms_acceptances.sql | `1145b9490b1bfa7b6f80d64996ca977c57f16601` | Preserve |
| 0080_function_search_path_hardening.sql | `6178ccf19d13de02a550f73569f47afbd1b43115` | Preserve |
| 0081_account_deletion_capability.sql | `3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0` | PROPOSED filename only; not authorized |

0081 depends on the existing schema and 0077 outbox/routines; 0080 pins five other application routines. Filename order is not proof of runtime capability activation. The deletion function must remain locked until separately reviewed owner/worker provisioning. Update the manifest, QA runtime assertions, staging-role rehearsal and workflow byte assertions only after naming decision; retain original evidence. No automatic ledger alias, rewrite or replay. The history guard must reject unknown/untracked history.

Historical II.5/II.6 snapshots from 2026-12-07: staging 71, production 85 tracker rows (14 production ledger-only); both lacked the outbox, 0079 and both 0080 registered/current effects. Preserve legacy production 0077_adult_only_rc1_visibility.sql and all ledger timestamps. Actual Render-to-DB binding, historical execution/reversion and uninspected environments are UNKNOWN. No fresh database query, credential read or infrastructure verification was performed for this update.

### Next execution order

1. C3-B2 / REL-04: verify actual runtime target identity via approved read-only, secret-free operator evidence, resolve historical execution scope and backup/isolated restore evidence. Keep existing migration bytes, names and ledgers unchanged.
2. Obtain separate explicit MIG-DEC-01 numbering approval only after remaining provenance checks; do not silently select 0081 or activate deletion.
3. Build one isolated master-based validation candidate, reconcile native conflict evidence and patch stack with no feature expansion; test all applicable REM/ACL/OFF gates on disposable canonical Node 24.11.1 / pnpm 11.1.3 / PG17 / PostGIS / Redis. Preserve legacy guard and legal/age/privacy restrictions. No original PR retarget/rebase.
4. Record exact candidate head, CI, actual LCOV import, Sonar findings and migration manifest; synchronize #1224 and #1258 acceptance references only after verified evidence. REL-07 disposable signing only; actual signing and Play publication separately approved. REL-08 Console evidence and REL-09 exact artifact/device acceptance remain open.

WIP remains #1228/#1261/#1258; this documentation-only checkpoint is outside implementation WIP. MANY WORLDS deferred, Dating OFF, #1199 DO NOT MERGE. No runtime, workflow, migration, ledger, managed infrastructure, release or signing changes in this report update. New documentation head requires independent CI verification.

---

## 2026-12-10 afternoon checkpoint — GitHub delta (15:45 EET)

**STG-05 BLOCKED / MIG-DEC-01 HOLD / production NO-GO.** Previous documentation checkpoint `b390061bfe5a21a38de350668d41efb531a1554b` completed with 15 successful / 2 skipped checks, Sonar QG PASS, 0 new issues and 0 hotspots; [exact-head checks](https://github.com/ValentinGanchevA1/general/commit/b390061bfe5a21a38de350668d41efb531a1554b/checks). Skips: public-docs and Supabase Preview. No failed/pending checks on that head. This evidence does not carry forward to the new report commit.

### Master and portfolio delta

Direct master ref: `224c237ecf2c706d98b33f5ce0b0fb32f7ee00cd`, 2 ahead / 0 behind the earlier `866b15ea736e6472f620be82ec02c174ad745e8a`. [Comparison](https://github.com/ValentinGanchevA1/general/compare/866b15ea736e6472f620be82ec02c174ad745e8a...224c237ecf2c706d98b33f5ce0b0fb32f7ee00cd): seven docs-only paths (README, GOOGLE_PLAY_RELEASE_2026-11-05, PLAY_CLOSED_TESTING, RELEASE_READINESS_V1, STATUS_CURRENT, play-console-launch-checklist, NEXUS_PLAY_RELEASE_GATE_2026-12-03). No runtime or migration changes in this comparison. Older PR metadata still reports earlier base SHAs; direct ref is authoritative for the next candidate, and ancestry must be refreshed before implementation. Do not retarget/rebase source PRs. Open PR list: 29, of which 27 drafts and two non-drafts; +2 since previous portfolio snapshot (#1267/#1268). No unified candidate identified in open PR list. No full fresh check audit of all 29.

| PR | Exact head | Successful / total | Sonar QG / new issues | Disposition |
|---|---|---:|---|---|
| #1228 | `6d0ac08a333c5794ccc251da12edec190a434cc9` | 7/9 | PASS / 6 | Unmergeable; one neutral, one skipped |
| #1243 | `4981fb18d435c7032d15e01efcfe0814ce5078f2` | 32/36 | PASS / 9 | HOLD; four skipped |
| #1224 | `a8af100117cc4360ce46d6fcc3bab5fe95141c76` | 13/14 | PASS / 0 | Approval NO-GO |
| #1261 | `efedbb227c8666f8f63c23661850b4aab4a89c69` | 17/19 | PASS / 0 | Synthetic subset; R02/R03 open |
| #1258 | `2e77cc27b53fd261030043e0fd8695701101cc72` | 20/22 | PASS / 0 | Disposable signing only |
| #1260 | `fb150a438ae1918950e3c5bd16dee2621c754883` | 16/20 | PASS / 0 | OIDC scanner skipped; actual LCOV import unverified |
| [#1267](https://github.com/ValentinGanchevA1/general/pull/1267) | `8234dce5293be6c3dca96952f9c1267a505802c8` | 18/20 | PASS / 7 | CI PASS; device/runtime HOLD |
| [#1268](https://github.com/ValentinGanchevA1/general/pull/1268) | `1417d84c237bc6b15264d32335d38df5bc807a01` | 17/19 | PASS / 0 | CI/Android build PASS; device/listing HOLD |

All eight open drafts; no failed or pending checks returned. All eight Sonar summaries report zero hotspots and 0.0% new-code coverage; not proof of actual LCOV ingestion. #1228/#1243/#1267 individual findings require review. Existing six security/recovery/signing heads unchanged; no new managed evidence.

### Core Android work

- #1267: registration/recovery password parity (8 Unicode code points minimum, 72 UTF-8 bytes maximum), bcrypt truncation rejection, confirmation/local legal acknowledgement, optional onboarding interests capped at six. Local acknowledgement is not persisted version/hash consent. Eleven changed files, no migration/dependency/workflow changes in listed paths. [CI run](https://github.com/ValentinGanchevA1/general/actions/runs/48546658350) Backend and Mobile jobs independently observed successful. PR acceptance report records 1,065 backend and 797 mobile passing tests (1,862 total; 31 backend tests skipped); full logs not independently re-read this turn. [QA artifact](https://github.com/ValentinGanchevA1/general/actions/runs/48546658277/artifacts/16407842434) com.g88.qa, reported SHA-256 e89341ada24a30b4a0724bff55b653b80e8c07179a69e8def84e7810846cfd69; not downloaded/rehashed here. API_HOST=android-ci.invalid per PR; offline only, not a Play or connected QA build. Device OAuth/age/terms/interest persistence/recovery/TalkBack acceptance remains open. Review seven new Sonar issues.
- #1268: Android normal/round/adaptive and API33 monochrome icon resources, source 512x512 artwork. 25 listed changed paths, including manifest/resources/branding script/doc. [Android build](https://github.com/ValentinGanchevA1/general/actions/runs/48549863749/job/149163670986) credential-free QA APK job SUCCESS; eight workflows completed successfully. Physical launcher masks/themed icon/splash/notifications and Google Play listing acceptance remain open. No iOS change. PR body still lists CI as pending; exact-head checks supersede that item only.
- Proposed disposition: treat both as release-first supporting QA, not additional active implementation slots or automatic merge approval. Owner prioritization required if either becomes active WIP; maintain current WIP #1228/#1261/#1258 and feature freeze.

### Next gate

C3-B2 / REL-04 remains first: obtain approved secret-free runtime target binding, migration execution provenance and isolated restore evidence, then separately authorize MIG-DEC-01 and reconcile one candidate against actual current master. Local patches are still uncommitted and unified runtime acceptance NOT RUN. #1260 scanner import still unverified. Device smoke and Play Console evidence may proceed independently under existing restrictions; historical Alpha 1.0.1 (13) is not new artifact acceptance. No fresh managed SQL, runtime tests, Play Console audit, signing, deployment or merge performed in this refresh. Documentation-only update; separate CI on new head.


### Independent portfolio recheck and execution handoff — 2026-12-10

This additive checkpoint preserves the concurrent afternoon update above. All 29 open PR check-run sets were independently inspected; 27 drafts, two non-drafts. Active implementation WIP remains #1228, #1261, #1258. #1110, #1109, #1074, #1059 retain failed checks and #1073 a cancelled iOS check; these are frozen/close-candidate scopes, not current Android release acceptance. Master 224c237ecf2c706d98b33f5ce0b0fb32f7ee00cd reports 14 success/1 skipped including scheduled checks. #1228's reported base d21e5266 is distinct from verified current target branch tip e8f9d62b6071492750bb133099382e231500c099. Neither runtime nor migration source changed in the docs-only master delta.

Fresh verification closes the earlier log-inspection limitation for #1267: Mobile job 149152496298 reports 151 suites and 797 tests passed; Backend job 149152495751 reports 136 suites and 1065 tests passed, 5 suites and 31 tests skipped. Sonar 7 new issues, 0 hotspots; individual disposition remains open. QA ZIP 16407842434 archive SHA-256 52eefbb770e15e32c7c96c4dba224936dc1e0609931e2b761bf186d14eb10f7d, distinct from PR-reported APK digest; expires 2026-12-15 12:55:04Z. [Artifact](https://github.com/ValentinGanchevA1/general/actions/runs/48546658277/artifacts/16407842434).

#1268 Android job 149163670986 reports BUILD SUCCESSFUL and sourceSha 1417d84c237bc6b15264d32335d38df5bc807a01; PR file list returned 26 paths (the manifest diff changes only roundIcon reference). [QA ZIP 16409100993](https://github.com/ValentinGanchevA1/general/actions/runs/48549863749/artifacts/16409100993), archive SHA-256 86d529c92fb4e057a21be3dc9c0827ec0509463fbf5c09425cc7f5eadbaa2c84, expires 2026-12-15 13:08:58Z. Neither ZIP was downloaded or rehashed in this review. Both builds are separate QA artifacts, not combined candidate/production AAB evidence.

Direct Render deployment recheck: staging dep-dcb4j6ivcj2c73c1q3kg and production dep-dcb4jke8bjmc73c6862g remain LIVE at 866b15ea from 2026-12-07; actual runtime identity, health, migrations and ACL remain separate gates. Eight local C3 patches and 22 authored integration cases are documented but original local bytes were not accessed in this review; no unified committed candidate. Do not repeat patch design when evidence can be recovered; verify existing bytes against recorded SHA-256 before applying. No migration numbering approval implied.

PR metadata updated: #1267/#1268 (exact-head acceptance and remaining device gates), #1228/#1243 (local patch stack and current refs), #1224 (STG-05 NO-GO), #1261 (deployment evidence and R02/R03), #1258 (new master and signing prerequisites). Both new mobile PRs labeled portfolio:hold and focus:google-play, with focus:security additionally on #1267. No draft/state/base changes, no merge. Unchanged evidence PRs were not rewritten.

#### Concrete launch sequence

| ID | Owner/workstream | Next action and exit evidence |
|---|---|---|
| NEXT-01 | #1228 / owner | Obtain eight existing C3 patches and preflight scripts; verify all recorded hashes and current refs; separately scoped isolated validation candidate, not original-branch edits. |
| NEXT-02 | #1228/#1243 | Reconcile source and patch stack; implement non-migration portions first. Run real disposable PG17/PostGIS/Redis tests, including 22 authored cases, complete strict TS/Jest and applicable REM/ACL/OFF gates. Preserve function-only deletion, consent, age and privacy protections; individual Sonar findings and actual LCOV import required. |
| NEXT-03 | #1261 / owner | C3-B2/PROD-R02/R03 actual DB identity, historical migration execution scope, backup and isolated restore proof. Separately approve MIG-DEC-01 only if justified; preserve historical SQL and ledger. No remote SQL or provider changes under current checkpoint. |
| NEXT-04 | Owner mobile QA | Save both QA ZIPs before expiry, verify ZIP/APK digests, record exact device/OS and offline QA. #1267 confirmation/mismatch/Unicode/interest selection/TalkBack; #1268 normal/round/adaptive/themed icons, splash and notification. Connected staging auth/age/terms/OAuth/recovery/persistence needs compatible approved artifact and separate authorization. |
| NEXT-05 | #1224 | After offline and recovery gates, separately authorize managed staging remediation and verify actual worker/API identities, TLS/Redis, migrations, ACL, scheduler and safety/provider/device tests. Explicit STG-05 GO, then separately approved production backend parity/recovery. |
| NEXT-06 | #1258 | Final master/candidate reconciliation, protected environments and independently approved certificate; freeze exact release SHA and valid Play code above all tracks; separately authorize signed AAB build-only (publish=false). Verify artifact, cert, package, merged permissions and digest. |
| NEXT-07 | Owner Console | Record current Alpha release, highest versionCode, production-access state, tester count/continuous days, rating vs 18+ audience, Data Safety, child safety contact/URL, privacy/Terms, account deletion, app access, country and listing. Keep UNKNOWN until direct Console evidence. |
| NEXT-08 | Owner + mobile QA | Actual Play install/update of exact signed com.g88 AAB, two-device core/safety flows, no unresolved P0/P1, tester feedback/Vitals. Meet applicable closed testing and production-access requirements verified in Console. |
| NEXT-09 | Owner | Final approval, Google review and public publication of exact tested artifact; confirmed launch region and monitoring/recovery ownership. No promotion or publication without separate approval. |

Parallelizable now: NEXT-01, offline non-migration work, NEXT-03 evidence, NEXT-04 device smoke and NEXT-07 Console verification. No feature expansion, no release date promise. STG-05 BLOCKED; production NO-GO. This documentation change requires its own CI.


---

## 2026-12-10 — Merge Batch A and closed-testing evidence reconciliation

**Disposition: 2/3 documentation PRs merged; STG-05 BLOCKED; production NO-GO; MANY WORLDS DEFERRED.** Historical dated snapshots above are retained, not rewritten. Owner authorized this documentation-only reconciliation following #1259 and #1265 acceptance.

| PR | Accepted exact head | Merge commit / disposition |
|---|---|---|
| [#1259](https://github.com/ValentinGanchevA1/general/pull/1259) | `1c86817dc267de88cccbaac90d942cb4e58ef243` | `daac7d47430c87e3db584b68878a7744cae90f89`; 15/17 success, 2 skipped; SonarCloud, CodeQL, DeepScan PASS |
| [#1265](https://github.com/ValentinGanchevA1/general/pull/1265) | `3e46d57b64b9fa429ddd4bdd6ee113e6baddd051` | `614406f34a48fd1720a98eae8d60e6cf2d39f725`; 15/17 success, 2 skipped; SonarCloud, CodeQL, DeepScan PASS; Draft removed |
| [#1263](https://github.com/ValentinGanchevA1/general/pull/1263) | Prior head `9d02ecf8fed7b50d546afab36cc177109da5441d` | Synchronization and additive documentation update; new exact-head checks required |

Both accepted PR heads skipped public-docs and Supabase Preview; no failed or pending checks at merge. The active NEXUS-MASTER-INTEGRITY ruleset requires merge commits, strict up-to-date required checks and resolved review threads. No bypass or force push. Master push CI after #1259 completed 6/6 successfully ([CI](https://github.com/ValentinGanchevA1/general/actions/runs/48642758588)). Direct master ref after #1265 is `614406f34a48fd1720a98eae8d60e6cf2d39f725`; [new master CI](https://github.com/ValentinGanchevA1/general/actions/runs/48643408240) was still running at this checkpoint. The two merged documents retain the original observed evidence and conditional scope; no new runtime tests were executed in this batch.

### REL-08/09 — current evidence boundary

- [Release gate](NEXUS_PLAY_RELEASE_GATE_2026-12-03.md): the December 10 owner-provided Play Console screenshot reports published closed testing release and at least 12 opted-in testers complete; 14 continuous days incomplete and Apply for production disabled. Exact count, start date, track/version and tester engagement were not shown. This is screenshot-reported evidence, not a fresh independent Console audit. Do not infer completion of REL-09, production eligibility or approval. Alpha 1.0.1 (13) remains the last documented artifact baseline.
- [Physical Android QA](NEXUS-ALPHA-PHYSICAL-ANDROID-QA-2026-12-08.md) remains conditional observational smoke evidence. QA-001 cold/warm login, QA-005 exact distributed AAB permissions and QA-006 rating vs 18+ enforcement require priority. Exact build/device/track parity, clean Play install, video StoryViewer playback, delivery/update, two-client safety and runtime acceptance remain open. A documentation merge does not close these gates.

### Portfolio / next execution

Direct inventory after #1265 merge: 27 open PRs, 26 drafts, one non-draft. #1267 and #1268 exact heads remain `8234dce5293be6c3dca96952f9c1267a505802c8` and `1417d84c237bc6b15264d32335d38df5bc807a01` respectively in the compared snapshots; they are now 14 commits behind the new master. Prior CI evidence and separate QA artifacts above remain historical to those heads; synchronize and retest before proposing acceptance. #1267 remains HOLD for seven previously reported Sonar findings and connected auth/age/terms/OAuth/persistence/recovery/TalkBack acceptance; #1268 remains HOLD for physical icon/splash/notification and listing QA. #1264 remains HOLD pending supply-chain review. No promotion into active implementation WIP.

Next: finish post-merge master CI and new #1263 exact-head review; maintain WIP #1228/#1261/#1258 and the concrete launch sequence above. No managed SQL, runtime changes, migration renames/edits, infrastructure, deployment, signing, publishing or gate bypass authorized. #1199 DO NOT MERGE. This checkpoint does not certify local patch integration, managed provenance, STG-05, production or device acceptance.

## 2026-12-18 — GitHub release evidence reconciliation

**STG-05 BLOCKED / production NO-GO / MANY WORLDS deferred / Dating OFF for first release.** Audited default branch [`fb8bb2ad`](https://github.com/ValentinGanchevA1/general/commit/fb8bb2ad65154ad7e159ebc602f503c709138c34). This is a GitHub-only checkpoint, not a live Play Console, managed-runtime, device or database audit.

| Scope | Current evidence | Remaining acceptance |
|---|---|---|
| [#1270](https://github.com/ValentinGanchevA1/general/pull/1270) unified security candidate | Draft/HOLD; HEAD `79f51f37f4d79e9426c11a5e704ce19f1453e299`: 4 successful / 1 skipped GitHub check runs returned. [Dec 18 checkpoint](https://github.com/ValentinGanchevA1/general/pull/1270#issuecomment-7829338447) reports exact-source scanner PASS, 80.8% new-code coverage, 1.1% duplication, 9 new issues, 0 hotspots; LCOV jobs 2/2 PASS, 1374 backend tests passed / 217 skipped and 819 mobile passed. | Review nine findings; fresh native PG/Redis acceptance for current head, B.4-C.2 transport HOLD, ACL/migration 0080 collision, managed isolation, recovery, connected device QA. |
| [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) / [#1224](https://github.com/ValentinGanchevA1/general/pull/1224) | Both open drafts. C2 HEAD `c90498896c53dacc9a3a9a7c43d7969a88fab7c3`: 6 success, 1 skipped, [1 running](https://github.com/ValentinGanchevA1/general/actions/runs/50224797513/job/154900622422) at inspection; GitHub reports not mergeable against actual target. Approval package HEAD `a8af100117cc4360ce46d6fcc3bab5fe95141c76` remains NO-GO. | Exact-head completion, independently accepted reconciliation and managed staging evidence. |
| [#1260](https://github.com/ValentinGanchevA1/general/pull/1260) Sonar preflight | Draft; HEAD `0b9831cbea7e63802cf1cdf1407812f2b547bf2b`: 18 success, 4 skipped, [OIDC scanner disabled](https://github.com/ValentinGanchevA1/general/actions/runs/49737974450/job/153220923466). | Preflight is not scanner import for this PR; separate #1270 scanner evidence does not authorize global analysis cutover. |
| [#1264](https://github.com/ValentinGanchevA1/general/pull/1264) dependency actions | HEAD `09b4881d5afa933bc6a97456c563b10e717ede50`: 30 success / 2 skipped. | Supply-chain review; not automatic acceptance. |
| [#1271](https://github.com/ValentinGanchevA1/general/pull/1271) Gradle upgrade | HEAD `279fc1f1d35d2a541b64056218badec94fcd1906`: 15 success / 1 skipped / 1 failed; [credential-free APK build step failed](https://github.com/ValentinGanchevA1/general/actions/runs/49485033850/job/152337532275). | Hold upgrade pending root cause and clean Android build. |
| [#1272](https://github.com/ValentinGanchevA1/general/pull/1272) transport error copy | Draft; HEAD `53d7ccd854bfacf840e23b934b068ef605a40b74`: 16 success / 2 skipped. | Physical retest; no endpoint or connectivity acceptance. |
| Master monitoring | Check-runs API returned 46 success, 1 skipped, 1 cancelled, 1 failure (49 total, includes scheduled checks). [P1 critical path job](https://github.com/ValentinGanchevA1/general/actions/runs/49096620016/job/151025010339) failed at Run synthetic monitor; Dependabot cancelled. | Investigate monitor failure separately; do not infer a live outage or declare master all-green from this aggregate. |

Earlier [#1270 disposable acceptance](https://github.com/ValentinGanchevA1/general/pull/1270#issuecomment-7751218475) and [21/21 workflows](https://github.com/ValentinGanchevA1/general/pull/1270#issuecomment-7751641390) apply to `aaf09f5ec1f3d5e4d58070350b0a35a97ec4b938`, not the current head. The December 18 PR checkpoint reports the three-spec-file delta and successful offline AAB-derived emulator retest, but its x86_64 debug-signed `com.g88.qa` binary uses `android-ci.invalid` and is not connected ARM64 or Play acceptance. The [December 16 operator video](https://github.com/ValentinGanchevA1/general/pull/1270#issuecomment-7751847334) supports install, launch and login-screen observation only; authenticated flow was not run and installed digest was not independently measured.

The December 18 PR checkpoint reports staging deployed from `866b15ea` (December 7), not the candidate. This audit has not independently queried Render. Keep managed operations blocked until approved identity/isolation, effective ACL, migration numbering/integrity and recovery requirements are met. Next: finish exact-head native acceptance and managed-attestation review; only after separate authorization prepare a staging-only ARM64 build with synthetic accounts and test connected auth, map, messaging and safety flows.

Play baseline remains last documented Alpha 1.0.1 (13); the December 10 owner screenshot is historical, not proof of present 14-day eligibility. [#1273](https://github.com/ValentinGanchevA1/general/pull/1273) separately covers distribution identity and historical sideload APKs (open, 16 success / 2 skipped on `65272d0fb9e9d4b584fb14a9a76f827a53829eff`); no asset change or merge is implied. [#1259](https://github.com/ValentinGanchevA1/general/pull/1259), [#1265](https://github.com/ValentinGanchevA1/general/pull/1265) and [#1263](https://github.com/ValentinGanchevA1/general/pull/1263) are merged documentation, not release sign-off. Historical dated snapshots remain unchanged.

No runtime, workflow, migration, release artifact or infrastructure modification is authorized by this checkpoint.
