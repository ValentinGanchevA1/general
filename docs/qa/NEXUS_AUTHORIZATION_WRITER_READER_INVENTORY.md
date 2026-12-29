# NEXUS — Authorization writer/reader inventory (Phase 3)

Status: initial source audit, not a closed acceptance gate. Baseline `a3c87ab582dc834230d93900a08cd2839782054d`. Scope: identity/session, relationship, chat/location, event, public presence and client cache. Read-only source review; no remote SQL. Paths below are relative to apps/backend/src unless stated. Line ranges refer to the audited baseline; subsequent commits can move them.

## Writer matrix

| Scope | Code / writer | Current boundary | Required revision / evidence |
| --- | --- | --- | --- |
| Presence/profile visibility | modules/users/users.service.ts:479–680 updateProfile | autocommit update, neutral post-commit hint for friends preference | Cover visibility, profile fields, age and every other writer; coalesce/retry neutral hints |
| Friendship | modules/friends/friends.service.ts:140–195 acceptRequest; 257–288 unfriend/onBlock | accept transaction, unfriend statement, block cleanup separate transaction | Pair revision on accept/remove; shared serialization with block; test commit order and retry |
| Block | modules/blocks/blocks.service.ts:39–83 block/unblock | block row committed before group and social cleanup; unblock separate | Block predicate in every reader independent of cleanup; transactional revision for both directions; no implicit restored grant |
| Group membership/role | modules/chat/group-conversations.service.ts:54–135 create; 167–313 removeMember/leaveSharedGroupsForBlock/softLeaveMember | conversation/member row locks; owner successor and leave updates | Conversation revision for create/remove/role/leave; all membership changes, group block fanout, concurrent tests |
| DM permission | modules/messaging/messaging.service.ts:66–155 permissionFor/openForMessaging; modules/chat/chat.service.ts:117–186 request gate | separate permission reads, DM status transition under conversation lock | Include message request, block, membership and grant changes in scope |
| Precise location | modules/chat/location-share.service.ts:82–263 start/update/stop/sweepExpired | session lifecycle and membership checks | Session revision on start/stop/expiry and conversation revision; read-side fence |
| Event | modules/events/events.service.ts:63–121 create; 211–299 RSVP | RSVP event lock and capacity/visibility/block checks | Cover event visibility, host/block, delete, attendee lifecycle; audit any other event writers |
| Account | modules/users/users.service.ts:171–210 deleteAccount; modules/users/account-deletion-worker.ts:10–41 deleteAccountTransaction | transaction + durable cleanup outbox, session hint after commit | Account/global revision, dependent authorization scopes; deletion tombstone retention; no grants to missing subject |
| Credentials/age | modules/auth/auth.service.ts:54–95 register/login; 112–153 refresh/logout; 154–249 googleOAuth/completeAge; modules/auth/password-reset.service.ts:109–139 reset | refresh revocation and auth_version; committed reset hint; adult eligibility gate | Keep auth epoch separate from relationship revision; verify every writer and rollback; ordinary logout semantics review |
| Presence location | modules/presence/presence.service.ts:49–127 heartbeat/persistLocation/purge/markOffline | Redis presence and DB location write | Do not grant public location from room membership; policy mutation revision separately from heartbeat |

## Reader and transport matrix

| Surface | Code / reader | Current findings and next acceptance |
| --- | --- | --- |
| Friends REST | modules/friends/friends.service.ts:292–398 listFriends/listMutual | SQL checks friendship/live peer/preference then awaits Redis; no explicit bilateral block predicate in listed queries. Block cleanup gap and concurrent opt-out during presence read require independent tests and fail-closed reauthorization. |
| Friends WS | same file:418–465 recipient snapshots; realtime/realtime.gateway.ts notifyFriendsPresence/invalidateFriendsPresence | single snapshot; neutral hint supported. Legacy boolean still disclosed before client cache checks; post-snapshot race remains. |
| Connections REST | modules/chat/chat.service.ts:280–410 findConversations | preference COALESCE defaults true even if peer missing; friendship and preference read before Redis. Explicit live peer and bilateral block policy needed. |
| Chat history | modules/chat/chat.service.ts:412–450 findMessages; chat.controller.ts:23–45 | membership checked separately from message query; audit block policy and group leave race; make reader authorization part of same SQL snapshot. Do not silently change historical-message retention policy. |
| Chat/precise location WS | modules/chat/chat-realtime-access.service.ts:25–64; realtime/realtime.gateway.ts:563–680 | group recipients filtered live; DM branch uses participant_ids; block predicate exists. Review DM live-peer and sender authorization, remaining snapshot-to-emit gap; move revocation-sensitive payloads to authorized reads. |
| Active location REST | modules/chat/location-share.service.ts:178–200; chat.controller.ts:44–45 | check expiry, current membership/block and exact coordinates; concurrent revoke acceptance still needed. |
| Event rooms | realtime/event-room-access.service.ts:16–85; modules/events/events.service.ts:153–210,527–546 | verify visibility, bilateral blocks and active viewer; transport still follows snapshot. |
| Profile/map/discovery | modules/users/users.service.ts:281–388 getPublicProfile; modules/discovery/discovery.service.ts:101–308 nearby/snapshot; realtime/discovery-presence.publisher.ts:32–65; realtime/realtime.gateway.ts:404–445 | public profile returns online from Redis without friends preference. Product policy for public presence vs friends-only setting is unresolved; approximate cell broadcasts need audience policy audit. |
| Push | modules/notifications/notifications.service.ts:170–200,387–417 | generic lock screen copy but conversation ID; permission may change during token lookup/provider send. Reauthorize at final handoff; avoid sensitive payload, provider acceptance. |
| Auth | modules/auth/access-token-epoch.ts:28–35; realtime/ws-jwt.guard.ts:23–39; modules/auth/adult-eligibility.service.ts:39–81 | current epoch and adult eligibility checks; separate from relation revision. |
| Client | apps/mobile/src/features/friends/friendsSlice.ts; apps/mobile/src/screens/FriendsListScreen.tsx; web/src/app.ts; packages/shared/src/presence-lease.ts | request generation and 30s display lease. Other chat/map/profile caches and legacy clients not certified. |

## Ordered work packages

1. P0: explicit live subject/peer and bilateral block predicates in Friends and Connections REST; deterministic real disposable PostgreSQL concurrent block/opt-out tests with held Redis lookup. Review policy for retained message history with owner.
2. P0: inventory remaining direct SQL mutations, cleanup cascades, admin/moderation, discovery, integrations, migrations and worker entry points; confirm all grants/revokes by canonical scope. Add guard tests for each writer. This audit is not exhaustive repository-wide.
3. P0: audit public profile/map/other mobile caches; agree policy before changing public presence semantics. Define legacy client cutoff.
4. P1: design revision/outbox separately, lock ordering, transactional atomicity, migration/rollback in disposable CI only; scope revision matrix must be complete before enabling.
5. P0 acceptance: actual combined DB+Redis partition, slow/out-of-order HTTP, real lifecycle on Android and browser, provider dispatch and load. A synthetic pageshow or clock jump is not real OS suspend evidence.

No new authorization policy has been approved here. Findings are source-level gaps/risks, not independently reproduced production vulnerabilities. STG-04J-C2 OPEN, STG-05 BLOCKED.
