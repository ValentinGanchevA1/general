# NEXUS — Roadmap

> **Authoritative source for sequence and gates.**  
> Sibling docs: `PRODUCT.md` (what/why), `SPECIFICATION.md` (contracts), `ARCHITECTURE.md` (how), `docs/STATUS_CURRENT.md` (live progress).  
> **Compatibility note:** public product identity is **NEXUS**. Technical identifiers such as `@g88/*`, `com.g88`, storage keys, legacy infrastructure hostnames, release artifact names, and signing metadata remain unchanged unless an explicit migration says otherwise.  
> Last release-gate reconciliation: **2026-12-04** (historical milestones retained).

---

## Status snapshot

**2027-01-01 Many Worlds:** Regular mobile builds include optional World Modes and World Fusion. Verify appearance, persistence, accessibility and lens switching on devices before publication. The QA walkthrough remains separate. See [mobile acceptance](docs/qa/NEXUS_WORLDS_2_MOBILE_ACCEPTANCE.md).

**2026-12-04 gate reconciliation (historical):** STG-04J-C2 open / STG-05 blocked ([#1228](https://github.com/ValentinGanchevA1/general/pull/1228)); Corepack source fix #1234 merged. World Fusion [#1198](https://github.com/ValentinGanchevA1/general/pull/1198) remains draft: reported Android QA preflight lacks dedicated MapTiler QA secret, physical acceptance outstanding. No production Worlds enablement. See [live status](docs/STATUS_CURRENT.md).

| Phase / track | Status | Gate |
|---|---|---|
| P1 — foundation | ✅ shipped | Auth · Profile · Map Discovery · Presence · Wave · Chat |
| P2 — pre-launch hardening | ✅ engineering shipped | Production sign-off still depends on legal + physical-device + store gates |
| P3 — habit-forming features | ✅ shipped | Events · trading · friends · verification · gifts/gamification · interactions |
| P4+ product expansion | 🟡 partial | Stories ✅ · **group chat ✅** · web foundation merged · monetization/live streaming remain gated |
| Mobile renderer migration | 🟡 controlled rollout | Native/provider/runtime/remote-policy gates are merged; production remains `legacy` pending manual provider canaries, physical-device validation and explicit activation |
| Browser public release | 🟡 foundation merged | Hosting/browser matrix/map provider/deployed HTTPS validation remain |

**Migration allocation:** inspect the migration directory and the CI prefix guard before choosing a number. Group-chat schema includes `0038_conversation_kind_members`, `0066_dm_conversation_membership_sync`, `0067_group_conversation_legacy_participant_isolation`. Earlier notes about recovery `0051` / reviews `0052` / occupation `0053` remain valid as historical merges; this document does not certify the deployed schema.  
**Target launch market:** **Varna, BG** (see `PRODUCT.md`).

## How to read this doc

- `docs/STATUS_CURRENT.md` is the live implementation/release snapshot.
- This file owns **sequence, gates, cuts and active risk**, not every merged PR.
- Engineering-complete does not mean production-signed-off: legal review, physical-device evidence and owner/store actions remain distinct gates.
- A bundled capability, green simulator smoke or merged canary workflow is not automatically production activation.

## Phase legend

```text
🟢 done    🟡 in flight / gated    ⏳ next    📋 horizon    ❌ explicitly cut/deferred
```

## P1 — Foundation ✅

Auth · Profile · Map discovery · Presence · Wave · Chat. See `SPECIFICATION.md` for feature contracts.

## P2 — Pre-launch hardening ✅ engineering

Core engineering hardening is shipped: Sentry/PII scrubbing, chat outbox, viewport-diff discovery, blocks, module tests, abuse/privacy controls and release automation.

Production sign-off remains gated by:

1. **Current physical Android release audit (historical #580 matrix)** — real-device installation, visual/interaction/privacy/accessibility smoke.
2. **Current launch calibration (historical #669 matrix)** — physical-device recording + telemetry before changing launch timing constants.
3. **#592 dedicated NEXUS Terms of Service** — still open. Owner approval and hosted v1.0 hash verification recorded; external counsel sign-off waived, not performed. #1188 merged. Verify staging migration 0079, runtime configuration and signed-device acceptance/REST/socket enforcement. Linked: #1067, #1068, #1071. Production NO-GO.
4. **#616 Play Store visual set** — final screenshot capture after physical-device sign-off.

Do not collapse those external/product/legal gates into "engineering done."

## P3 — Habit-forming ✅

| Epic | Status |
|---|---|
| Gamification | ✅ |
| Gifts | ✅ |
| Push + geofences | ✅ |
| Verification visibility / admin flow | ✅ |
| Events | ✅ |
| Trending / local discovery interpretation | ✅ |
| Trading / marketplace offers + counter | ✅ |
| Friends graph | ✅ |
| Connections activity + conversations | ✅ |

## P4+ — Product expansion

| ID | Item | Status |
|---|---|---|
| P4.S | Stories / ephemeral | ✅ shipped in Pulse |
| **P4.G** | **Group chat** | ✅ **shipped** — schema 0038/0066/0067; API create/list/member management; Socket.IO membership fanout; mobile Groups panel + group ChatScreen; friends-only invite; blocks fail-closed; live location remains DM-only. Evidence: #931, #936, #938, #940 (+ follow-up security eviction #1020/#1034/#1035). Device QA residual only. |
| P4.W | Browser / desktop-capable web client | 🟡 foundation merged; public release gated |
| P4.M | Monetization / premium / Connect | 📋 gated on retention + legal/payment readiness |
| P4.L | Live streaming | ❌ deferred (infra + moderation) |
| P4.I | Geo expansion beyond current launch region | 📋 gated on launch-market evidence + abuse maturity |

### P4.G — group chat (delivered)

Do **not** treat group chat as horizon work. Product boundaries that remain intentional:

- precise live location is **DM-only**;
- gifts stay out of group mode on mobile;
- membership is normalized (`conversation_members`), not legacy `participant_ids`;
- create is friends-only and block-aware.

Residual: physical-device group create/send/leave/kick smoke on an approved RC; confirm migrations applied on Render.

### P4.W — browser release gates

The repo-backed browser foundation is merged. Chromium E2E covers multi-tab auth, realtime token rotation/room rejoin, viewport stale-response races and Connections actions/chat.

Public production web still requires:

1. final hostname/deployment policy with same-origin `/api/v1` + `/socket.io`;
2. explicit supported-browser matrix beyond Chromium automation;
3. approved production web map/tile stack instead of preview-only OSM standard raster tiles;
4. deployed HTTPS auth/REST/WebSocket smoke against the final topology.

Detailed contract: `docs/WEB_CLIENT_V1.md`.

---

## Platform rollout — mobile MapLibre

This is a controlled renderer migration, not a product-phase rewrite.

| Gate | State | Evidence / rule |
|---|---|---|
| B2.1 Native MapLibre capability bundled | ✅ | `@maplibre/maplibre-react-native` 11.5.0 available (#778) |
| B2.2 Production style/provider gate | ✅ | validated MapTiler EU/global config; no arbitrary URL/demo fallback (#779) |
| B2.3 Android release config injection/validation | ✅ code | release workflows require/validate MapTiler config (#780) |
| B2.4 iOS native dependency + compile path | ✅ CI | targeted Firebase modular headers (#788), pinned Ruby/CocoaPods (#790), bounded pnpm-path workaround (#791), unsigned Release simulator compile and launch smoke (#792–#793) |
| B2.5 iOS MapLibre runtime parity in CI | ✅ CI | native surface, NEXUS discovery surface and runtime router exercised behind exact `NEXA_MAP_RENDERER=maplibre` opt-in (#794–#798) |
| B2.6 Real-provider canary infrastructure | ✅ code | manual iOS MapTiler provider canary (#799, hardened on current master) + Android provider-canary APK workflow (#800) |
| B2.7 Remote renderer kill switch | ✅ code | backend policy contract + mobile fail-closed enforcement merged (#801–#802); server `true` cannot promote a build that did not explicitly request MapLibre |
| B2.8 Live policy verification | 🟡 operational | read-only verifier merged (#803); complete documented `false → true → false` proof against deployed backend without treating it as renderer activation |
| B2.9 Manual provider/device evidence | ⏳ | run real-provider canaries and validate exact Android/iOS artifacts on supported physical devices; include gestures, viewport events, lifecycle, provider loading, privacy and rollback behavior |
| B2.10 Controlled production activation | ⏳ | only after prior gates; opt production build into `maplibre` in a separate narrow rollout with remote kill switch retained and tested rollback path |

**Current production behavior:** renderer request remains **`legacy` by default**. Native availability, provider configuration, simulator smoke, remote-policy code or a canary workflow existing in the repository is not production activation.

---

## Analytics rollout

Canonical product analytics persist through the backend/Postgres allow-listed event pipeline. A backend-only PostHog mirror is merged behind explicit configuration (#804):

- Postgres remains source of truth;
- only the existing HMAC subject hash + canonical event name + sanitized low-cardinality properties may be mirrored;
- raw user IDs, exact location, free text, auth tokens and private entity identifiers remain outside the mirror;
- keep `POSTHOG_ENABLED=false` until #815 retention and personless-event/account-deletion verification is complete;
- #829 is an open implementation proposal, not production enablement evidence.

---

## Explicit cuts / deferred architecture

Microservices-from-day-one · Kafka · GraphQL · Elasticsearch · Kubernetes · anonymous-only social · global cold-start feed as primary surface · group precise live-location share.

Do not introduce these because they are fashionable; require a measured product/load/security reason and an explicit decision.

## Risk register (active)

| ID | Risk | Mitigation / gate |
|---|---|---|
| R-Legal | Hosted Terms mistaken for complete runtime acceptance | #592 open — publication verified; matching runtime, migration 0079 and signed-device enforcement remain gated |
| R-Device | CI/simulator evidence cannot prove final device ergonomics, launch feel or provider behavior | Fresh evidence from applicable historical #580/#669 matrices (both closed as not_planned, not passed) plus MapLibre physical-device canary evidence; include group-chat smoke on RC |
| R-MapRollout | Merged MapLibre/runtime/kill-switch code could be mistaken for production activation | keep `legacy` default; require operational policy proof + manual provider/device evidence + separate activation PR |
| R-WebRelease | Browser foundation mistaken for production-ready web product | final hosting/browser/provider/deployed-E2E gates remain explicit |
| R-Analytics | Optional third-party analytics mirror expands processing surface | backend-only best-effort mirror; canonical persistence first; strict allow-list/privacy tests; disabled until configured |
| R-Play | Store-owner/review delay | sideload/release artifact path remains available; #616 sequences final visuals after device sign-off |
| R-Rekognition | Assist integration unavailable/misconfigured | human verification decision remains authoritative; assist-only semantics |
| R-Abuse | Spam/harassment/local discovery abuse | blocks, rate limits, strikes, server-side visibility and privacy policies remain authoritative |
| R-GroupChat | Docs previously labeled P4.G as horizon after code shipped | corrected 2026-11-10; residual is device QA + schema deploy confirmation only |

## Changelog

- **2026-11-24** — Historical #592 status (superseded by 2026-12-04 reconciliation above): formal legal-review publication path documented; public `/terms` remains 404 until counsel-approved candidate + approval manifest + prepare script → reviewed PR. Does not close #592.
- **2026-11-10** — Reconciled **P4.G group chat to ✅ shipped** from master code and merged PRs (#931 create/list, #936 realtime, #938 mobile activation, #940 member management; security follow-ups #1020/#1034/#1035). Split live streaming / paid gifts from group chat in PRODUCT pillars. Updated P4+ snapshot. Residual: device smoke + Render migration apply confirmation.
- **2026-10-27** — Reconciled merged login/recovery, event reviews and migration recovery, Profile v3 and splash changes in `docs/STATUS_CURRENT.md`. #828/#829 remain open. RC3 does not certify newer features; a later candidate requires an exact commit/artifact and fresh device checks. Preserved legal, device, web and renderer gates; strengthened PostHog gating with #815.
- **2026-10-26** — Reconciled roadmap to current NEXUS master: migrations `0001–0050` / next `0051`; web foundation remains a gated public-release track; iOS native compile/launch and MapLibre runtime-router CI gates are green; real-provider iOS/Android canary workflows and remote renderer kill-switch are merged; remaining activation work is operational policy proof + physical-device/provider evidence + a separate production opt-in. Backend-only privacy-safe PostHog mirroring is also merged behind explicit enablement.
- **2026-09-14** — P2/P3 engineering marked closed; Stories shipped; post-P3 friends/map/sheet/offers work documented.
- **2026-09-12** — P2.B1 remaining-scope cleared (wave.blocked verified).
- **2026-08–09** — Friends, Stories, profile origin, ID admin and offers moved ahead of their original placement.
