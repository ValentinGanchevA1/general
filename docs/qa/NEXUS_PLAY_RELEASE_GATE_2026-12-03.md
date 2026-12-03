# NEXUS — Google Play release gate (2026-12-03)

> **Decision: PRODUCTION NO-GO. Closed testing: CONDITIONAL, not signed off.** This is a read-only evidence reconciliation and planning snapshot; it does not authorize merge, release, migration, production deployment, Play Console edits or new provider configuration.
>
> Source baseline: [`master` `c7e0d161f83b`](https://github.com/ValentinGanchevA1/general/commit/c7e0d161f83b931ab573d4eb9832081cc180f447), examined 2026-12-03 (Europe/Sofia). Repository evidence is not proof of running production code or Play Console state. Historical November screenshots are **not a live December Console audit**.

## Current release identity

- Public identity: **NEXUS**; keep Android `applicationId=com.g88` for compatibility.
- First-release scope: **Social 18+ across the app; Dating OFF** (owner decision: [#1068](https://github.com/ValentinGanchevA1/general/issues/1068)).
- Android release workflow: [`android-release.yml`](../../.github/workflows/android-release.yml) uses manual inputs `track`, optional `versionCode`, and `publish`. **Build-only = `publish=false`**. Do not select an arbitrary `versionCode`: establish the highest already accepted by Play first.
- Main Play checklist: [`docs/play-console-launch-checklist.md`](../play-console-launch-checklist.md). Store text/Data Safety worksheet: [`docs/play-store-listing.md`](../play-store-listing.md).

## Evidence board — checked 2026-12-03

| Gate | State | Evidence, missing proof, next acceptance |
| --- | --- | --- |
| Repository baseline | **VERIFIED** | `master` `c7e0d161f83b`; push CI, ESLint, CodeQL, Semgrep, IAM workflow runs report success for this commit. This does **not** certify AAB, Sonar or device runtime. |
| Play developer/app identity | **HISTORICAL EVIDENCE** | Owner-provided 2026-11-10 screenshots show g88 Personal account, NEXUS `com.g88` draft, Internal testing active/not reviewed and app setup **3/11**. December Play app setup, uploaded bundles, track releases, closed tester count and Production access are **NOT VERIFIED**; do not copy old statuses as current. |
| Signed Android candidate | **MISSING CURRENT-CANDIDATE PROOF** | Earlier signed-AAB build [#42260327118](https://github.com/ValentinGanchevA1/general/actions/runs/42260327118) was on 2026-11-06, not current `master`. A final signed AAB SHA-256, signing/upload certificate, packaged `versionCode`, bundle validation and Play-installed device QA are required. |
| 18+ enforcement | **NOT SIGNED OFF** | [#1068](https://github.com/ValentinGanchevA1/general/issues/1068), [#1071](https://github.com/ValentinGanchevA1/general/issues/1071): prove email/Google OAuth, legacy accounts, refresh, REST, Socket.IO, boundary age, deep links, and safety exceptions on the chosen staging/runtime. Do not equate the target-audience selection with backend enforcement. |
| Dating OFF | **DRAFT** | [PR #1173](https://github.com/ValentinGanchevA1/general/pull/1173) open draft; code and flags are not evidence of deployment or signed-build behavior. Keep backend, UI, discovery and realtime off for RC1. |
| Terms + UGC acceptance | **P1 OPEN** | [#592](https://github.com/ValentinGanchevA1/general/issues/592) records independent anonymous HTTP 200 for distinct Terms/Privacy pages. **Do not repeat obsolete claim that Terms points to Privacy.** Release-owner waived outside counsel as a *required gate*, but explicit approval of exact Terms version/content hash and signed-device acceptance QA are outstanding. [PR #1227](https://github.com/ValentinGanchevA1/general/pull/1227) and [PR #1188](https://github.com/ValentinGanchevA1/general/pull/1188) remain draft. |
| Child Safety / reports | **OPEN** | [#1071](https://github.com/ValentinGanchevA1/general/issues/1071), [child-safety gate](NEXUS_CHILD_SAFETY_RELEASE_GATE_2026-11-08.md): verify public standards, monitored contact, actual report/block → moderator action/audit, legally required escalation and production parity. Social-category standards apply even for adult-targeted apps. |
| Staging, migrations, runtime privileges | **BLOCKED** | [PR #1224](https://github.com/ValentinGanchevA1/general/pull/1224) remains a **NO-GO** approval package; [PR #1228](https://github.com/ValentinGanchevA1/general/pull/1228) C2 and [PR #1230](https://github.com/ValentinGanchevA1/general/pull/1230) consolidation remain drafts. [PR #1231](https://github.com/ValentinGanchevA1/general/pull/1231) is validation-only **DO NOT MERGE**, with an open SonarCloud gate. **STG-05 blocked** pending accepted evidence. No remote SQL or production migrations authorized. |
| Backend / privacy parity | **NOT VERIFIED** | [#1077](https://github.com/ValentinGanchevA1/general/issues/1077): require deployed Render backend SHA, migration history, healthy HTTPS/API/Socket, 18+ and Terms feature-flag truth, hosted policy text and Play reviewer login evidence; source CI does not certify production. |
| Verification provider safety | **OPEN** | [#1141](https://github.com/ValentinGanchevA1/general/issues/1141): production dev-fallback/OTP-log regression and real delivery need evidence. Do not disclose OTPs or secrets. |
| Device/media QA | **OPEN** | [#580](https://github.com/ValentinGanchevA1/general/issues/580), [#1177](https://github.com/ValentinGanchevA1/general/issues/1177): physical Android QA and blank Profile Photos / Story thumbnails. Capture current screenshots only after device pass ([#616](https://github.com/ValentinGanchevA1/general/issues/616)). |
| Corepack / Linux build reproducibility | **BLOCKED IN SEPARATE QA REHEARSAL** | [Corepack verification #undefined](https://github.com/ValentinGanchevA1/general/issues/undefined). Current root `package.json` contains `pnpm@11.1.3+sha512.` with a digest not matching the required 128-hex-character format. An isolated Linux/Corepack rehearsal reported an integrity mismatch (Gate 8.3.5). Verify the committed pin and official npm registry integrity independently before a narrow correction PR; **do not disable integrity enforcement or regenerate `pnpm-lock.yaml`**. This finding does not negate separate passing GitHub CI runs. |
| Play forms / account deletion | **DECEMBER UNKNOWN** | Verify Content rating, 18+ Target audience, precise-location justification, Data Safety including live GPS and identity materials, financial/health/government declarations, in-app + external deletion URLs, reviewer access, actual Store listing and all active SDKs against the exact release build. |
| Closed test / Production access | **UNKNOWN / NOT SIGNED OFF** | For qualifying personal accounts Google requires **12 opted-in testers continuously for 14 days** before requesting Production access: https://support.google.com/googleplay/android-developer/answer/14151465. Evidence must come from the actual Play Console track, not GitHub or dated screenshots. |

## Ordered next actions

1. **Keep release changes isolated:** resolve/review #1173, #1188, #1227 and staging/security gate dependencies. Do not merge validation-only #1231 or enable release flags against production based on a draft.
2. **Finish isolated evidence:** resolve STG-04J-C2 follow-ups, privilege/revocation and deletion tests; verify Corepack provenance without bypassing integrity; keep STG-05 **NO-GO** until all acceptance evidence is signed off.
3. **Approve legal/policy bytes:** release-owner review of exact Terms version and SHA-256; publish only through approved release flow; verify public child-safety page, monitored contact, deletion, Privacy and Terms behavior. Acceptance must be affirmative before UGC writes, with safe report/block/delete exceptions.
4. **Prove backend + signing parity:** capture production/staging deployment SHA, migration/flag inventory, healthy auth/map/chat/Sockets, negative security regressions. Freeze an audited code SHA; build signed AAB with `publish=false`, compare certificate and highest Play `versionCode`, and capture QA on the Play-installed build.
5. **Complete owner-side Play submission:** update Console forms, asset set, screenshots, reviewer access, App Signing SHA credentials and package `com.g88`; upload to the chosen **closed test** only after sign-off. Record release ID, track, status, testers and evidence links.
6. **Closed testing → Production:** collect 12 continuously opted-in testers for 14 days if the account is subject to that requirement, real feedback, Android vitals and accepted production-access decision. Production remains a separate explicit owner approval.

## Evidence contract / restrictions

Record: exact Git SHA, AAB SHA-256, `versionCode`, signing certificate fingerprints, Android device/build, API deployment SHA, migration digest, test run URLs and Play review/track status. Do not claim a test, publication, policy acceptance, production state or tester milestone unless independently verified. **No merge, production deploy, remote SQL writes, real email sends, provider configuration changes or Play Console submission** are authorized by this document.

Historical setup snapshot: [2026-11-05 first-release gate](../GOOGLE_PLAY_RELEASE_2026-11-05.md). This 2026-12-03 page supersedes its *status assertions*, not its historical evidence.
