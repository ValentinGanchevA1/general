# NEXUS — Product

> **Authoritative source for what we are building and why.**  
> Sibling docs: `ARCHITECTURE.md` (how), `ROADMAP.md` (when), `SPECIFICATION.md` (contracts), `docs/STATUS_CURRENT.md` (live progress).  
> **Compatibility note:** public product identity is **NEXUS**. Technical identifiers such as `@g88/*`, `com.g88`, storage keys, legacy infrastructure hostnames, release artifact names, and signing metadata remain unchanged unless an explicit migration says otherwise.  
> Last reconciled: **2026-11-10**.

---

## One-liner

A map-first social app: see who and what is nearby, then act on it — wave, chat, meet, trade, attend.

## Why it exists

| App class | What it shows | What it misses |
|-----------|---------------|----------------|
| Instagram / TikTok | Feed of people you can't reach | Physical proximity, action |
| Tinder / Bumble | Static swipe deck | Live presence, group activity beyond dating |
| Meetup / Eventbrite | Events | People between events |
| Nextdoor | Neighborhood text wall | Real-time presence, lightweight outreach |
| Facebook Marketplace | Local listings | Social layer that closes the deal |

**NEXUS puts verified people and live activity on a shared map and gives low-commitment ways to interact in the physical world.**

## Target users

- **Primary:** 18–34 urban, smartphone-native, socially curious, open to meeting nearby.
- **Secondary:** 35–50 looking for hyperlocal community, events, casual trading.
- **Not optimized for:** pure content lurkers with no intent to act offline.

## Launch market

| Stage | Geography | Trigger to advance |
|-------|-----------|--------------------|
| α | **Varna, BG** — single test city | 500 verified users · D7 ≥ 25% |
| β | Sofia | Varna unit economics validated |
| γ | Other BG / select EU cities | β retention + abuse tools stable |

## Product pillars (shipped vs gated)

| Pillar | Status |
|--------|--------|
| Map discovery + presence | ✅ Shipped (H3, clustering, viewport diff, filters, privacy-aware realtime deltas) |
| Auth + progressive verification | ✅ Email · phone · ID (human review + assist-only Rekognition) |
| Wave + 1:1 chat | ✅ Shipped (+ live location share sessions; **location remains DM-only**) |
| **Group chat** | ✅ Shipped (normalized `conversation_members`; friends-only create; Socket.IO fanout; mobile `GroupChatsPanel` + group ChatScreen; leave/kick roles) |
| Friends graph | ✅ Requests, mutual, suggestions, online privacy |
| Events | ✅ Create · discover · RSVP · polls/Q&A · reviews |
| Marketplace | ✅ Listings · offers · counter · Wanted mode |
| Gifts + gamification | ✅ XP, challenges, achievements, leaderboard |
| Stories | ✅ Pulse stories (soft gate: email + account age) |
| Connections | ✅ Activity inbox + DM + group conversations |
| Browser client | 🟡 Foundation merged; public release gated on final production topology, browser matrix, map provider and deployed HTTPS validation |
| Mobile MapLibre renderer | 🟡 Controlled rollout: native/provider/runtime/remote-kill-switch code gates merged; production default remains `legacy` pending manual provider-canary evidence, physical-device validation and a separate activation step |
| Product analytics mirror | 🟡 Backend-only PostHog mirror merged behind explicit enablement; canonical Postgres analytics remains the source of truth |
| Live streaming / paid gifts | 📋 Horizon — explicit go-ahead required |
| Monetization (premium, Connect) | 📋 Horizon — gated on retention |

### Group chat contract (shipped)

- Schema: `conversations.kind` (`dm` | `group`); groups use **`conversation_members`** as source of truth; legacy `participant_ids` stays empty for groups (migrations 0038 / 0066 / 0067).
- API: create/list groups; member remove/leave with owner → admin → member role rules.
- Realtime: authorized join/send/fanout via membership; bilateral block fails closed and soft-leaves blocker from shared groups.
- Mobile: Connections → Groups panel, open live ChatScreen in group mode; gifts and live-location UI disabled in group mode.
- Invite policy: active friends only; blocked pairs rejected at create.

The current **mobile navigation v3** is **Map / Experiences / Opportunities / Connections / Identity**. Experiences and Opportunities select spatial lenses on the same Map, while Pulse remains a contextual live activity surface. Legacy Discover, Pulse and You routes remain hidden for compatibility. The browser v1 navigation still uses **Map / Discover / Pulse / Connections / You**; do not present the two platform implementations as identical until a deliberate cross-platform IA decision is shipped. See `docs/IA_NAVIGATION.md` for the mobile runtime contract.

## Worlds boundary

Worlds are optional presentation/context layers over the same account, map and social graph, not separate authorization systems. See [Worlds privacy contract](docs/worlds/W2-5-PRIVACY-REALTIME-ABUSE-CONTRACT.md). [World Fusion #1198](https://github.com/ValentinGanchevA1/general/pull/1198) remains a draft with isolated Android QA and physical acceptance outstanding; do not describe it as a shipped production feature.

## Non-goals (explicit)

- Anonymous-only social (verification ladder is core).
- Global cold-start feed (map + viewport is the primary surface).
- Microservices / Kafka / GraphQL before load justifies them.
- Treating a bundled renderer/provider SDK, green simulator smoke, merged canary workflow, or remote-policy code as production activation without real rollout evidence.
- iOS App Store launch before Android closed testing proves the core loop; cross-platform technical rollouts such as MapLibre activation still require appropriate runtime/device evidence.
- Group precise live-location share (remains DM-only by design).

## Success metrics (α)

- D1 / D7 retention on verified users.
- Waves → chat conversion.
- Listings with ≥1 offer within 48h.
- Zero tolerance for unblocked harassment paths (blocks + strikes).

See `docs/STATUS_CURRENT.md` for engineering truth, migration baseline and current release gates.
