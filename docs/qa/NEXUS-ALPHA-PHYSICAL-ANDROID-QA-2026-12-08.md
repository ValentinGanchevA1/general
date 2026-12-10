# NEXUS Alpha — Physical Android QA (2026-12-08)

**Evidence ID:** `NEXUS-ALPHA-PHYSICAL-ANDROID-QA-2026-12-08`  
**Disposition:** CONDITIONAL PASS — observational smoke test only.  
**Production release:** NO-GO / no release gate closed by this record.

## Evidence and scope

- Review date: 2026-12-08 (Europe/Sofia).
- Source: operator-supplied screen recording `SVID_20261208_084751_1.mp4`, 166.899 seconds (2:47), portrait 574 × 1280, 35,930,936 bytes.
- Source SHA-256: `4d5b187668741fba17583a679f2571df47327382cba0722e64e97b38d9b567b6` (computed from the supplied file). This is the recording hash, not the APK/AAB hash.
- Distribution context: [Google Play listing](https://play.google.com/store/apps/details?id=com.g88), package `com.g88`, Alpha per operator context. Track eligibility and installed distribution source are not independently verified.
- Reported device context: Huawei Nova 11; exact physical model and Android version not independently established by the recording. The Play installation dialog shows Xiaomi Redmi K20 Pro as the target; it does not demonstrate a clean installation on the reported device.
- Installed versionName, versionCode, build commit, artifact digest and backend environment are unknown.
- The unredacted recording remains operator-held/private; no media, account identifiers, credentials, location coordinates, or screenshots are committed to this public repository. The digest identifies the reviewed source but does not independently prove its origin.
- Aligned with the operator's 2026-12-07 Release First Directive: stability, security, privacy, reliability, and release readiness before feature expansion.

## Observations

All timestamps are approximate offsets in the recording. PASS below means only the observed smoke-test behavior, not full acceptance.

| Time | Scenario | Result / observed behavior |
|---|---|---|
| 00:04–00:13 | Google Play listing / install dialog | OBSERVED: listing accessible in recorded session; clean installation and public availability not proven |
| 00:25–00:34 | Launch / splash | PASS: app starts and splash renders |
| 00:43–01:07 | Email/password sign-in | PARTIAL PASS: initial attempt encounters temporary server message; subsequent attempt enters app |
| ~00:57 | Temporary server message | OBSERVED: “Server is waking up — try again in a few seconds.” |
| 01:07–01:13 | Authenticated map | PASS: map loads; functional backend interaction observed, environment and logs unverified |
| ~01:13 | Location UI | OBSERVED: location-related map UI; accuracy and permission/privacy enforcement unverified |
| 01:19–02:16 | Clusters / nearby discovery | PASS: clustered results displayed; correctness, performance, and filtering enforcement unverified |
| 01:22–01:25 | Nearby People | PASS: nearby people rendered |
| 01:13–02:31 | Map filters | OBSERVED: filter UI; semantics and persistence not fully tested |
| ~02:04 | Identity / profile | OBSERVED: screen renders |
| ~02:37 | Verification status | OBSERVED: status UI renders; server-side verification correctness not proven |
| 02:40–02:46 | Other profile / map person sheet | PASS: profile and sheet reachable; delayed avatar rendering observed |
| Entire recording | Crash / ANR | None apparent in captured UI; no logcat or Android vitals evidence |

## Findings and retest criteria

| Local ID | Priority | Finding | Required next evidence |
|---|---|---|---|
| QA-001 | P1 | Sign-in requires retry following server-waking message. Render cold start is a hypothesis, not established root cause. | Correlate timestamps with privacy-safe runtime logs, test cold/warm auth and bounded retry/error classification, measure latency. No manual retry under normal production conditions. |
| QA-002 | P2 | Delayed avatar display | Repeat profile/pin transitions on normal and constrained network; record fallback, load time and recovery. |
| QA-003 | P2 | Apparent marker overlap | Reproduce across zoom levels, density and hit targets; verify cluster transitions. |
| QA-004 | P2 | Apparent low contrast in autofilled login fields | Verify Android theme/autofill states, contrast and accessibility. |
| QA-005 | P1 verification | Play UI indicates Photos/Media/Files access | Compare exact distributed AAB merged manifest and Play permission/Data Safety declarations; verify media picker behavior. Listing category alone is not proof of broad permission use. |
| QA-006 | Pre-release verification | Play UI shows Parental guidance | Independently reconcile content rating, declared 18+ target audience, and server-side age gate; rating and target audience are distinct concepts. |

Local finding IDs are not GitHub issue numbers. Priority assignments are proposed triage, not release waivers.

## Release gate boundaries

- Physical Android runtime, basic authentication recovery, map rendering and profile discovery: observational evidence only.
- NOT VERIFIED: clean Play install, exact build/source parity, age gate, location privacy, permission denial/offline behavior, accessibility, event creation/RSVP, Wave/Friends/Chat, block/report, cross-client realtime, backend latency/reliability, legal/Play compliance and full regression coverage.
- Security hardening [PR #1228](https://github.com/ValentinGanchevA1/general/pull/1228) and approval package [PR #1224](https://github.com/ValentinGanchevA1/general/pull/1224): this recording supplies no STG-04J-C2 acceptance or STG-05 unblock evidence. Their live status is not asserted here.
- No production sign-off, no feature enablement, no merge/deployment authorization, and no CI or security gate override.

## Next acceptance steps

1. Record actual device model/OS and installed versionName/versionCode; correlate Play track, artifact digest and source commit. Verify clean installation separately.
2. Investigate QA-001 with safe backend diagnostics and repeat cold/warm sign-in; preserve normal authentication security.
3. Confirm exact-build manifest, Play declarations, adult age gate, and location privacy.
4. Execute core interaction and safety QA, including block/report and two-client realtime tests.
5. Retest avatar/marker/contrast findings. Maintain independently required security and release gates.

Historical comparison: [Android physical-device QA — 2026-11-05](android-device-qa-2026-11-05.md). This record does not supersede earlier acceptance requirements.
