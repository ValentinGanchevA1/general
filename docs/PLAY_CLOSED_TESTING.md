# NEXUS Play closed testing — go / no-go

**Public display name:** NEXUS  
**Android package / applicationId:** `com.g88` *(compatibility identifier; intentionally unchanged)*  
**targetSdk:** 36 · **minSdk:** 24  
**Reported Play Alpha baseline (2026-12-04):** release 2, version 1.0.1 (13), per merged [#1242](https://github.com/ValentinGanchevA1/general/pull/1242). **versionCode:** explicit workflow override or `github.run_number` fallback  
**AAB workflow:** [Android Release (AAB)](../.github/workflows/android-release.yml) (manual `workflow_dispatch` on `master` only)

**AAB signing and upload safety:** Signed AAB generation requires an explicitly authorized manual `workflow_dispatch` on `master`, `sign_release=true`, and `NEXUS_ANDROID_SIGNING_ENABLED=true`. The job uses the `android-release-signing` environment; independently verify its protections and the intended upload certificate before signing. `publish=false` is build-only; `publish=true` and `PLAY_SERVICE_ACCOUNT_JSON` are additionally required for workflow upload. Tag pushes do not trigger this workflow. Publishing requires separate owner approval. Compare the actual upload certificate SHA-256 against **Play Console → App integrity** before any rollout. Do not use automated publishing merely to finish the Play setup checklist. [#1258](https://github.com/ValentinGanchevA1/general/pull/1258) is additional unmerged signing hardening, not current workflow behavior.

## Play Console production-access milestone (2026-12-10)

**2026-12-10 — owner-provided Play Console screenshot:** the NEXUS `com.g88` Production access panel marks “Publish a closed testing release” and “Have at least 12 testers opted-in to your closed test” complete. The 14-day continuous opt-in requirement remains incomplete and Apply for production is disabled. The exact tester count, qualifying period start date, current track/version and actual tester engagement were not shown; the December 4 Alpha artifact baseline is unchanged as the last documented version. This is screenshot-reported operational evidence, not independent live Console verification or release sign-off.

Maintain at least 12 continuously opted-in testers, collect genuine feedback and record the actual eligibility date from Play Console. See [Google Play testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465).

## Verdict: **CONDITIONAL GO** for closed testing

The December 18 [release checkpoint](qa/NEXUS_STABLE_GOOGLE_PLAY_RELEASE_PLAN_2026-12-09.md#2026-12-18--github-release-evidence-reconciliation) does not establish a new Play artifact or connected device acceptance. The December 10 Console screenshot must not be extrapolated to current eligibility.

The product is suitable for a small closed track after the operational and
on-device QA gates below. Public production rollout remains a separate decision.

The [mobile configuration](../apps/mobile/src/constants/app.ts) uses separate Terms and Privacy URLs. Issue #592 tracks production acceptance. Verify the approved Terms content and both links from the selected build.

## Already in repo

| Item | Status |
|---|---|
| Public mobile identity | **NEXUS** |
| applicationId / namespace `com.g88` | Retained intentionally for compatibility |
| Signed AAB pipeline | Workflow present; requires release secrets |
| versionCode override | Explicit workflow input or run number fallback. Check against the highest version code already uploaded to Play. |
| targetSdk 36 | OK |
| Foreground location + notification declarations | Present |
| In-app Privacy screen | Present |
| Hosted privacy URL | `https://g88-legal.onrender.com/privacy` *(legacy host name; public copy is NEXUS-branded)* |
| Auth legal links | Distinct `/terms/` and `/privacy/` paths in source. Verify both on the candidate build. |
| In-app account deletion | Present — Settings → Delete account |
| NEXUS Visual System v2 | Merged |
| NEXUS launch / spatial handoff v3 | Merged |
| Final entity grammar | Person=circle · Event=four-point star · Listing=square · Opportunity/other=diamond |

## Gate inventory for closed-track rollout and subsequent candidates

The Alpha track evidence in #1242 establishes a reported uploaded artifact and partial Huawei device smoke, not completion of every gate below. StoryViewer #1177 and backend parity/reviewer readiness #1077 remain open.

Additional manual Android observations are recorded in merged [#1259](https://github.com/ValentinGanchevA1/general/pull/1259) (December 6, photo rendering in standalone StoryViewer reported successful) and [#1265](https://github.com/ValentinGanchevA1/general/pull/1265) (December 8, conditional smoke only). Both documentation PRs merged on 2026-12-10; they record limited observations, not full acceptance; video playback, exact-build linkage for the retests, clean Play installation/update delivery and full device acceptance remain open.

| # | Gate | Required action |
|---|---|---|
| 1 | **Play Console identity** | Create/configure app as **NEXUS** while keeping package `com.g88` |
| 2 | **Release signing secrets** | Independently verify protected signing environment, approved upload certificate and required keystore/alias/password secrets; keep signing disabled until separately authorized |
| 3 | **Data Safety** | Complete from current architecture/policy; do not infer from branding docs alone |
| 4 | **Store listing assets** | NEXUS feature graphic, 512×512 icon, ≥2 current phone screenshots, short + full description |
| 5 | **Privacy policy** | Confirm hosted policy is public, current, and visibly NEXUS-branded |
| 6 | **Terms / #592** | Owner-approved hosted Terms hash verified in #592; #1188 merged. **Production NO-GO** pending staging migration 0079, runtime configuration and signed-device UGC acceptance/enforcement |
| 7 | **Backend migrations / production env** | Confirm all migrations required by enabled tester features are applied |
| 8 | **Content rating / target audience** | Complete Play Console declarations truthfully |
| 9 | **Closed tester access** | Minimum 12 opted-in testers reported complete (2026-12-10 owner screenshot); verify active track, opt-in link and 14-day continuity; retain genuine tester feedback |
| 10 | **Physical-device visual QA** | Repeat applicable historical #580 tests on a real Android device using the exact current release build; record new evidence |

## Release build parity

```bash
cd apps/mobile
# Local smoke build only; not a Play upload candidate.
./android/gradlew -p android bundleRelease -PversionCodeOverride=1
# android/app/build/outputs/bundle/release/app-release.aab
```

A local bundle may be debug-signed. For a Play candidate, verify the highest uploaded `versionCode` across all tracks (last documented maximum: 13 on December 4), select a strictly higher code, and use the separately authorized signed AAB workflow. Do not assume that 14 or the run-number fallback is available.

## CI / Play path

1. Verify the approved upload certificate, signing-environment protections, required secrets and current highest Play `versionCode`.
2. Only after owner authorization, manually run **Android Release (AAB)** on `master` with `sign_release=true`, signing enablement verified, a valid higher `version_code`, and `publish=false`.
3. Verify build, signing, packaged version, artifact digest and embedded JS bundle checks pass.
4. Download the exact AAB artifact for acceptance; do not publish as part of build validation.
5. After separate rollout approval, upload/promote only to the intended closed-testing track.
6. Complete Play Console Data Safety, content rating, app access and listing assets.
7. Repeat the applicable historical #580 matrix against the exact release candidate on a physical Android device and record fresh evidence.
8. Before any production rollout, resolve #592 and verify Privacy and Terms as separate public documents from a non-authenticated browser.

## NEXUS-specific device sign-off

Do not treat CI success as visual sign-off. The exact release candidate must be
checked for:

- native dark launch → NEXUS eye/light-streak animation → spatial handoff with no white flash;
- logged-out and incomplete-profile cold starts do not show the map halo;
- Reduced Motion behavior;
- Current mobile navigation v3: Map / Experiences / Opportunities / Connections / Identity; Experiences and Opportunities are Map lenses, not separate maps; legacy Discover/Pulse/You routes remain hidden for compatibility;
- person circle / event star / listing square / opportunity diamond identity where applicable;
- light / dark / system / PROTOS NEXUS theme behavior;
- no visible legacy `G88` product branding;
- no public numeric trust/popularity score or trust-booster language;
- privacy-safe map presence and no exact-coordinate exposure;
- TalkBack, larger text and 44dp interaction targets.

> **Navigation QA baseline note (2026-11-05):** Issue #580 documents the older, frozen RC3 navigation baseline (Map / Discover / Pulse / Connections / You). For any new Android v3 APK, follow [the v3 device regression matrix](IA_NAVIGATION.md) and record the exact build run, commit SHA, APK SHA-256, Android version and device evidence. Passing the RC3 checklist alone does not sign off navigation v3. #580 was closed as not_planned on 2026-11-25; closure does not certify current-device acceptance.

## Current residual risk

- Physical-device launch timing / optical centering cannot be signed off from source or APK inspection alone.
- Play Store screenshots and feature graphics must reflect the current NEXUS UI, not legacy G88 screens.
- **#592 remains a P1 production blocker:** hosted Terms verification is recorded; verify signed candidate access, acceptance/reacceptance, REST/socket enforcement, reporting/blocking/deletion and matching runtime configuration.
- The technical identifiers `com.g88`, `@g88/*`, storage keys and legacy service host names are **not** reasons to block the visual migration; renaming them is a separate compatibility project.

**Decision:** closed testing becomes **GO** only after the Play operational gates and
current-candidate physical-device acceptance is complete. Production remains **NO-GO** until
#592 is resolved, legal/store declarations match the production build, and broader
release QA is complete.

