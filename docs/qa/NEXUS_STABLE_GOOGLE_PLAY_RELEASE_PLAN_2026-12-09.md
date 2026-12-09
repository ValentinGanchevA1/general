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
