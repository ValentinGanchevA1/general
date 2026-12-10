# NEXUS Release First — Phase II.3: semantic reconciliation and offline preflight

**2026-12-07 · REVIEW ONLY · STG-05 BLOCKED · PRODUCTION NO-GO**

Scope authorized: read-only source audit, reconciliation proposal, documentation on #1263. No merge/close/deploy/remote SQL/credentials/migration edits or renames/rebase/runtime source changes/gate bypass. This document proposes future work only.

## 1. Pinned evidence and audit limits

- C2 #1228: `6d0ac08a333c5794ccc251da12edec190a434cc9`; actual target d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b; Draft/dirty.
- Master: `866b15ea736e6472f620be82ec02c174ad745e8a`; #1243: `4981fb18d435c7032d15e01efcfe0814ce5078f2` (Draft, validation only).
- Master common ancestor `c7e0d161f83b931ab573d4eb9832081cc180f447`; integration common ancestor `d2e13b7a114ab4ff9ea2468cd045b12dcfaf5c44`.
- Phase II.2 document head `394db0efd3222fca07cca6e407d1eba32110c5e9`: 15 successful, 2 skipped, zero failed/pending checks; Sonar 0 findings/hotspots. [Checks](https://github.com/ValentinGanchevA1/general/pull/1263/checks).
- 33 C2/master and 34 C2/#1243 BOTH_DIFFER paths; 54 unique paths (13 overlap). Four raw compare responses retrieved against pinned ancestors, 128/134 complete side patches by added/deleted line count, 606 returned hunk headers. Six C2/master side patches unavailable despite differing object IDs; full C2 and ancestor source fetched and observed unequal for all six (useSocket.ts, store/index.ts, two QA docs, shared events.ts and index.ts). Direct content retrieval does not repair API discrepancy or prove exact semantic equivalence.
- The per-file plan uses retrieved patches, focused source inspection and the Phase II.2 tree matrix. Hunk index is traceability, not an assertion that every hunk has been manually or independently approved. No local Git merge simulation, combined code or execution tests performed. All proposed dispositions require implementation review. No new managed evidence.

## 2. Critical compatibility findings

**SEC-ACL-01 (P0 BLOCKED):** [INF-09C privileged contract](https://github.com/ValentinGanchevA1/general/blob/4981fb18d435c7032d15e01efcfe0814ce5078f2/apps/backend/scripts/qa-inf-09c-privileged.cjs) lines 7–15 grants the deletion worker direct users SELECT/UPDATE/DELETE, conversations SELECT/UPDATE/DELETE, waves, verification, analytics and outbox permissions. [C2 workerMetadataSql](https://github.com/ValentinGanchevA1/general/blob/6d0ac08a333c5794ccc251da12edec190a434cc9/apps/backend/src/config/staging-runtime-attestation-workers.ts#L64-L106) explicitly rejects any public table/column/sequence privileges and unrelated routine EXECUTE, role memberships and schema CREATE, and requires TLS, restricted owner and exact function/search_path. [C2 gate 2.3D](https://github.com/ValentinGanchevA1/general/blob/6d0ac08a333c5794ccc251da12edec190a434cc9/apps/backend/scripts/qa-gate-2-3d-http.cjs#L30-L64) asserts ten direct denials. Unioning old INF worker grants fails strict attestation. Proposal: retain C2 function-only login; move only reviewed necessary relation privileges to restricted NOLOGIN owner; rework INF deletion contract to assert denial and permitted capability, preserving separate moderation/analytics contracts and 371→342/29 runtime overlay checks, normalization/rollback/reapply. New final ACL matrix and owner privilege review required; no grant execution or old evidence rewritten.

**MIG-0080 (P0 BLOCKED):** retain both complementary SQL purposes; exact naming and execution provenance unresolved. See [Phase II.2](./NEXUS_RELEASE_FIRST_PHASE_II_2_RECONCILIATION_2026-12-07.md). No source SQL rename, ledger alias or new manifest authorized. If provenance permits, a later separately approved unique 75-file candidate is possible, not currently implemented. Historical production 0077 mismatch remains separate.

**SEC-SESSION-01 (P0 OPEN):** C2 uses getSessionGeneration while master/#1243 uses getGeneration and generation-aware rotation/clear. Realtime/shared credential snapshot representations and refreshSocketSession recovery differ. Combine one canonical token generation and server-owned sessionEpoch contract, preserve compare-and-swap rotate/clear, sync external store fence, authenticated subject/epoch checks before and after admission, per-recipient delivery, bounded recovery and fail-closed DB/Redis failure. No dual counters, stale token retry under new identity or broad admin room fanout.

**SEC-PRIVACY-01 (P0 OPEN):** preserve C2 live authorization after snapshot/cache/presence and local precise location delivery, master Dating dual gate, finite expiry check, terminal event identity, and C2 account switch/late response cancellation. #1243 adds Number.isFinite expiry and synchronous peer lease getter; do not regress to stale snapshot. Test same-session refresh and replacement separately.

## 3. Master release guard baseline

- [Android release workflow](https://github.com/ValentinGanchevA1/general/blob/866b15ea736e6472f620be82ec02c174ad745e8a/.github/workflows/android-release.yml) explicitly manual master signing, sign_release=true, owner enablement variable, android-release-signing environment; publish input, production legal URL check using approved Terms version/hash, frozen lockfile, AAB permission/signature checks. Retain master workflow and related one-sided guards; #1258 signing work remains independently held for its own acceptance. No secret values read, no dispatch.
- [Dating gate](https://github.com/ValentinGanchevA1/general/blob/866b15ea736e6472f620be82ec02c174ad745e8a/apps/backend/src/modules/dating/dating-feature.ts) needs BOTH NEXUS_DATING_ENABLED and NEXUS_DATING_RC1_APPROVED true; master/C2/#1243 UsersService observed gated writes. Preserve first-release OFF and no DB work for disabled discovery. No flag changes.
- [JWT guard](https://github.com/ValentinGanchevA1/general/blob/866b15ea736e6472f620be82ec02c174ad745e8a/apps/backend/src/modules/auth/jwt-auth.guard.ts) checks adult eligibility unless explicit reviewed decorator; preserve adult gate independently of epoch and Terms, age unknown/underage fail closed where required.
- [Master UGC guard](https://github.com/ValentinGanchevA1/general/blob/866b15ea736e6472f620be82ec02c174ad745e8a/apps/backend/src/modules/auth/ugc-terms-acceptance.guard.ts) permits strict decorated privacy reduction, otherwise hash-bound current acceptance. [C2 Terms service](https://github.com/ValentinGanchevA1/general/blob/6d0ac08a333c5794ccc251da12edec190a434cc9/apps/backend/src/modules/auth/ugc-terms-acceptance.service.ts#L88-L127) adds type-safe hash check and assertCurrentAcceptance; DTO shared type/explicit true/regex observed on both candidates, authenticated bootstrap controller observed on C2. Preserve distinct legacy consent, correct subject, version/hash, wrong hash and idempotency; ensure HTTP/WS creation protected, stop live location/privacy reduction/account deletion not blocked by UGC consent. Guard source is not proof every endpoint or deployed flag is correct.

## 4. Per-file reconciliation plan (54 unique paths)

M = master common ancestor; I = integration common ancestor. Counts are individual API side patches, not conflicts. Every row is PROPOSED / not implemented; no blanket ours/theirs. Prioritize security invariants, then tests and documentation, keep one-sided master release guards.

| Path | Diff evidence | Required reconciliation and acceptance |
| --- | --- | --- |
| `.github/workflows/staging-role-rehearsal.yml` | I:C2: 5h (+38/-4); I:#1243: 4h (+61/-4) | Combine C2 attestation/TLS/pool coverage and INF-09B/C/10 path triggers, tests and privilege rehearsal; keep disposable guards, exact independent manifests, pinned actions and no remote credentials. Test both suites and all migration transitions. |
| `apps/backend/scripts/qa-gate-2-3c-manifest.json` | I:C2: 1h (+4/-0); I:#1243: 1h (+4/-0) | Keep reviewed 73-file common prefix and separate historic 74-file manifests. After approved numbering, define new exact 75-file manifest and reconcile relation/ACL rules; no old evidence replacement. |
| `apps/backend/scripts/qa-gate-2-3c-runtime.cjs` | I:C2: 3h (+4/-2); I:#1243: 10h (+123/-21) | Retain INF function/trigger identity and privilege checks plus C2 capability assertions; replace mutually exclusive 0080 assertions only in future approved combined manifest. Assert byte integrity, owner/ACL/OID/trigger invariants. |
| `apps/backend/scripts/qa-gate-2-3d-http.cjs` | I:C2: 2h (+57/-9); I:#1243: 2h (+16/-12) | Do not union legacy direct deletion grants with capability grants. Preserve C2 NOLOGIN owner and 10 negative operations; preserve INF runtime overlay, moderation/analytics isolation and linked-wave/concurrent deletion scenarios; run both independently with new contract. |
| `apps/backend/scripts/qa-staging-outbox-upgrade.cjs` | I:C2: 3h (+6/-5); I:#1243: 6h (+100/-6) | Explicit sequence rather than slice assumptions: keep outbox/Terms, both approved new migration stages, individual rollback/tracker timestamps, restore/replay and INF-10 five-function postconditions; verify atomic deletion after final state. |
| `apps/backend/scripts/qa-staging-role-rehearsal.cjs` | I:C2: 3h (+8/-2); I:#1243: 5h (+222/-2) | Integrate INF role overlay round-trip and privileged rehearsal with C2 cleanup recovery and evidence validator; enforce loopback disposable and exact identities; keep historical gates separate. |
| `apps/backend/scripts/staging-logical-archive.test.cjs` | I:C2: 1h (+3/-2); I:#1243: 2h (+7/-2) | Preserve refusal of newer capture manifest and old 72-file fixture/71 baseline. Verify approved future combined input independently, not as remote archive authorization; test altered name/hash and wrong capture baseline. |
| `apps/backend/src/modules/auth/auth.module.ts` | M:C2: 2h (+8/-3); M:master: 2h (+3/-2) | Retain Terms service, bootstrap controller and exports, session revocation/presence notifier DI; verify no circular modules, authenticated bootstrap and all guarded endpoints. |
| `apps/backend/src/modules/auth/dto.ts` | M:C2: 2h (+15/-2); M:master: 2h (+15/-1); I:C2: 2h (+15/-2); I:#1243: 2h (+16/-2) | Keep shared AcceptUgcTermsRequest, @Equals(true), string/version regex and 64 hex hash; observed C2/INF difference includes blank line; test false/missing/non-string values and extra fields. |
| `apps/backend/src/modules/auth/ugc-terms-acceptance.guard.spec.ts` | M:C2: 1h (+126/-0); M:master: 1h (+55/-0) | Union privacy-reduction whitelist tests, authenticated missing/incorrect hash, failed lookup and guard deny; allow only strict privacy reduction, not mixed content. |
| `apps/backend/src/modules/auth/ugc-terms-acceptance.service.spec.ts` | M:C2: 1h (+134/-0); M:master: 1h (+119/-0) | Preserve explicit true, version/hash matching, insert idempotency, same-version hash mismatch and malformed request denial; test no legacy consent synthesis. |
| `apps/backend/src/modules/auth/ugc-terms-acceptance.service.ts` | M:C2: 1h (+127/-0); M:master: 1h (+114/-0) | Retain explicit acceptance and type-safe hash check, current exact version/hash and C2 assertCurrentAcceptance; preserve fail-closed lookup and idempotent insert; same-version changed hash must not silently overwrite consent. |
| `apps/backend/src/modules/auth/ugc-terms.controller.spec.ts` | I:C2: 1h (+25/-0); I:#1243: 1h (+28/-0) | Keep authenticated-subject binding and strict DTO rejection including malformed/extra request properties; ensure bootstrap reachable without UGC acceptance while adult rules still apply. |
| `apps/backend/src/modules/discovery/discovery-entity-resolver.service.spec.ts` | M:C2: 6h (+55/-0); M:master: 2h (+12/-0) | Union master dual Dating flag denial with C2 live viewer/owner, bilateral block, post-presence reauthorization and outage tests; deny before DB for disabled Dating. |
| `apps/backend/src/modules/discovery/discovery-entity-resolver.service.ts` | M:C2: 6h (+41/-11); M:master: 2h (+2/-0) | Keep master Dating feature gate and C2 current viewer/subject/owner visibility, deletion and final authorization after presence; verify no stale location leakage. |
| `apps/backend/src/modules/discovery/discovery.service.spec.ts` | M:C2: 11h (+132/-7); M:master: 4h (+34/-0); I:C2: 6h (+55/-3); I:#1243: 7h (+81/-3) | Combine Dating OFF-before-DB and finite last-seen tests with snapshot token/key, post-cache authorization, malformed and stale snapshot, hidden/deleted/block scenarios; check cache outage. |
| `apps/backend/src/modules/discovery/discovery.service.ts` | M:C2: 20h (+96/-80); M:master: 3h (+3/-1) | Preserve master dual flag handling and C2 viewer-bound snapshot token pattern, live authorization after cache/presence, privacy filter on candidate/hydration; no cache-only grant. |
| `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.socket-integration.spec.ts` | I:C2: 4h (+14/-4); I:#1243: 4h (+7/-8) | Preserve actual two-node Redis missed-hint test, renewed sessions, local-only reauthorization and deterministic cleanup; do not skip silently. |
| `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.spec.ts` | M:C2: 1h (+252/-80); M:master: 4h (+84/-27) | Union non-admin/stale epoch/lookup outage, pre-join and post-join credential checks, local-only authorized delivery, missed-hint and lifecycle cases. |
| `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.ts` | M:C2: 1h (+207/-40); M:master: 3h (+62/-15) | Use canonical bound sessionEpoch helpers, pre/post-room authorization, current admin allowlist and per-delivery reauthorization; preserve C2 missed-hint sweep, disconnect on DB failure; no broad admins-room sensitive broadcast. |
| `apps/backend/src/modules/listings/listings.controller.ts` | M:C2: 6h (+6/-0); M:master: 5h (+5/-0) | Retain UGC guard on union of mutation handlers, JWT/adult guard and existing privacy/ownership protections; check exact decorator targets and no read/delete unintended lockout. |
| `apps/backend/src/modules/users/account-deletion-worker.ts` | I:C2: 3h (+138/-25); I:#1243: 1h (+1/-1) | Keep C2 strict recognized-staging configuration, separate bound connection, TLS/effective ACL per checkout, no fallback after binding/required worker, atomic function result mapping. Reject INF direct-DML worker contract; test drift/reconnect/operation uncertainty. |
| `apps/backend/src/modules/users/users.controller.ts` | M:C2: 12h (+24/-1); M:master: 8h (+10/-0) | Retain auth/age/UGC mutation decorators, privacy-reduction path and account-deletion challenge inputs/identity; test wrong actor, challenge replay, deletion accessible without fresh UGC consent as policy requires. |
| `apps/backend/src/modules/users/users.module.ts` | M:C2: 2h (+5/-1); M:master: 1h (+3/-1) | Retain master Terms dependencies and C2 deletion challenge/worker/cleanup wiring; test full module construction and fail-closed missing worker. |
| `apps/backend/src/modules/users/users.service.spec.ts` | M:C2: 12h (+319/-6); M:master: 2h (+26/-1); I:C2: 2h (+104/-0); I:#1243: 1h (+1/-1) | Keep master Dating OFF profile update checks, C2 public-profile and age/visibility tests, challenge/credential binding, worker fallback rejection, runtime isolation negative cases; union rather than replace. |
| `apps/backend/src/modules/users/users.service.ts` | M:C2: 11h (+95/-53); M:master: 2h (+10/-7) | Preserve master credential re-read under lock via atomic capability/legacy guarded path, C2 challenge consume and cleanup, master dual Dating gating and age/visibility SQL; verify no required-worker bypass and no partial deletion. |
| `apps/backend/src/qa-gate-2-3d.integration.spec.ts` | I:C2: 1h (+4/-1); I:#1243: 14h (+305/-24) | Retain rollback after enqueue/cascades, live account guard, linked waves and independent session concurrent deletion both lock orders; adapt expectations to function-only worker, no weakening. |
| `apps/backend/src/realtime/realtime-adult-revocation.spec.ts` | M:C2: 3h (+9/-4); M:master: 1h (+6/-4) | Retain session epoch sweep even when adult flag off, age sweep only under explicit policy; verify timers shutdown and stale adult removal. |
| `apps/backend/src/realtime/realtime-age-handshake.spec.ts` | M:C2: 5h (+49/-14); M:master: 3h (+31/-7) | Union stale epoch regardless of age flag, missing DOB/DB outage, post-room-join revocation; no unauthorized room admission. |
| `apps/backend/src/realtime/realtime-session-revocation.spec.ts` | I:C2: 5h (+75/-6); I:#1243: 10h (+45/-15) | Canonical sessionEpoch fixtures, expiry after authorized snapshot, lookup outage and stale peer delivery denial, renewed session preservation. |
| `apps/backend/src/realtime/realtime.gateway.socket-integration.spec.ts` | M:C2: 8h (+885/-221); M:master: 5h (+77/-3); I:C2: 15h (+209/-15); I:#1243: 17h (+205/-15) | Combine both actual Redis suites and Terms missing/unavailable denial with stop-location escape; preserve missed hints, epoch renewal, local precise delivery and cross-node block tests; validate fixture SQL and avoid skipped tests. |
| `apps/backend/src/realtime/realtime.gateway.ts` | M:C2: 17h (+387/-78); M:master: 15h (+138/-37); I:C2: 13h (+65/-15); I:#1243: 13h (+88/-27) | Use shared server-owned epoch snapshot, verify before and after admission and inbound mutations, local per-recipient authorization after lookup, Redis failure fence; enforce Terms for content but allow stop/revocation/privacy reductions; retain adult sweep and bounded missed-hint recovery. |
| `apps/backend/src/realtime/realtime.socketio-location-revocation.integration.spec.ts` | M:C2: 2h (+19/-4); M:master: 1h (+10/-5) | Retain real PostgreSQL/Redis two-node committed block and stop/revocation test, correct epoch fixture and local precision; verify expiry and reconnect denial. |
| `apps/backend/src/realtime/redis-io.adapter.ts` | M:C2: 5h (+98/-16); M:master: 5h (+81/-16) | Combine common fail-closed startup/readiness with C2 transport rejection/active eviction and no broadcast during outage; preserve cleanup, reconnect, no local fallback on unsafe topology. |
| `apps/backend/src/realtime/ws-jwt.guard.spec.ts` | M:C2: 3h (+58/-5); M:master: 4h (+30/-3) | Union current epoch on every inbound event, legacy epoch-zero semantics, DB outage before eligibility, age missing/revoked; assert disconnect and no mutation. |
| `apps/mobile/src/api/client.spec.ts` | M:C2: 3h (+14/-1); M:master: 5h (+47/-1); I:C2: 3h (+14/-1); I:#1243: 6h (+81/-3) | Unify session-generation test fixture; cover stale refresh/clear, single-flight recovery, concurrent account replacement, explicit generation request and stale retry rejection. |
| `apps/mobile/src/api/client.ts` | M:C2: 3h (+30/-10); M:master: 4h (+70/-36); I:C2: 3h (+30/-10); I:#1243: 5h (+73/-36) | Prefer master/#1243 generation-aware rotateIfCurrent/clearIfCurrent and bounded refreshSocketSession; preserve explicit SessionRequestConfig C2 fences, no stale request/retry attaching new user token. One canonical generation contract. |
| `apps/mobile/src/api/tokenStore.spec.ts` | M:C2: 1h (+16/-0); M:master: 1h (+48/-0); I:C2: 1h (+16/-0); I:#1243: 1h (+64/-0) | Union stale rotate/clear, serialized persistence/hydration, session subscribers replacement/clear but not refresh; check no old token survives account change. |
| `apps/mobile/src/api/tokenStore.ts` | M:C2: 2h (+20/-1); M:master: 3h (+33/-5); I:C2: 2h (+20/-1); I:#1243: 3h (+48/-5) | Retain serialized keychain persistence, generation compare-and-swap rotate/clear and subscribers; one generation getter (getGeneration or compatibility alias with identical value); no dual counters. |
| `apps/mobile/src/features/auth/authSlice.ts` | I:C2: 13h (+50/-21); I:#1243: 12h (+51/-22) | Keep committed generation metadata and compare token-store generation at async fulfillment; reject stale login/bootstrap/logout and prevent old-user Redux commit. |
| `apps/mobile/src/features/chat/useLiveLocationShare.ts` | I:C2: 8h (+12/-12); I:#1243: 10h (+17/-16) | Keep owned vs peer lease separation, terminal session identity and live getCurrentSession check before reading coordinates; no stale peer snapshot after expiry or account switch. |
| `apps/mobile/src/features/chat/usePeerLocationLease.spec.tsx` | I:C2: 4h (+61/-0); I:#1243: 1h (+10/-0) | Union invalid/NaN expiry, malformed terminal date, matching vs other session event, no owner session and stale coordinates; fake clock and session change. |
| `apps/mobile/src/features/chat/usePeerLocationLease.ts` | I:C2: 1h (+2/-2); I:#1243: 3h (+4/-2) | Prefer Number.isFinite expiry, active/session/subject validation and synchronous current lease getter; retain terminal-event matching and no stale location render. |
| `apps/mobile/src/features/discovery/useDiscovery.spec.tsx` | I:C2: 5h (+230/-4); I:#1243: 5h (+210/-4) | Union request key canonical kind ordering, account replacement before response, stale render rejection, neutral cache and reconnect/refresh cases. |
| `apps/mobile/src/features/discovery/useDiscovery.ts` | I:C2: 16h (+103/-44); I:#1243: 16h (+107/-45) | Combine committed Redux identity/generation and useSyncExternalStore token generation fence with C2 abort/request sequencing; preserve manual filters and stable request key; hide old snapshot before effects. |
| `apps/mobile/src/lib/pushNotifications.spec.ts` | I:C2: 1h (+103/-0); I:#1243: 1h (+103/-0) | Retain both equivalent lifecycle test intent and adapt canonical generation mock; native token result from prior account discarded, unregister/register ordering. |
| `apps/mobile/src/lib/pushNotifications.ts` | I:C2: 11h (+72/-31); I:#1243: 11h (+72/-31) | Keep per-generation registration state, explicit API generation, stopped generation, cancellation and logout cleanup; use canonical getter; test account switch during native token fetch. |
| `apps/mobile/src/realtime/useSocket.session.spec.tsx` | I:C2: 1h (+185/-0); I:#1243: 1h (+124/-0) | Union C2 larger transport regression set with #1243 canonical generation and refresh recovery cases; old token read/ack/event must not cross session. |
| `apps/mobile/src/realtime/useSocket.ts` | M:C2: unavailable; M:master: 1h (+32/-2); I:C2: 17h (+113/-87); I:#1243: 20h (+142/-59) | Keep master bounded refreshSocketSession on rejection, integration useSyncExternalStore fence and C2 generation-bound shared socket/ack/reducer behavior. Raw C2/master diff omitted; direct source and integration-relative patch required, no blanket replacement. |
| `apps/mobile/src/store/index.ts` | M:C2: unavailable; M:master: 2h (+2/-0) | Retain master termsAcceptance reducer and C2 auth/session store wiring. Raw C2/master diff omitted; direct source comparison pending exact hunk disposition; test state reset and Terms flow. |
| `docs/qa/NEXUS_ACCOUNT_DELETION_SECURITY_GATE.md` | M:C2: unavailable; M:master: 1h (+4/-0); I:C2: 2h (+5/-1); I:#1243: 1h (+4/-0) | Preserve master locked credential evidence and C2 disposable capability status separately; never convert either into managed acceptance. Raw C2/master diff omitted; review direct source. |
| `docs/qa/NEXUS_STAGING_RUNTIME_PRIVILEGE_EXTENSION.md` | M:C2: unavailable; M:master: 1h (+4/-0); I:C2: 2h (+5/-1); I:#1243: 1h (+4/-0) | Preserve historical pinned matrix and operator uncertainty; document stricter function-only deletion transition and INF overlay as distinct evidence. Raw C2/master diff omitted; no executable grants. |
| `packages/shared/src/events.ts` | M:C2: unavailable; M:master: 1h (+2/-0); I:C2: 2h (+2/-2); I:#1243: 3h (+4/-5) | Use one canonical server-owned sessionEpoch snapshot typed contract; preserve C2 privacy-safe event shapes and master exports. Raw C2/master diff omitted; compare complete source, do not accept client-supplied epoch. |
| `packages/shared/src/index.ts` | M:C2: unavailable; M:master: 1h (+1/-0) | Preserve master ugc-terms exports and C2 shared contracts without duplicate exports. Raw C2/master diff omitted; verify package consumers and build. |

## 5. Offline acceptance matrix (NOT RUN; separate implementation authorization)

| ID | Test | Required outcome |
| --- | --- | --- |
| OFF-01 | Pinned refs, local git merge-base/is-ancestor and merge-tree simulation | Independently explain dirty metadata; record conflicting paths/hunks; no remote refs or actual merge |
| OFF-02 | Migration provenance and unique prefixes | Both purposes retained; selected names separately approved; duplicate/unknown paths rejected, all shared bytes unchanged, historic 71/72/73/74 evidence preserved |
| OFF-03 | Fresh isolated PG17/PostGIS bootstrap | Exact approved 75-file manifest if selected; extensions, ownership, schema/ACL/trigger postconditions; no provider credentials |
| OFF-04 | Upgrade from 71 and 73 reviewed baselines | Explicit sequence, each new stage verified, previous tracker timestamps intact; no synthetic history stamping |
| OFF-05 | Fault injection at each new migration DDL/tracker boundary | Atomic rollback, existing account/relations intact, retry/rerun and isolated restore/replay verified |
| OFF-06 | Historic archive and production guard negative tests | Unknown ledger/duplicate prefix/tampered hash/manifest fail closed; historical capture refusal remains; #1261 distinct 85-name production gate |
| OFF-07 | INF-10 five functions/four triggers | Fixed paths, owner/ACL/OID/attributes and bindings retained; function behaviors tested after upgrade and rollback |
| OFF-08 | INF-09B/C final runtime overlay | Reviewed 371→342 direct grants, 29 revocations and normalized four snapshots on matching historical schema; if candidate expands contract, review new matrix rather than reuse counts blindly; non-runtime grants preserved |
| OFF-09 | Deletion role/owner/capability | Direct worker DML/DDL/SET ROLE/other routine denied, owner restricted NOLOGIN, expected EXECUTE only, no API/public/anon/authenticated/service-role leakage |
| OFF-10 | Deletion challenge/atomicity/outbox | Wrong/expired/replayed/changing credentials denied; independent sessions and both lock orders, rollback after cascades, live-subject guard, durable recovery, no partial deletion |
| OFF-11 | Runtime pools & TLS/ACL drift | Distinct identities/credentials, approved endpoint, client/server TLS, pool reuse/reconnect, drift denial before operation, bound config and no required-worker fallback |
| OFF-12 | Moderation/analytics and cleanup separation | Independent restricted logins and effective privileges, no cross-role access, cleanup only claim/finish/reap; preserve provider-disabled synthetic isolation |
| OFF-13 | HTTP/WS auth, age, Terms and Dating | Stale epoch/unknown DOB/underage/outage rejected, hash-bound explicit consent, privacy reduction/stop allowed, Dating OFF with either flag false, no unauthorized mutation |
| OFF-14 | Redis/realtime/privacy | Startup failure/partition/eviction/reconnect, missed hints, bounded sweep, local authorized delivery, block both directions, no stale precise location |
| OFF-15 | Mobile session fencing | Account change during refresh/login/ack/location/discovery/push, stale rotate/clear rejected, single generation and same-session refresh, no old identity exposure |
| OFF-16 | Release regression | Master signing/legal workflow guards unchanged, credential-free Android build and full mobile/backend/web CI, no publishing or signing dispatch |
| OFF-17 | Exact-head evidence | All applicable checks successful, individual Sonar findings reviewed, actual scanner LCOV import verified; compare against original pinned evidence, no global exclusions |

## 6. Updated blocker matrix

INT-01 C2 exact-head historical CI PASS; INT-02 independent local Git/dirty metadata BLOCKED; INT-03 semantic review/preflight proposal prepared, six API diff gaps and final hunk-level human dispositions OPEN; MIG-01 common bytes PASS; MIG-02 0080 provenance/naming BLOCKED; SEC-ACL-01 direct worker vs function-only contract BLOCKED; SEC-SESSION-01/SEC-PRIVACY-01 OPEN until unified regressions; SEC-01 original disposable evidence PASS at individual heads only; SEC-02 Sonar disposition OPEN, SEC-03 scanner import OPEN. Master release guard preservation is a requirement, not integrated candidate acceptance. Managed target/worker/Redis isolation, recovery, real provider and connected physical-device QA still UNVERIFIED/OPEN. STG-05 NO-GO and production NO-GO; MANY WORLDS FROZEN.

Next: review this docs exact head; separately approve offline reconciliation implementation only after migration execution provenance decision and independent Git access. No remote SQL or credentials in this phase.

## Appendix — API hunk index (read-only traceability)

All available side-diff hunk coordinates are reproduced below, stripped of source content. Six API omissions are explicit. This index does not establish semantic approval or actual Git conflicts.

### `.github/workflows/staging-role-rehearsal.yml`

- I:C2: `@@ -19,6 +19,8 @@`, `@@ -57,6 +59,17 @@`, `@@ -122,13 +135,15 @@`, `@@ -138,8 +153,25 @@`, `@@ -151,12 +183,14 @@`
- I:#1243: `@@ -17,6 +17,14 @@`, `@@ -101,6 +109,17 @@`, `@@ -122,24 +141,30 @@`, `@@ -151,17 +176,49 @@`

### `apps/backend/scripts/qa-gate-2-3c-manifest.json`

- I:C2: `@@ -294,6 +294,10 @@`
- I:#1243: `@@ -294,6 +294,10 @@`

### `apps/backend/scripts/qa-gate-2-3c-runtime.cjs`

- I:C2: `@@ -22,7 +22,7 @@`, `@@ -36,6 +36,8 @@`, `@@ -327,7 +329,7 @@`
- I:#1243: `@@ -9,9 +9,13 @@`, `@@ -22,7 +26,7 @@`, `@@ -36,6 +40,8 @@`, `@@ -79,7 +85,7 @@`, `@@ -89,11 +95,17 @@`, `@@ -103,16 +115,18 @@`, `@@ -246,7 +260,7 @@`, `@@ -270,6 +284,67 @@`, `@@ -283,6 +358,32 @@`, `@@ -321,19 +422,20 @@`

### `apps/backend/scripts/qa-gate-2-3d-http.cjs`

- I:C2: `@@ -14,14 +14,60 @@`, `@@ -77,6 +123,8 @@`
- I:#1243: `@@ -3,6 +3,8 @@`, `@@ -48,35 +50,37 @@`

### `apps/backend/scripts/qa-staging-outbox-upgrade.cjs`

- I:C2: `@@ -10,6 +10,7 @@`, `@@ -62,7 +63,7 @@`, `@@ -79,10 +80,10 @@`
- I:#1243: `@@ -10,6 +10,7 @@`, `@@ -31,6 +32,94 @@`, `@@ -59,11 +148,15 @@`, `@@ -79,10 +172,10 @@`, `@@ -134,7 +227,7 @@`, `@@ -156,6 +249,7 @@`

### `apps/backend/scripts/qa-staging-role-rehearsal.cjs`

- I:C2: `@@ -16,6 +16,7 @@`, `@@ -229,17 +230,18 @@`, `@@ -254,6 +256,10 @@`
- I:#1243: `@@ -13,9 +13,10 @@`, `@@ -67,7 +68,7 @@`, `@@ -96,6 +97,7 @@`, `@@ -186,6 +188,213 @@`, `@@ -235,6 +444,17 @@`

### `apps/backend/scripts/staging-logical-archive.test.cjs`

- I:C2: `@@ -65,10 +65,11 @@`
- I:#1243: `@@ -2,6 +2,7 @@`, `@@ -65,10 +66,14 @@`

### `apps/backend/src/modules/auth/auth.module.ts`

- M:C2: `@@ -3,12 +3,17 @@`, `@@ -20,8 +25,8 @@`
- M:master: `@@ -9,6 +9,7 @@`, `@@ -20,8 +21,8 @@`

### `apps/backend/src/modules/auth/dto.ts`

- M:C2: `@@ -1,5 +1,5 @@`, `@@ -69,3 +69,16 @@`
- M:master: `@@ -1,5 +1,5 @@`, `@@ -69,3 +69,17 @@`
- I:C2: `@@ -1,5 +1,5 @@`, `@@ -69,3 +69,16 @@`
- I:#1243: `@@ -1,5 +1,5 @@`, `@@ -69,3 +69,17 @@`

### `apps/backend/src/modules/auth/ugc-terms-acceptance.guard.spec.ts`

- M:C2: `@@ -0,0 +1,126 @@`
- M:master: `@@ -0,0 +1,55 @@`

### `apps/backend/src/modules/auth/ugc-terms-acceptance.service.spec.ts`

- M:C2: `@@ -0,0 +1,134 @@`
- M:master: `@@ -0,0 +1,119 @@`

### `apps/backend/src/modules/auth/ugc-terms-acceptance.service.ts`

- M:C2: `@@ -0,0 +1,127 @@`
- M:master: `@@ -0,0 +1,114 @@`

### `apps/backend/src/modules/auth/ugc-terms.controller.spec.ts`

- I:C2: `@@ -0,0 +1,25 @@`
- I:#1243: `@@ -0,0 +1,28 @@`

### `apps/backend/src/modules/discovery/discovery-entity-resolver.service.spec.ts`

- M:C2: `@@ -19,7 +19,11 @@`, `@@ -49,6 +53,8 @@`, `@@ -121,6 +127,14 @@`, `@@ -178,6 +192,11 @@`, `@@ -200,6 +219,37 @@`, `@@ -210,6 +260,11 @@`
- M:master: `@@ -19,7 +19,11 @@`, `@@ -161,6 +165,14 @@`

### `apps/backend/src/modules/discovery/discovery-entity-resolver.service.ts`

- M:C2: `@@ -1,3 +1,4 @@`, `@@ -20,6 +21,8 @@`, `@@ -80,6 +83,7 @@`, `@@ -122,22 +126,41 @@`, `@@ -148,7 +171,7 @@`, `@@ -211,17 +234,24 @@`
- M:master: `@@ -11,6 +11,7 @@`, `@@ -80,6 +81,7 @@`

### `apps/backend/src/modules/discovery/discovery.service.spec.ts`

- M:C2: `@@ -1,3 +1,4 @@`, `@@ -48,7 +49,11 @@`, `@@ -70,7 +75,7 @@`, `@@ -80,6 +85,14 @@`, `@@ -176,6 +189,42 @@`, `@@ -189,9 +238,12 @@`, `@@ -242,7 +294,8 @@`, `@@ -261,9 +314,54 @@`, `@@ -279,6 +377,33 @@`, `@@ -322,7 +447,7 @@`, `@@ -451,7 +576,7 @@`
- M:master: `@@ -1,3 +1,4 @@`, `@@ -48,7 +49,11 @@`, `@@ -80,6 +85,12 @@`, `@@ -476,6 +487,29 @@`
- I:C2: `@@ -1,3 +1,4 @@`, `@@ -48,7 +49,11 @@`, `@@ -70,7 +75,7 @@`, `@@ -80,6 +85,14 @@`, `@@ -176,6 +189,42 @@`, `@@ -189,9 +238,12 @@`
- I:#1243: `@@ -1,3 +1,4 @@`, `@@ -48,7 +49,11 @@`, `@@ -70,7 +75,7 @@`, `@@ -80,6 +85,14 @@`, `@@ -176,6 +189,42 @@`, `@@ -189,9 +238,12 @@`, `@@ -549,6 +601,32 @@`

### `apps/backend/src/modules/discovery/discovery.service.ts`

- M:C2: `@@ -1,3 +1,4 @@`, `@@ -42,6 +43,8 @@`, `@@ -77,7 +80,9 @@`, `@@ -90,6 +95,7 @@`, `@@ -112,6 +118,7 @@`, `@@ -222,6 +229,9 @@`, `@@ -249,7 +259,7 @@`, `@@ -260,15 +270,13 @@`, `@@ -293,17 +301,27 @@`, `@@ -324,16 +342,27 @@`, `@@ -388,16 +417,27 @@`, `@@ -428,27 +468,8 @@`, `@@ -462,7 +483,7 @@`, `@@ -501,43 +522,19 @@`, `@@ -580,7 +577,7 @@`, `@@ -589,12 +586,23 @@`, `@@ -603,6 +611,7 @@`, `@@ -667,11 +676,19 @@`, `@@ -775,9 +792,6 @@`, `@@ -913,6 +927,8 @@`
- M:master: `@@ -23,6 +23,7 @@`, `@@ -112,6 +113,7 @@`, `@@ -445,7 +447,7 @@`

### `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.socket-integration.spec.ts`

- I:C2: `@@ -4,7 +4,6 @@`, `@@ -14,6 +13,16 @@`, `@@ -108,9 +117,9 @@`, `@@ -135,6 +144,7 @@`
- I:#1243: `@@ -4,15 +4,14 @@`, `@@ -23,9 +22,9 @@`, `@@ -108,11 +107,11 @@`, `@@ -126,7 +125,7 @@`

### `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.spec.ts`

- M:C2: `@@ -1,106 +1,278 @@`
- M:master: `@@ -1,5 +1,6 @@`, `@@ -14,6 +15,8 @@`, `@@ -24,13 +27,15 @@`, `@@ -40,67 +45,119 @@`

### `apps/backend/src/modules/id-verification/gateways/id-verification.gateway.ts`

- M:C2: `@@ -1,73 +1,240 @@`
- M:master: `@@ -1,5 +1,7 @@`, `@@ -9,7 +11,9 @@`, `@@ -24,46 +28,89 @@`

### `apps/backend/src/modules/listings/listings.controller.ts`

- M:C2: `@@ -22,6 +22,7 @@`, `@@ -44,6 +45,7 @@`, `@@ -68,6 +70,7 @@`, `@@ -123,6 +126,7 @@`, `@@ -155,6 +159,7 @@`, `@@ -217,6 +222,7 @@`
- M:master: `@@ -22,6 +22,7 @@`, `@@ -44,6 +45,7 @@`, `@@ -68,6 +70,7 @@`, `@@ -155,6 +158,7 @@`, `@@ -217,6 +221,7 @@`

### `apps/backend/src/modules/users/account-deletion-worker.ts`

- I:C2: `@@ -1,9 +1,13 @@`, `@@ -52,60 +56,168 @@`, `@@ -114,6 +226,7 @@`
- I:#1243: `@@ -90,7 +90,7 @@`

### `apps/backend/src/modules/users/users.controller.ts`

- M:C2: `@@ -1,3 +1,4 @@`, `@@ -31,6 +32,7 @@`, `@@ -40,6 +42,8 @@`, `@@ -146,6 +150,8 @@`, `@@ -154,6 +160,7 @@`, `@@ -168,6 +175,8 @@`, `@@ -176,16 +185,25 @@`, `@@ -195,6 +213,7 @@`, `@@ -222,6 +241,7 @@`, `@@ -231,6 +251,7 @@`, `@@ -239,6 +260,7 @@`, `@@ -250,6 +272,7 @@`
- M:master: `@@ -40,6 +40,8 @@`, `@@ -168,6 +170,8 @@`, `@@ -186,6 +190,7 @@`, `@@ -195,6 +200,7 @@`, `@@ -222,6 +228,7 @@`, `@@ -231,6 +238,7 @@`, `@@ -239,6 +247,7 @@`, `@@ -250,6 +259,7 @@`

### `apps/backend/src/modules/users/users.module.ts`

- M:C2: `@@ -1,5 +1,9 @@`, `@@ -9,7 +13,7 @@`
- M:master: `@@ -7,9 +7,11 @@`

### `apps/backend/src/modules/users/users.service.spec.ts`

- M:C2: `@@ -1,10 +1,13 @@`, `@@ -263,7 +266,12 @@`, `@@ -286,6 +294,164 @@`, `@@ -477,6 +643,31 @@`, `@@ -486,6 +677,7 @@`, `@@ -495,6 +687,7 @@`, `@@ -514,6 +707,7 @@`, `@@ -528,27 +722,43 @@`, `@@ -557,7 +767,8 @@`, `@@ -570,7 +781,7 @@`, `@@ -585,7 +796,7 @@`, `@@ -634,3 +845,105 @@`
- M:master: `@@ -415,7 +415,7 @@`, `@@ -477,6 +477,31 @@`
- I:C2: `@@ -6,6 +6,8 @@`, `@@ -843,3 +845,105 @@`
- I:#1243: `@@ -579,7 +579,7 @@`

### `apps/backend/src/modules/users/users.service.ts`

- M:C2: `@@ -1,7 +1,13 @@`, `@@ -37,6 +43,7 @@`, `@@ -142,6 +149,12 @@`, `@@ -150,66 +163,41 @@`, `@@ -222,6 +210,35 @@`, `@@ -266,7 +283,7 @@`, `@@ -284,9 +301,18 @@`, `@@ -327,6 +353,14 @@`, `@@ -622,13 +656,15 @@`, `@@ -641,10 +677,13 @@`, `@@ -653,6 +692,9 @@`
- M:master: `@@ -9,6 +9,7 @@`, `@@ -622,13 +623,15 @@`

### `apps/backend/src/qa-gate-2-3d.integration.spec.ts`

- I:C2: `@@ -364,7 +364,10 @@`
- I:#1243: `@@ -14,9 +14,10 @@`, `@@ -34,7 +35,8 @@`, `@@ -83,17 +85,21 @@`, `@@ -110,6 +116,10 @@`, `@@ -118,24 +128,20 @@`, `@@ -182,6 +188,56 @@`, `@@ -234,6 +290,19 @@`, `@@ -243,6 +312,10 @@`, `@@ -254,6 +327,95 @@`, `@@ -304,7 +466,8 @@`, `@@ -313,14 +476,49 @@`, `@@ -368,6 +566,7 @@`, `@@ -393,12 +592,13 @@`, `@@ -418,6 +618,87 @@`

### `apps/backend/src/realtime/realtime-adult-revocation.spec.ts`

- M:C2: `@@ -27,11 +27,14 @@`, `@@ -115,13 +118,14 @@`, `@@ -134,9 +138,10 @@`
- M:master: `@@ -115,28 +115,30 @@`

### `apps/backend/src/realtime/realtime-age-handshake.spec.ts`

- M:C2: `@@ -7,6 +7,7 @@`, `@@ -24,9 +25,9 @@`, `@@ -37,6 +38,7 @@`, `@@ -53,7 +55,8 @@`, `@@ -66,41 +69,73 @@`
- M:master: `@@ -25,37 +25,41 @@`, `@@ -69,7 +73,7 @@`, `@@ -83,17 +87,37 @@`

### `apps/backend/src/realtime/realtime-session-revocation.spec.ts`

- I:C2: `@@ -108,13 +108,14 @@`, `@@ -194,6 +195,46 @@`, `@@ -313,6 +354,7 @@`, `@@ -325,13 +367,13 @@`, `@@ -457,10 +499,37 @@`
- I:#1243: `@@ -6,7 +6,7 @@`, `@@ -106,8 +106,7 @@`, `@@ -158,7 +157,7 @@`, `@@ -186,7 +185,7 @@`, `@@ -205,8 +204,8 @@`, `@@ -232,8 +231,8 @@`, `@@ -314,6 +313,7 @@`, `@@ -325,13 +325,13 @@`, `@@ -454,13 +454,43 @@`, `@@ -574,7 +604,7 @@`

### `apps/backend/src/realtime/realtime.gateway.socket-integration.spec.ts`

- M:C2: `@@ -2,14 +2,23 @@`, `@@ -22,220 +31,23 @@`, `@@ -249,17 +61,39 @@`, `@@ -274,6 +108,11 @@`, `@@ -292,6 +131,8 @@`, `@@ -302,43 +143,164 @@`, `@@ -386,8 +348,8 @@`, `@@ -526,8 +488,710 @@`
- M:master: `@@ -11,6 +11,7 @@`, `@@ -249,17 +250,27 @@`, `@@ -293,6 +304,7 @@`, `@@ -308,13 +320,13 @@`, `@@ -392,6 +404,68 @@`
- I:C2: `@@ -4,8 +4,9 @@`, `@@ -64,6 +65,8 @@`, `@@ -87,6 +90,10 @@`, `@@ -136,7 +143,7 @@`, `@@ -218,6 +225,82 @@`, `@@ -406,6 +489,54 @@`, `@@ -460,7 +591,7 @@`, `@@ -486,9 +617,9 @@`, `@@ -501,7 +632,7 @@`, `@@ -767,9 +898,9 @@`, `@@ -788,7 +919,7 @@`, `@@ -898,9 +1029,9 @@`, `@@ -922,7 +1053,7 @@`, `@@ -943,6 +1074,59 @@`, `@@ -989,6 +1173,16 @@`
- I:#1243: `@@ -4,7 +4,8 @@`, `@@ -19,6 +20,7 @@`, `@@ -48,6 +50,16 @@`, `@@ -64,6 +76,8 @@`, `@@ -87,6 +101,10 @@`, `@@ -127,6 +145,7 @@`, `@@ -136,7 +155,7 @@`, `@@ -218,6 +237,82 @@`, `@@ -406,6 +501,54 @@`, `@@ -460,7 +603,7 @@`, `@@ -486,9 +629,7 @@`, `@@ -501,7 +642,7 @@`, `@@ -767,9 +908,7 @@`, `@@ -788,7 +927,7 @@`, `@@ -898,9 +1037,7 @@`, `@@ -922,7 +1059,7 @@`, `@@ -943,6 +1080,59 @@`

### `apps/backend/src/realtime/realtime.gateway.ts`

- M:C2: `@@ -1,16 +1,23 @@`, `@@ -65,11 +72,26 @@`, `@@ -115,6 +137,28 @@`, `@@ -135,19 +179,62 @@`, `@@ -179,40 +266,149 @@`, `@@ -252,18 +448,9 @@`, `@@ -387,6 +574,17 @@`, `@@ -398,6 +596,8 @@`, `@@ -431,21 +631,18 @@`, `@@ -469,18 +666,23 @@`, `@@ -492,6 +694,94 @@`, `@@ -503,14 +793,7 @@`, `@@ -624,18 +907,11 @@`, `@@ -668,6 +944,7 @@`, `@@ -683,15 +960,24 @@`, `@@ -714,8 +1000,25 @@`, `@@ -731,6 +1034,12 @@`
- M:master: `@@ -11,6 +11,8 @@`, `@@ -64,9 +66,13 @@`, `@@ -115,11 +121,18 @@`, `@@ -135,6 +148,7 @@`, `@@ -144,6 +158,8 @@`, `@@ -179,34 +195,49 @@`, `@@ -393,6 +424,25 @@`, `@@ -420,12 +470,36 @@`, `@@ -442,10 +516,10 @@`, `@@ -468,20 +542,24 @@`, `@@ -503,14 +581,15 @@`, `@@ -628,14 +707,14 @@`, `@@ -668,6 +747,7 @@`, `@@ -683,6 +763,7 @@`, `@@ -714,8 +795,28 @@`
- I:C2: `@@ -1,3 +1,6 @@`, `@@ -69,7 +72,7 @@`, `@@ -88,6 +91,7 @@`, `@@ -275,11 +279,8 @@`, `@@ -573,6 +574,17 @@`, `@@ -584,6 +596,8 @@`, `@@ -617,6 +631,8 @@`, `@@ -650,6 +666,8 @@`, `@@ -715,6 +733,25 @@`, `@@ -736,13 +773,7 @@`, `@@ -913,6 +944,7 @@`, `@@ -928,6 +960,7 @@`, `@@ -967,8 +1000,25 @@`
- I:#1243: `@@ -1,3 +1,4 @@`, `@@ -68,8 +69,10 @@`, `@@ -153,13 +156,16 @@`, `@@ -263,29 +269,20 @@`, `@@ -329,7 +326,7 @@`, `@@ -579,6 +576,8 @@`, `@@ -606,12 +605,36 @@`, `@@ -649,6 +672,9 @@`, `@@ -736,13 +762,7 @@`, `@@ -751,6 +771,20 @@`, `@@ -913,6 +947,7 @@`, `@@ -928,6 +963,7 @@`, `@@ -967,8 +1003,33 @@`

### `apps/backend/src/realtime/realtime.socketio-location-revocation.integration.spec.ts`

- M:C2: `@@ -136,18 +136,32 @@`, `@@ -208,6 +222,7 @@`
- M:master: `@@ -136,25 +136,30 @@`

### `apps/backend/src/realtime/redis-io.adapter.ts`

- M:C2: `@@ -2,7 +2,18 @@`, `@@ -13,36 +24,81 @@`, `@@ -51,6 +107,10 @@`, `@@ -62,21 +122,47 @@`, `@@ -96,11 +182,7 @@`
- M:master: `@@ -2,7 +2,18 @@`, `@@ -13,36 +24,80 @@`, `@@ -51,6 +106,10 @@`, `@@ -62,21 +121,31 @@`, `@@ -96,11 +165,7 @@`

### `apps/backend/src/realtime/ws-jwt.guard.spec.ts`

- M:C2: `@@ -1,18 +1,21 @@`, `@@ -25,28 +28,77 @@`, `@@ -68,6 +120,7 @@`
- M:master: `@@ -1,13 +1,15 @@`, `@@ -25,13 +27,15 @@`, `@@ -45,8 +49,9 @@`, `@@ -56,6 +61,28 @@`

### `apps/mobile/src/api/client.spec.ts`

- M:C2: `@@ -20,6 +20,7 @@`, `@@ -31,8 +32,10 @@`, `@@ -75,12 +78,22 @@`
- M:master: `@@ -20,6 +20,10 @@`, `@@ -30,13 +34,24 @@`, `@@ -59,6 +74,7 @@`, `@@ -75,7 +91,7 @@`, `@@ -190,3 +206,33 @@`
- I:C2: `@@ -20,6 +20,7 @@`, `@@ -31,8 +32,10 @@`, `@@ -75,12 +78,22 @@`
- I:#1243: `@@ -8,6 +8,7 @@`, `@@ -20,6 +21,10 @@`, `@@ -28,15 +33,26 @@`, `@@ -59,6 +75,7 @@`, `@@ -75,7 +92,7 @@`, `@@ -190,3 +207,64 @@`

### `apps/mobile/src/api/client.ts`

- M:C2: `@@ -60,16 +60,28 @@`, `@@ -82,16 +94,22 @@`, `@@ -127,30 +145,32 @@`
- M:master: `@@ -1,5 +1,6 @@`, `@@ -60,7 +61,8 @@`, `@@ -69,7 +71,16 @@`, `@@ -82,75 +93,98 @@`
- I:C2: `@@ -60,16 +60,28 @@`, `@@ -82,16 +94,22 @@`, `@@ -127,30 +145,32 @@`
- I:#1243: `@@ -1,5 +1,6 @@`, `@@ -60,7 +61,9 @@`, `@@ -69,7 +72,17 @@`, `@@ -82,75 +95,98 @@`, `@@ -167,6 +203,7 @@`

### `apps/mobile/src/api/tokenStore.spec.ts`

- M:C2: `@@ -77,6 +77,22 @@`
- M:master: `@@ -104,3 +104,51 @@`
- I:C2: `@@ -77,6 +77,22 @@`
- I:#1243: `@@ -104,3 +104,67 @@`

### `apps/mobile/src/api/tokenStore.ts`

- M:C2: `@@ -33,6 +33,13 @@`, `@@ -91,22 +98,34 @@`
- M:master: `@@ -33,6 +33,14 @@`, `@@ -45,7 +53,9 @@`, `@@ -102,13 +112,31 @@`
- I:C2: `@@ -33,6 +33,13 @@`, `@@ -91,22 +98,34 @@`
- I:#1243: `@@ -33,6 +33,21 @@`, `@@ -45,7 +60,9 @@`, `@@ -102,13 +119,39 @@`

### `apps/mobile/src/features/auth/authSlice.ts`

- I:C2: `@@ -23,6 +23,8 @@`, `@@ -37,6 +39,7 @@`, `@@ -46,29 +49,36 @@`, `@@ -77,16 +87,17 @@`, `@@ -96,17 +107,22 @@`, `@@ -116,8 +132,6 @@`, `@@ -155,24 +169,27 @@`, `@@ -206,15 +223,19 @@`, `@@ -223,7 +244,9 @@`, `@@ -236,7 +259,9 @@`, `@@ -245,6 +270,7 @@`, `@@ -253,13 +279,15 @@`, `@@ -268,6 +296,7 @@`
- I:#1243: `@@ -23,6 +23,8 @@`, `@@ -37,6 +39,7 @@`, `@@ -46,47 +49,55 @@`, `@@ -96,17 +107,22 @@`, `@@ -116,8 +132,6 @@`, `@@ -155,24 +169,27 @@`, `@@ -206,15 +223,19 @@`, `@@ -223,7 +244,9 @@`, `@@ -236,7 +259,9 @@`, `@@ -245,6 +270,7 @@`, `@@ -253,13 +279,15 @@`, `@@ -268,6 +296,7 @@`

### `apps/mobile/src/features/chat/useLiveLocationShare.ts`

- I:C2: `@@ -50,7 +50,7 @@`, `@@ -72,7 +72,7 @@`, `@@ -95,7 +95,7 @@`, `@@ -116,14 +116,14 @@`, `@@ -137,7 +137,7 @@`, `@@ -154,14 +154,14 @@`, `@@ -230,7 +230,7 @@`, `@@ -245,18 +245,18 @@`
- I:#1243: `@@ -50,11 +50,11 @@`, `@@ -72,7 +72,8 @@`, `@@ -95,7 +96,7 @@`, `@@ -116,14 +117,14 @@`, `@@ -137,7 +138,7 @@`, `@@ -154,14 +155,14 @@`, `@@ -230,7 +231,7 @@`, `@@ -245,18 +246,18 @@`, `@@ -266,7 +267,7 @@`, `@@ -276,7 +277,7 @@`

### `apps/mobile/src/features/chat/usePeerLocationLease.spec.tsx`

- I:C2: `@@ -3,6 +3,7 @@`, `@@ -12,6 +13,25 @@`, `@@ -42,6 +62,15 @@`, `@@ -92,3 +121,35 @@`
- I:#1243: `@@ -42,6 +42,16 @@`

### `apps/mobile/src/features/chat/usePeerLocationLease.ts`

- I:C2: `@@ -69,8 +69,8 @@`
- I:#1243: `@@ -32,6 +32,7 @@`, `@@ -69,8 +70,8 @@`, `@@ -128,6 +129,7 @@`

### `apps/mobile/src/features/discovery/useDiscovery.spec.tsx`

- I:C2: `@@ -1,5 +1,5 @@`, `@@ -9,18 +9,33 @@`, `@@ -101,6 +116,27 @@`, `@@ -122,15 +158,15 @@`, `@@ -146,3 +182,193 @@`
- I:#1243: `@@ -1,5 +1,5 @@`, `@@ -9,18 +9,33 @@`, `@@ -101,6 +116,27 @@`, `@@ -122,15 +158,15 @@`, `@@ -146,3 +182,173 @@`

### `apps/mobile/src/features/discovery/useDiscovery.ts`

- I:C2: `@@ -18,7 +18,8 @@`, `@@ -57,6 +58,15 @@`, `@@ -115,9 +125,12 @@`, `@@ -156,12 +169,59 @@`, `@@ -175,6 +235,9 @@`, `@@ -199,10 +262,12 @@`, `@@ -228,31 +293,6 @@`, `@@ -276,13 +316,15 @@`, `@@ -300,14 +342,16 @@`, `@@ -378,6 +422,7 @@`, `@@ -386,10 +431,14 @@`, `@@ -406,7 +455,10 @@`, `@@ -419,6 +471,8 @@`, `@@ -470,7 +524,8 @@`, `@@ -522,6 +577,8 @@`, `@@ -560,10 +617,12 @@`
- I:#1243: `@@ -18,7 +18,8 @@`, `@@ -34,6 +35,13 @@`, `@@ -115,9 +123,16 @@`, `@@ -156,12 +171,62 @@`, `@@ -175,6 +240,9 @@`, `@@ -199,10 +267,12 @@`, `@@ -228,31 +298,6 @@`, `@@ -276,13 +321,15 @@`, `@@ -300,14 +347,16 @@`, `@@ -378,6 +427,7 @@`, `@@ -386,10 +436,14 @@`, `@@ -406,7 +460,10 @@`, `@@ -419,6 +476,8 @@`, `@@ -470,7 +529,8 @@`, `@@ -522,6 +582,8 @@`, `@@ -560,10 +622,10 @@`

### `apps/mobile/src/lib/pushNotifications.spec.ts`

- I:C2: `@@ -0,0 +1,103 @@`
- I:#1243: `@@ -0,0 +1,103 @@`

### `apps/mobile/src/lib/pushNotifications.ts`

- I:C2: `@@ -25,7 +25,8 @@`, `@@ -70,13 +71,38 @@`, `@@ -89,19 +115,12 @@`, `@@ -110,20 +129,30 @@`, `@@ -141,6 +170,7 @@`, `@@ -179,14 +209,16 @@`, `@@ -230,7 +262,7 @@`, `@@ -246,21 +278,25 @@`, `@@ -283,6 +319,7 @@`, `@@ -292,8 +329,9 @@`, `@@ -302,14 +340,17 @@`
- I:#1243: `@@ -25,7 +25,8 @@`, `@@ -70,13 +71,38 @@`, `@@ -89,19 +115,12 @@`, `@@ -110,20 +129,30 @@`, `@@ -141,6 +170,7 @@`, `@@ -179,14 +209,16 @@`, `@@ -230,7 +262,7 @@`, `@@ -246,21 +278,25 @@`, `@@ -283,6 +319,7 @@`, `@@ -292,8 +329,9 @@`, `@@ -302,14 +340,17 @@`

### `apps/mobile/src/realtime/useSocket.session.spec.tsx`

- I:C2: `@@ -0,0 +1,185 @@`
- I:#1243: `@@ -0,0 +1,124 @@`

### `apps/mobile/src/realtime/useSocket.ts`

- M:C2: NO PATCH (API reports zero changed lines despite distinct source blobs); unresolved
- M:master: `@@ -286,15 +286,45 @@`
- I:C2: `@@ -16,11 +16,13 @@`, `@@ -45,6 +47,12 @@`, `@@ -82,7 +90,7 @@`, `@@ -131,60 +139,60 @@`, `@@ -208,7 +216,8 @@`, `@@ -224,62 +233,49 @@`, `@@ -291,7 +287,7 @@`, `@@ -304,7 +300,7 @@`, `@@ -350,12 +346,12 @@`, `@@ -366,12 +362,12 @@`, `@@ -381,24 +377,24 @@`, `@@ -410,27 +406,29 @@`, `@@ -440,14 +438,22 @@`, `@@ -457,41 +463,48 @@`, `@@ -503,22 +516,29 @@`, `@@ -571,8 +591,9 @@`, `@@ -586,11 +607,16 @@`
- I:#1243: `@@ -1,4 +1,4 @@`, `@@ -16,6 +16,7 @@`, `@@ -45,6 +46,12 @@`, `@@ -82,7 +89,7 @@`, `@@ -131,60 +138,60 @@`, `@@ -208,7 +215,8 @@`, `@@ -224,20 +232,32 @@`, `@@ -260,6 +280,7 @@`, `@@ -269,6 +290,7 @@`, `@@ -286,15 +308,45 @@`, `@@ -304,7 +356,7 @@`, `@@ -350,12 +402,12 @@`, `@@ -366,12 +418,12 @@`, `@@ -381,24 +433,24 @@`, `@@ -410,27 +462,29 @@`, `@@ -440,14 +494,22 @@`, `@@ -457,41 +519,48 @@`, `@@ -503,22 +572,30 @@`, `@@ -571,8 +648,9 @@`, `@@ -586,11 +664,16 @@`

### `apps/mobile/src/store/index.ts`

- M:C2: NO PATCH (API reports zero changed lines despite distinct source blobs); unresolved
- M:master: `@@ -4,6 +4,7 @@`, `@@ -32,6 +33,7 @@`

### `docs/qa/NEXUS_ACCOUNT_DELETION_SECURITY_GATE.md`

- M:C2: NO PATCH (API reports zero changed lines despite distinct source blobs); unresolved
- M:master: `@@ -2,6 +2,10 @@`
- I:C2: `@@ -2,7 +2,7 @@`, `@@ -36,3 +36,7 @@`
- I:#1243: `@@ -2,6 +2,10 @@`

### `docs/qa/NEXUS_STAGING_RUNTIME_PRIVILEGE_EXTENSION.md`

- M:C2: NO PATCH (API reports zero changed lines despite distinct source blobs); unresolved
- M:master: `@@ -2,6 +2,10 @@`
- I:C2: `@@ -46,7 +46,7 @@`, `@@ -61,3 +61,7 @@`
- I:#1243: `@@ -2,6 +2,10 @@`

### `packages/shared/src/events.ts`

- M:C2: NO PATCH (API reports zero changed lines despite distinct source blobs); unresolved
- M:master: `@@ -350,6 +350,8 @@`
- I:C2: `@@ -279,7 +279,7 @@`, `@@ -311,7 +311,7 @@`
- I:#1243: `@@ -279,7 +279,7 @@`, `@@ -311,7 +311,7 @@`, `@@ -357,9 +357,8 @@`

### `packages/shared/src/index.ts`

- M:C2: NO PATCH (API reports zero changed lines despite distinct source blobs); unresolved
- M:master: `@@ -24,6 +24,7 @@`
