# NEXUS — current status

> **2026-12-29 - live Play Console verification:** Google granted Production access for NEXUS `com.g88`, including Open testing eligibility. Open testing and Production remain inactive; Alpha release 2 (`1.0.1`, code 13) is active, and Play reports that bundle supports 16 KB pages (target SDK 36). This supersedes the December 10 access status, not the technical release gates. No new bundle was uploaded or published. The RC14-A public-track legal guard candidate covers an intended `beta` or `production` AAB build even when upload is disabled; local qualification is not remote CI acceptance. See the [December 29 qualification checkpoint](qa/NEXUS_PLAY_RELEASE_GATE_2026-12-03.md#open-testing-qualification-checkpoint---2026-12-29). STG-05 remains BLOCKED; public Open testing and Production remain NO-GO pending runtime and signed-device acceptance.
>
> **2026-12-10 — owner-provided Play Console screenshot:** the NEXUS `com.g88` Production access panel marks “Publish a closed testing release” and “Have at least 12 testers opted-in to your closed test” complete. The 14-day continuous opt-in requirement remains incomplete and Apply for production is disabled. The exact tester count, qualifying period start date, current track/version and actual tester engagement were not shown; the December 4 Alpha artifact baseline is unchanged as the last documented version. This is screenshot-reported operational evidence, not independent live Console verification or release sign-off. STG-05 remains BLOCKED; production remains NO-GO. See the [Play release gate](qa/NEXUS_PLAY_RELEASE_GATE_2026-12-03.md#evidence-board--updated-2026-12-10).
>
> **Documentation checkpoint (2026-12-09):** [audited master](https://github.com/ValentinGanchevA1/general/commit/866b15ea736e6472f620be82ec02c174ad745e8a). Source and PR evidence only; no new Play Console or managed runtime verification. STG-05 remains BLOCKED; production remains NO-GO.
> **Release/status reconciliation (2026-12-04):** [master baseline](https://github.com/ValentinGanchevA1/general/commit/1138d4286a62f42612d69f2905a5d4577a319b29). This update distinguishes merged code, reported QA evidence and operational acceptance; it does not authorize deployment.
> **Targeted source audit (2026-12-02):** [b42b39a](https://github.com/ValentinGanchevA1/general/commit/b42b39a1003d42e116c01946e129a12a1d831533). Reviewed browser navigation and map dependencies, Android legal URL wiring and deletion-pipeline status. For staging database evidence and pending runtime checks, see the [bootstrap review](qa/NEXUS_STAGING_FRESH_BOOTSTRAP_GATE.md).
> **Earlier implementation snapshot:** 2026-11-24  
> **Earlier snapshot baseline:** `master` at `38687e9815f6c0ba97e809d837e2d02e6cf432d7` (includes docs/play child-safety draft #1076 and prior group-chat work). Merged code is not evidence of deployed backend state or physical-device sign-off.  
> **Migration allocation:** inspect `apps/backend/migrations` and the CI prefix guard before allocating a number. Group-chat related migrations on disk include **0038**, **0066**, **0067**. Earlier recovery 0051 / reviews 0052 / occupation 0053 remain merged historically; deployment application is not verified by this snapshot.  
> Root `STATUS.md` is a historical progress log and may lag. This file is the live status pointer from `README.md`.  
> Early super-app MVP drafts are historical only — see `docs/HISTORICAL-SUPERAPP-PLANS.md`.

---

## 1. Product state

**NEXUS is a map-first, identity-verified, real-time social app.**

Canonical primary surfaces for mobile v3 are **Map / Experiences / Opportunities / Connections / Identity** (see `docs/IA_NAVIGATION.md`). The browser uses the same five destinations. Experiences and Opportunities filter the existing map to events and listings. Nearby people, events and listings lead into lightweight interactions, 1:1 and **group** chat, friendship, attendance, stories and local trade. Launch-market context remains **Varna, BG**.

Public product identity is **NEXUS**. Compatibility identifiers such as `@g88/*`, Android package/application ID `com.g88`, storage keys and legacy infrastructure hostnames remain intentionally unchanged unless a separate compatibility migration is approved.

### Distribution channels and version identity — 2026-12-17

| Channel / source | Version identity | Meaning |
|---|---|---|
| Google Play — Closed testing (Alpha), release 2 | `1.0.1 (13)`, `com.g88` | Last documented Play artifact (2026-12-04); not a public Production release. See the [Play release gate](qa/NEXUS_PLAY_RELEASE_GATE_2026-12-03.md). |
| GitHub Releases — Android sideload | [G88 v1.0 (build 998)](https://github.com/ValentinGanchevA1/general/releases/tag/apk-v1.0.998), published 2026-11-24 | Historical standalone APK distribution, separate from Play. Release label is `1.0 (998)`; the tagged Gradle source declares `1.0.0` for the standard variant. The installed binary manifest has not been reverified. |
| Android standard build on `master` | `versionName 1.0.1`, `com.g88` | [Gradle source](../apps/mobile/android/app/build.gradle); `versionCode` is set by the build override (local default 1), not evidence of an uploaded Play version. |
| World Modes and Fusion | Regular mobile builds | Optional under Map and Settings. Account-local appearance and discovery preferences. Device validation and publication pending. |
| Adaptive Worlds | Regular World Modes picker | Off by default. Local, temporary suggestions use the current profile and chosen activities. Preview only. Device validation pending. |
| Many Worlds QA variant | `1.0.0-qa`, `com.g88.qa` | Separate QA app identity; offline-only/frozen scope; not a Play candidate. |
| Mobile workspace package | `0.1.0` | [Internal package version](../apps/mobile/package.json) for `@g88/mobile`; not the public Android release version. |

GitHub release publication, a CI build or a source version does not prove availability on Google Play Production, Play signing/update delivery or current tester eligibility. The 2026-12-10 screenshot does not establish a newer Play artifact. STG-05 remains BLOCKED; production remains NO-GO.

**Historical APK distribution review (2026-12-17):** the public [GitHub Releases index](https://github.com/ValentinGanchevA1/general/releases) lists build 998 as Latest and older sideload releases (including build 336). APK assets for 998 and 336 were visible without sign-in; the release notes identify the production backend and upload-key signing. Asset metadata was inspected, not the APK bytes, signer, installed manifest or live backend. The old CI run does not currently list artifacts; that is separate from Release assets. **Recommendation, pending a separate owner decision:** retain historical artifacts and provenance as controlled archive/diagnostic evidence, not as the active tester installation channel. Direct routine testers to the approved Play closed track. Before any exceptional sideload use, verify exact artifact hash, package/signing identity, versionCode and approved backend target; do not assume upgrade compatibility with Play (the historical build number is higher than the last documented Play code, and signing identities may differ). Do not remove or alter release assets or access without separate approval.

---

## 2. Shipped foundations on `master`

The P1–P3 mobile/backend foundations remain shipped: auth/profile, discovery, presence, waves, 1:1 chat, friends, stories/Pulse, events, marketplace/offers, verification/admin flow, dating layer, gamification/gifts, blocks and privacy-aware realtime/discovery behavior.

**P4.G group chat is shipped in code and mobile-activated** (no longer horizon).

Current high-signal slices:

| Area | State | Current contract |
|---|---|---|
| **Mobile IA / identity** | ✅ | NEXUS visual/product identity; mobile v3 Map / Experiences / Opportunities / Connections / Identity |
| **Map interaction state** | ✅ | XState pin lifecycle is canonical; legacy parallel preview/reducer paths removed (#774–#777) |
| **Discovery realtime** | ✅ | Distributed viewer-safe mutations, bounded resolver concurrency, movement/expiry lifecycle hardening; deterministic concurrency regression coverage (#783) |
| **1:1 chat** | ✅ | DM conversations, message requests, live location share (DM-only) |
| **Group chat (P4.G)** | ✅ | Normalized `conversation_members`; `kind='group'`; create/list/removeMember; Socket.IO membership fanout; mobile Groups panel + group ChatScreen; friends-only invite; block fail-closed; location/gifts disabled in group mode. PRs #931 · #936 · #938 · #940 (+ eviction hardening #1020/#1034/#1035) |
| **Error presentation** | ✅ | User-facing mobile transport/runtime errors route through the canonical sanitizer; raw transport/backend implementation strings must not reach UI (#704) |
| **Conversation refresh diagnostics** | ✅ | Refresh failures collapse into a fixed privacy-safe class/status shape; no URL, token, conversation/user id, response body or free-text diagnostic is retained (#805) |
| **Marketplace privacy** | ✅ | Bilateral block isolation covers discovery and direct listing/offer access paths |
| **Admin** | ✅ | Vite verification queue; active browser-facing identity is `NEXUS Admin` (#781) |
| **Web v1 foundation** | ✅ code foundation | Browser Map / Experiences / Opportunities / Connections / Identity, hardened HttpOnly refresh flow, same-origin edge, realtime chat and Chromium browser E2E |
| **Product analytics** | ✅ canonical pipeline | Backend/Postgres allow-listed event persistence is canonical; optional PostHog mirror is backend-only and disabled until explicitly configured/verified (#804) |
| **Migrations** | ✅ source changes | Group schema 0038/0066/0067 on disk; recovery 0051, reviews 0052, occupation 0053 historically merged; verify deployed schema separately |

This snapshot intentionally does not restate every historical feature/PR. `packages/shared` (including `groupChat.ts`), current code and focused feature docs remain the detailed contract sources.

---

## Recent merged work and remaining verification

| Area | Merged evidence | Remaining verification |
|---|---|---|
| **Group chat** | #931 create/list · #936 realtime · #938 mobile · #940 member management · #1020/#1034/#1035 room eviction | Physical-device create/send/leave/kick; Render apply of 0038/0066/0067 if not already |
| Login and password recovery | #817, #819 | Deployed mail configuration, real delivery and device recovery flow |
| Event reviews | #818, #823 | Successful backend deployment/schema application and device QA under #816 |
| Profile v3 / Interests / Purpose / occupation privacy | #821 | Device onboarding/edit/public-profile privacy regression |
| DOB picker and city autocomplete | #822, #824, #826 | Device date bounds, keyboard and manual fallback |
| Realtime chat (DM) | #810, #812 | Two-client unread/preview/read-receipt smoke |
| Direct person pin to sheet | #814 | Selection/dismiss/return-to-map device smoke |
| Radiant Orbit v6 splash | #827 | Historical launch calibration matrix #669; current device evidence required |

Event reviews are merged, including the repeat-safe migration recovery in #823.  
Do not describe #816 as unimplemented because its device QA issue remains open.

**Doc correction (2026-11-10):** PRODUCT/ROADMAP previously listed group chat as 📋 horizon after the feature had already landed on master. That label is retired.

### Next candidate scope

RC3 at `040f0ace62438ba0f047171fa60e6ba355ed19ca` is a historical frozen candidate, not the current Play baseline. [Merged #1242](https://github.com/ValentinGanchevA1/general/pull/1242) records Alpha release 2, version 1.0.1 (13), matching AAB evidence and partial Huawei Nova 11 smoke (adult login, map, Photos and Storyline thumbnails). Standalone StoryViewer #1177 and backend parity/reviewer readiness #1077 remain open. This reported evidence is not a full release sign-off. Before selecting a new candidate, record exact commit, artifact/run and SHA-256, confirm backend/schema compatibility, and repeat the applicable historical #580/#669 matrices on the current candidate and complete feature-specific checks. Capture #616 screenshots from the approved candidate. See `docs/EVENT_REVIEWS.md` for review-specific checks.

Additional manual Android observations are recorded in open [#1259](https://github.com/ValentinGanchevA1/general/pull/1259) (December 6, photo rendering in standalone StoryViewer reported successful) and [#1265](https://github.com/ValentinGanchevA1/general/pull/1265) (December 8, conditional smoke only). These are unmerged evidence candidates; video playback, exact-build linkage for the retests, clean Play installation/update delivery and full device acceptance remain open.

---

## 3. Mobile map renderer rollout

The renderer migration is **technically advanced but not activated by default**.

Merged/CI-proven:

- `@maplibre/maplibre-react-native` 11.5.0 is bundled and available (#778).
- Production MapLibre style resolution is gated behind validated MapTiler configuration; arbitrary provider/style URLs and demo fallbacks are rejected (#779).
- Android release config injection/validation is wired (#780).
- iOS React Native/CocoaPods integration, unsigned Release simulator compile and app launch are green after targeted Firebase module headers + pinned CocoaPods/Ruby + bounded pnpm-path handling (#788–#793).
- Exact build-time opt-in `NEXA_MAP_RENDERER=maplibre` is fail-closed (#794).
- CI exercises the native MapLibre view, NEXUS discovery renderer and `NexaMapRuntimeSurface` routing path (#795–#798).
- Manual real-provider canaries exist for iOS and Android (#799–#800); the current iOS canary runtime path is hardened for simulator selection, readiness timeout and diagnostics.
- Backend remote renderer policy + mobile fail-closed enforcement are merged (#801–#802).
- A read-only live policy verifier exists for the documented `false → true → false` operational proof (#803).

Still not proven by merged code alone:

1. complete the live renderer-policy `false → true → false` verification against the deployed backend;
2. run the real-provider canaries and preserve exact artifact/run evidence;
3. validate provider rendering, gestures, viewport events, lifecycle, privacy and rollback behavior on supported physical Android/iOS devices;
4. activate MapLibre only in a separate narrow production rollout after those gates are satisfied.

**Current production behavior:** renderer request remains **`legacy` by default**. Server permission cannot promote a build that did not explicitly request MapLibre. Missing/stale/malformed remote policy fails closed to legacy.

The existing discovery/H3/privacy/realtime contracts are independent of renderer choice.

---

## 4. Browser/web state

The first repo-backed NEXUS browser foundation is merged (#578). Browser-specific regression evidence includes:

- multi-tab HttpOnly refresh/Web Locks/BroadcastChannel behavior (#594);
- Socket.IO token rotation, reconnect and active-room rejoin (#595);
- stale viewport request abort/race protection (#596);
- Connections friend/wave/chat actions and message dedupe (#638);
- deployed HTTPS smoke tooling for edge/API/WebSocket/auth validation (#644).

`docs/WEB_CLIENT_V1.md` is the detailed browser implementation contract.

**Still gated before public production web release:**
1. final production web hostname/deployment policy and same-origin `/api/v1` + `/socket.io` topology;
2. supported-browser matrix beyond the current Chromium automation evidence;
3. validation of the configured MapLibre GL JS / MapTiler stack on the final HTTPS origin;
4. deployed HTTPS end-to-end validation against the final topology.

Do not treat an old PR-scoped preview as authoritative production evidence.

---

## 5. Release blockers / external gates

| Gate | State | Why it remains open |
|---|---|---|
| **#592 — dedicated NEXUS Terms of Service** | 🔴 open (P1) | [Mobile configuration](../apps/mobile/src/constants/app.ts) uses distinct `/terms/` and `/privacy/` paths. [Issue #592](https://github.com/ValentinGanchevA1/general/issues/592) records owner approval and hosted Terms v1.0 hash verification; external counsel sign-off was waived by the owner, not performed. [#1188](https://github.com/ValentinGanchevA1/general/pull/1188) is merged; mandatory enforcement remains opt-in via `NEXUS_REQUIRE_UGC_TERMS`. Verify migration 0079, runtime configuration, signed-device acceptance/reacceptance, REST/Socket.IO UGC denial and accessible reporting/blocking/deletion before enabling. See the [publication guide](legal-review/NEXUS_TERMS_PUBLICATION_GUIDE.md). |
| **Physical Android release audit (historical #580)** | 🟡 external/device | #580 closed as not_planned on 2026-11-25; no current device sign-off. Requires RC installation and focused QA on a real Android device, including Friends/429, privacy, accessibility, visual/interaction checks, and **group chat** smoke. |
| **Launch calibration (historical #669)** | 🟡 external/device | #669 closed as not_planned on 2026-11-25; no current calibration pass. Requires physical-device recordings + telemetry before changing launch timing constants. |
| **Google Play production access** | GRANTED (2026-12-29) | Live Console confirms Production access and Open testing eligibility; both tracks inactive. Separate technical release gates remain open. |
| **#616 — Play Store visual set** | 🟡 sequenced | Final screenshots follow physical-device sign-off; live UI evidence must come from an approved audited RC/device capture. |
| **MapLibre production activation** | 🟡 operational + device | Code/CI gates are merged; live policy proof + real-provider canary/device evidence remain before default activation. |
| **Public web release** | 🟡 product/ops | Hosting/browser/provider/deployed-E2E decisions remain explicit release gates. |

Closed/internal testing may continue where its own policy allows, but production sign-off must not bypass the legal and physical-device gates above.

---

## 5a. Staging and build/security evidence — 2026-12-04

- **Corepack Gate 8.3.5:** source integrity fix [#1234](https://github.com/ValentinGanchevA1/general/pull/1234) and evidence [#1235](https://github.com/ValentinGanchevA1/general/pull/1235) merged. Independent registry/tarball and frozen-install checks passed; the clean Linux local retest is reported in merged #1242. No lockfile change.
- **STG-04J-C2 OPEN / STG-05 NO-GO:** [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) and [#1224](https://github.com/ValentinGanchevA1/general/pull/1224) remain open drafts. Disposable test results do not prove managed staging database identity, effective runtime grants, provider isolation or connected device acceptance. Follow the staging bootstrap gate before remote migration or enforcement activation.
- **Supply chain / coverage:** [#1240](https://github.com/ValentinGanchevA1/general/pull/1240) is closed without merge (verified 2026-12-04); independently reviewed dependency metadata, strict verification/locking and clean build acceptance are outstanding. [#1241](https://github.com/ValentinGanchevA1/general/pull/1241) is closed without merge (verified 2026-12-04); generated LCOV evidence does not establish SonarCloud import or explain the issue-count discrepancy. No analysis-method cutover authorized.
### Release First checkpoint — 2026-12-09

- **Phase VII-F:** [#1253](https://github.com/ValentinGanchevA1/general/pull/1253) merged into audited master; its exact-head nine workflows succeeded. Six master push workflows succeeded at the audited SHA. These are source CI results only.
- **STG-04J-C2:** [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) remains draft; exact head [`6d0ac08a`](https://github.com/ValentinGanchevA1/general/commit/6d0ac08a333c5794ccc251da12edec190a434cc9) had seven successful, one neutral and one skipped check. Managed runtime and integrated candidate acceptance remain open. [#1224](https://github.com/ValentinGanchevA1/general/pull/1224) remains a draft NO-GO approval package; STG-05 stays BLOCKED.
- **SonarCloud:** [#1260 preflight](https://github.com/ValentinGanchevA1/general/actions/runs/47721515407) succeeded at exact head `fb150a43`; OIDC scanner was skipped and reported new-code coverage was 0% according to the PR checkpoint. Actual LCOV scanner import remains unverified. No analysis-method cutover authorized.
- **Release dependencies:** [#1258](https://github.com/ValentinGanchevA1/general/pull/1258) signing hardening and [#1261](https://github.com/ValentinGanchevA1/general/pull/1261) production database reconciliation remain unmerged HOLD candidates. The separate Portal experiment remains deferred; [#1199](https://github.com/ValentinGanchevA1/general/pull/1199) is offline-only / DO NOT MERGE. See the unmerged [#1263 Release First plan](https://github.com/ValentinGanchevA1/general/pull/1263) for the detailed candidate workstreams.
- **Production: NO-GO.** No new deployment, signing, migration or release approval follows from these records.

---

## 6. Analytics / observability state

Canonical product analytics follow:

```text
mobile → /api/v1/analytics/events → backend allow-list → Postgres
                                              └─ optional PostHog mirror
```

The PostHog mirror (#804):

- is backend-only and best-effort;
- starts only after successful canonical persistence;
- sends only the existing HMAC subject hash, canonical event name and already-sanitized low-cardinality properties;
- does not receive raw user IDs, exact coordinates, free text, auth tokens, contact data or private entity/conversation identifiers;
- must remain disabled (`POSTHOG_ENABLED=false`) until #815 retention/personless-event deletion requirements are verified;
- [#829](https://github.com/ValentinGanchevA1/general/pull/829) merged the deletion pipeline. Follow the [outbox rehearsal](qa/NEXUS_ACCOUNT_DELETION_OUTBOX_REHEARSAL.md) for staging verification before enabling the mirror.

Conversation refresh diagnostics (#805) use the same privacy principle: fixed classes/status only, no retained free-text transport detail.

---

## 7. Current priorities

1. **Physical-device release QA** — repeat applicable historical #580/#669 test matrices on the current candidate and record fresh evidence, without changing launch constants from subjective feel alone; include group create/send/leave/kick.
2. **Legal production gate (#592)** — owner approval and hosted SHA-256 are recorded; reconcile migration 0079 with staging, verify runtime configuration, and complete signed-device acceptance QA before enabling mandatory UGC Terms acceptance.
3. **Controlled MapLibre rollout evidence** — complete live remote-policy proof, manual provider canaries and physical-device validation before any production opt-in.
4. **Play Store visuals** — finish #616 only after the approved device baseline has no open P0/P1 release blocker.
5. **Web production topology** — confirm the final hostname, edge routing and MapTiler configuration and run deployed HTTPS validation against the final topology.
6. **Analytics mirror rollout** — resolve #815 retention/account-deletion verification, exercise the merged outbox and prove staging deletion before production enablement; canonical Postgres persistence stays authoritative.
7. **Ops** — confirm group-chat migrations applied on Render when exercising groups in any shared environment.

Explicitly deferred unless reprioritized: live streaming, broad microservices/Kafka/GraphQL rewrites, and speculative features not tied to the release gates above.

---

## 8. Running architecture

```text
React Native mobile ── REST + Socket.IO ──► NestJS monolith
         │                                  │
         │                                  ├─ PostgreSQL + PostGIS/H3
         │                                  ├─ Redis (presence/auth/rate/discovery coordination)
         │                                  ├─ canonical analytics persistence
         │                                  │    └─ optional backend-only PostHog mirror
         │                                  └─ media / verification integrations
         │
         └─ legacy renderer active by default
            MapLibre native/provider/runtime path available behind
            build-time opt-in + fresh remote permission + validated config

Browser web ── same-origin edge ──► /api/v1 + /socket.io ──► same backend contracts

Vite NEXUS Admin ── JWT/AdminGuard ──► verification/admin API
```

Shared DTO/socket/geo contracts live in `packages/shared` (`@g88/shared` remains the compatibility package namespace). Group contracts: `packages/shared/src/groupChat.ts`.

---

## 9. Privacy / security invariants

- Exact client GPS must not become ordinary persisted public discovery coordinates; server privacy/coarsening rules remain authoritative.
- Block/messaging/verification visibility is enforced server-side; UI state is not the security boundary.
- Group membership is authoritative only via `conversation_members`; group `participant_ids` must stay empty.
- Precise live location remains **DM-only**; group mode must not enable location sessions.
- No public numeric trust/popularity score.
- User-facing errors must not expose raw Axios/status/backend/runtime implementation strings.
- Conversation refresh diagnostics must remain fixed-class/status only; no free text, URL, token or private identifier retention.
- Browser access tokens remain memory-only; refresh credentials remain HttpOnly and are never broadcast between tabs.
- Map provider/API client configuration must be allowlisted and fail closed; do not introduce arbitrary runtime URLs as a convenience fallback.
- Remote renderer policy may only reduce capability unless the build explicitly opted into MapLibre; stale/malformed/unavailable policy resolves to legacy.
- Third-party analytics mirrors must not receive raw identity, exact location, free text, auth material or private entity identifiers; canonical backend persistence remains authoritative.

