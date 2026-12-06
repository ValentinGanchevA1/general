# NEXUS — Google Play release gate (2026-12-03)

> **Decision: PRODUCTION NO-GO. Closed testing: CONDITIONAL, not signed off.** This is a read-only evidence reconciliation and planning snapshot; it does not authorize merge, release, migration, production deployment, Play Console edits or new provider configuration.
>
> Updated source baseline: [`master` `d862e578`](https://github.com/ValentinGanchevA1/general/commit/d862e578b1b3907dc33ff35d1898aad61a41785e), 2026-12-03. Repository evidence is not proof of running production code or Play Console state. Historical November screenshots are **not a live December Console audit**.

## Current release identity

- Public identity: **NEXUS**; keep Android `applicationId=com.g88` for compatibility.
- First-release scope: **Social 18+ across the app; Dating OFF** (owner decision: [#1068](https://github.com/ValentinGanchevA1/general/issues/1068)).
- Android release workflow: [`android-release.yml`](../../.github/workflows/android-release.yml) uses manual inputs `track`, optional `version_code`, and `publish`. **Build-only = `publish=false`**. Do not select an arbitrary `versionCode`: establish the highest already accepted by Play first.
- Main Play checklist: [`docs/play-console-launch-checklist.md`](../play-console-launch-checklist.md). Store text/Data Safety worksheet: [`docs/play-store-listing.md`](../play-store-listing.md).

## Evidence board — updated 2026-12-04

| Gate | State | Evidence, missing proof, next acceptance |
| --- | --- | --- |
| Repository baseline | **UPDATED** | Terms publication #1227, Terms acceptance #1188 and verification hardening #1212 and Redis startup/readiness hardening #1222 merged. Exact-head PR checks passed; integrated master CI and runtime are separate evidence. |
| Play developer/app identity | **ALPHA VERIFIED** | Play Console identifies NEXUS as `com.g88`. On 2026-12-04, [Closed testing – Alpha, release 2](https://play.google.com/console/u/0/developers/7979767954237794759/app/4973636174477114914/tracks/4700188876323504579/releases/2/details) showed `13 (1.0.1)`. The [all-bundles list](https://play.google.com/console/u/0/developers/7979767954237794759/app/4973636174477114914/bundle-explorer-selector) showed version codes 13, 12, 7, 6 and 5. The highest uploaded code was 13. Tester eligibility and Production access were outside this check. |
| Signed Android candidate | **EXISTING ALPHA AAB VERIFIED** | The original Play AAB matches [Android Release build #13](https://github.com/ValentinGanchevA1/general/actions/runs/45887520833) by SHA-256. See the release identity and device results below. A future release candidate still needs its own build and validation. |
| 18+ enforcement | **NOT SIGNED OFF** | [#1068](https://github.com/ValentinGanchevA1/general/issues/1068), [#1071](https://github.com/ValentinGanchevA1/general/issues/1071): prove email/Google OAuth, legacy accounts, refresh, REST, Socket.IO, boundary age, deep links, and safety exceptions on the chosen staging/runtime. Do not equate the target-audience selection with backend enforcement. |
| Dating OFF | **CODE MERGED; RUNTIME OPEN** | [PR #1173](https://github.com/ValentinGanchevA1/general/pull/1173) merged as `799066182f283b75dc52231612f3666bdf795d55`; verify deployed backend flags and signed mobile candidate. Keep backend, UI, discovery and realtime Dating off for RC1. |
| Terms + UGC acceptance | **CODE / PUBLICATION VERIFIED; RUNTIME OPEN** | [#592](https://github.com/ValentinGanchevA1/general/issues/592) remains open. Owner approved exact Terms v1.0, effective 2026-11-26, SHA-256 `4089d250557fff92282220bdf623558e4b023ac50fa455e7267b5cd04eb68bfc`. #1227 merged; actual hosted HTML verified by [run 47150460263](https://github.com/ValentinGanchevA1/general/actions/runs/47150460263). #1188 merged as `0d5d6f54`; REST and Socket.IO guards passed CI. Migration 0079 rehearsal passed on disposable PostGIS; live staging migration, matching runtime config, safe exits and signed-device acceptance QA remain open. |
| Child Safety / reports | **OPEN** | [#1071](https://github.com/ValentinGanchevA1/general/issues/1071), [child-safety gate](NEXUS_CHILD_SAFETY_RELEASE_GATE_2026-11-08.md): verify public standards, monitored contact, actual report/block → moderator action/audit, legally required escalation and production parity. Social-category standards apply even for adult-targeted apps. |
| Staging, migrations, runtime privileges | **BLOCKED** | [PR #1224](https://github.com/ValentinGanchevA1/general/pull/1224) remains a **NO-GO** approval package; [PR #1228](https://github.com/ValentinGanchevA1/general/pull/1228) C2 remains open; [PR #1230](https://github.com/ValentinGanchevA1/general/pull/1230) consolidation and validation-only [PR #1231](https://github.com/ValentinGanchevA1/general/pull/1231) are closed without merge (verified 2026-12-05). Their historical CI evidence is not current candidate acceptance. **STG-05 blocked** pending accepted evidence. No remote SQL or production migrations authorized. |
| Redis startup / readiness | **CODE MERGED; RUNTIME OPEN** | [#1222](https://github.com/ValentinGanchevA1/general/pull/1222) merged as `d862e578`; 15 exact-head checks succeeded, one skipped. Production Redis identity, connectivity, provider and restart behavior still need operational evidence. No deploy or remote database changes authorized. |
| Backend / privacy parity | **NOT VERIFIED** | [#1077](https://github.com/ValentinGanchevA1/general/issues/1077): require deployed Render backend SHA, migration history, healthy HTTPS/API/Socket, 18+ and Terms feature-flag truth, hosted policy text and Play reviewer login evidence; source CI does not certify production. |
| Verification provider safety | **HARDENING MERGED; RUNTIME OPEN** | #1212 merged as `ebf73748`; fail-closed public OTP and redacted provider logs pass exact-head CI. [#1141](https://github.com/ValentinGanchevA1/general/issues/1141): real provider delivery, atomic replay review, device QA and runtime isolation remain outstanding. |
| Device/media QA | **ALPHA SMOKE PASS; FULL QA OPEN** | Huawei Nova 11 loaded the map, both Photos tiles and both live Storyline thumbnails. [#1177](https://github.com/ValentinGanchevA1/general/issues/1177) tracks the remaining media acceptance criteria, including video playback; photo rendering in standalone StoryViewer was observed on December 6. The historical device audit [#580](https://github.com/ValentinGanchevA1/general/issues/580) used a different artifact and was closed as not_planned on 2026-11-25, not passed. Fresh current-candidate evidence remains required. |
| Corepack / Linux build reproducibility | **FIX MERGED; CLEAN NODE 22 RETEST PASS** | Owner-approved [PR #1234](https://github.com/ValentinGanchevA1/general/pull/1234) merged as [`5c7a2959`](https://github.com/ValentinGanchevA1/general/commit/5c7a295947276d7057df4d4375547e8f60ca69c2). Exact-head `49f22ec7`: npm metadata and tarball SHA-512 match; clean Corepack 0.34.2 / Node 24.11.1 / pnpm 11.1.3 and frozen install PASS ([run 47163822424](https://github.com/ValentinGanchevA1/general/actions/runs/47163822424/job/144458294894)); 6/6 PR workflows PASS, 15/16 check runs PASS, Supabase Preview skipped; SonarCloud Quality Gate PASS (0 new issues, 0 hotspots), DeepScan PASS. Merged master pin is 128 hex characters; only package.json changed; lockfile Git blob `33d251bebf7e2fa641d9009172169bf2e7bcd822` unchanged. Render auto-deploy OFF for g88-api, g88-legal and nexus-staging-api; latest deployment IDs unchanged after code merge. The 2026-12-04 local retest is recorded below. [Merged-commit CI](https://github.com/ValentinGanchevA1/general/actions/runs/47165156897) passed. No integrity bypass, lockfile regeneration, deploy or database operation authorized. |
| Play forms / account deletion | **DECEMBER UNKNOWN** | Verify Content rating, 18+ Target audience, precise-location justification, Data Safety including live GPS and identity materials, financial/health/government declarations, in-app + external deletion URLs, reviewer access, actual Store listing and all active SDKs against the exact release build. |
| Closed test / Production access | **UNKNOWN / NOT SIGNED OFF** | For qualifying personal accounts Google requires **12 opted-in testers continuously for 14 days** before requesting Production access: https://support.google.com/googleplay/android-developer/answer/14151465. Evidence must come from the actual Play Console track, not GitHub or dated screenshots. |

## Ordered next actions

1. **Keep release changes isolated:** #1227, #1188, #1212 and #1222 are merged as code only; verify runtime parity of merged #1173 and reconciled #1211 (`8e2dcdc6`) / dependent #1213 (`5509458e`). New security integration CI remains required. Do not treat closed, unmerged validation snapshot #1231 as deployment authorization or enable release flags against production based on a draft.
2. **Finish isolated evidence:** resolve STG-04J-C2 follow-ups, privilege/revocation and deletion tests; Corepack fix #1234 merged with owner approval; master pin and unchanged lockfile verified, Render auto-deploy isolation confirmed; the clean install retest and master push CI passed. Resume the isolated runtime rehearsal only after its separate gates; keep STG-05 **NO-GO** until all acceptance evidence is signed off.
3. **Complete legal/runtime parity:** approved Terms v1.0 hosted bytes have passed verification. Confirm app/backend version and hash configuration, public child-safety page, monitored contact and safe report/block/delete/stop paths. Keep enforcement off until migration and QA gates pass.
4. **Prove backend + signing parity:** capture production/staging deployment SHA, migration/flag inventory, healthy auth/map/chat/Sockets, negative security regressions. Freeze an audited code SHA; build signed AAB with `publish=false`, compare certificate and highest Play `versionCode`, and capture QA on the future release candidate.
5. **Complete owner-side Play submission:** update Console forms, asset set, screenshots, reviewer access, App Signing SHA credentials and package `com.g88`; upload to the chosen **closed test** only after sign-off. Record release ID, track, status, testers and evidence links.
6. **Closed testing → Production:** collect 12 continuously opted-in testers for 14 days if the account is subject to that requirement, real feedback, Android vitals and accepted production-access decision. Production remains a separate explicit owner approval.

## Alpha release 2 verification — 2026-12-04

- Channel and version: Closed testing – Alpha, release 2, `com.g88`, `versionCode 13`, `versionName 1.0.1`.
- Build: [Android Release (AAB) #13](https://github.com/ValentinGanchevA1/general/actions/runs/45887520833) at `27b6ae22c95f84c0a16b3ee76b23549d68c37ab2`. The original Play AAB and Actions AAB each measured 79,305,136 bytes. SHA-256 matched: `75f8fe6f3cd405d3a0ed629bd106fbf97d7e182402bace4b91e73c0b4fdd8bff`.
- The AAB signature verified. The [Play-signed universal APK](https://play.google.com/console/u/0/developers/7979767954237794759/app/4973636174477114914/app-bundle-explorer?artifactId=4860255564573923935&tab=downloads) was verified independently and installed via ADB on Huawei Nova 11 (`FOA-LX9`). APK SHA-256: `574f8563c75e00e100c7b2377e35d6f8e389143e01e889f380fe28493a2215a8`. APK signing certificate SHA-256: `3c543f54a07f021e77efd79afd0842a602d0641cd8b9311dffbfb98d38e46966`.
- API: `g88-api.onrender.com`. [Health](https://g88-api.onrender.com/health) returned HTTP 200 at 09:59:46 Europe/Sofia. Sign-in with an adult test account succeeded around 10:02. The map rendered streets and markers at 10:03. At 10:11:20 both live Storyline thumbnails rendered. At 10:11:27 both Photos tiles, MAIN and COVER, rendered.
- The December 4 smoke test covers this Alpha artifact and the exercised media. Standalone StoryViewer, Play Store installation and update delivery, backend deployment parity, and Production readiness require separate evidence.


## Huawei manual retest on 2026-12-06

Owner recording `SVID_20261206_103629_1.mp4`, duration 4m 15s, SHA-256 `df7cc27d6ea240cd3ae36c1d2fe905f4ed481448970ce7e1bacbaf1fb5675b60`. Timestamps are offsets from the start. The clip begins on the Play Console downloads screen for bundle 13 (1.0.1) and continues through the handset's file installer, app launch, sign-in and map. The link to the installed version is visual; this recording does not independently verify the APK digest.

| Manual check | Observed result |
| --- | --- |
| Camera photo and Story creation (~03:08–03:24) | Photo captured and previewed; a Story entry appears in Pulse. |
| Video capture (~03:32–03:48) | Camera recording and local video preview visible; a second Story entry appears. Full-screen video playback remains to be verified. |
| Standalone photo StoryViewer (~04:02–04:10) | PASS for this photo: the viewer opens, the captured balcony photo renders full-screen, and the app returns to Pulse. |

Child Safety page on the handset (02:17–02:24): Edge shows `g88-legal.onrender.com/child-safety/` and the page renders the NEXUS Child Safety Standards heading. The recording establishes the public page reached on this device. The saved URL field in Play Console's Child Safety declaration is not shown.

Play Store installation via tester opt-in, Play-delivered update, tester count and the URL saved in the Play declaration require independent evidence. Track outstanding media checks in [#1177](https://github.com/ValentinGanchevA1/general/issues/1177).

## Gate 8.3.5 — local Linux retest (2026-12-04)

- Audit baseline `af770b351095dc74e36c33186c94c5328b9f8d07`: the first error was Corepack `Error: Mismatch hashes` while fetching pnpm, before dependency installation.
- Fixed commit `5c7a295947276d7057df4d4375547e8f60ca69c2`: a clean Debian 12 container with Node 22.23.5, Corepack 0.34.2 and pnpm 11.1.3 ran `pnpm install --frozen-lockfile` for all six workspace projects. Exit code 0. Integrity checks stayed enabled.
- Both before/after SHA-256 checks matched: `package.json` `1549a6a188d3dbb0ea04bd3dc7e01068563298909ac47c9920d741ddec9a3327`; `pnpm-lock.yaml` `388f7fe3fce2c3f550759c9066e81a000d1c2694a588f6f0271f4ac84c8bcb21`. STG-05 and Production remain NO-GO.

### Earlier Node 24 rehearsal procedure

Use exact merged source `5c7a295947276d7057df4d4375547e8f60ca69c2` for this retest. Preserve the existing `nexus-runtime-qa-workspace` Docker volume; do not overwrite or delete it. First inspect it read-only and record its current packageManager, node_modules presence and lockfile SHA-256. A prior source snapshot is historical evidence, not proof of the corrected pin. Use a fresh exported Git snapshot and a disposable Node 24.11.1 Linux container for the corrected installation; no host environment files, Docker socket, production URLs, database credentials or production services mounted. Network is required only for dependency retrieval; no database or deployment commands.

Acceptance: exact commit recorded; pin equals the independently verified 128-character SHA-512; Corepack 0.34.2 and pnpm 11.1.3 run with checks enabled and a fresh cache; `corepack pnpm install --frozen-lockfile` exits zero; SHA-256 of lockfile and package.json unchanged before/after. Record logs and hashes, including failures. Do not retry by weakening integrity, updating dependencies or regenerating the lockfile. Then assess shared build, backend typecheck/build and unit tests as separate local QA steps without remote database access. **STG-05 and Production remain NO-GO.**

## Evidence contract / restrictions

Record: exact Git SHA, AAB SHA-256, `versionCode`, signing certificate fingerprints, Android device/build, API deployment SHA, migration digest, test run URLs and Play review/track status. Do not claim a test, publication, policy acceptance, production state or tester milestone unless independently verified. **No merge, production deploy, remote SQL writes, real email sends, provider configuration changes or Play Console submission** are authorized by this document.

Historical setup snapshot: [2026-11-05 first-release gate](../GOOGLE_PLAY_RELEASE_2026-11-05.md). This 2026-12-03 page supersedes its *status assertions*, not its historical evidence.
