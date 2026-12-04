# NEXUS-STAGING — extended runtime privilege candidate (review only)

**NO-GO for remote grants, bootstrap or deployment.** Reviewed source commit `2ace68a1c7fefd00d962b1bf9c3f82111fa1f367`. Extends #1204 (19 relations) with 19 additional relations and widens two existing candidates. This is a conservative table-level candidate for reviewed operations, not a complete runtime or least-privilege sign-off. The executable grants are only in the guarded disposable rehearsal. No remote SQL.

## Current interpretation — 2026-12-04

This matrix remains a pinned historical candidate, not an executable grant plan. [#1224](https://github.com/ValentinGanchevA1/general/pull/1224) reports managed staging catalog grants that differ from disposable column-level checks; [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) reports 1,515 column checks and 37 negative checks (34 baseline + 3 Terms) at b74183fc. The actual live backend role and effective privileges are still unverified. Account deletion locking (#1209) and post-commit best-effort cleanup exist on master; the restricted worker/durable cleanup candidate is not merged. Re-derive grants from the selected exact source and actual login, not the historical table union below. STG-05 NO-GO.

## Source evidence

Paths below are relative to apps/backend/src/modules; line references and blob IDs bind the observations to the reviewed source.

| Key | File | Git blob |
|---|---|---|
| U | users/users.service.ts | 1470eab196aef901548294d8a0d95a7e75f39b60 |
| N | notifications/notifications.service.ts | 20998de058df9bca9bb3ea0c86b69c5412b8f868 |
| V | verification/verification.service.ts | 13c3f7c1fd79192a099ef35af1a7de6443a3f1b7 |
| I | id-verification/id-verification.service.ts | fe4419b1fdf8070654a43a468438e73383b471f1 |
| F | feed/feed.service.ts | af0ea4cc93bd91f838700b88c571319a2b2152ff |
| P | feed/pulse-discovery-feed.service.ts | fecfc0b82ce531c1eac3949f12fd9ec08d4fae89 |
| B | blocks/blocks.service.ts | 184c7e5dbdcd65c89fdef54921f8b57b1f093a04 |
| R | friends/friends.service.ts | 7962937b6d65a301bd328d28b00b68770322832f |
| A | analytics/analytics.service.ts | 2c661c165d67dd3ee675f67c9b2d5a4a214460c4 |

S=SELECT, I=INSERT, U=UPDATE, D=DELETE. SELECT supports RETURNING, predicates, conflict expressions and reads. Review column-level grants separately.

| Additional relation | Candidate | Evidence |
|---|---|---|
| user_photos | SIUD | U 645, 665–682 |
| user_strikes | S | U 229 |
| user_gamification | S | U 405–414 |
| user_achievements | S | U 420 |
| social_links | S | U 746 |
| device_tokens | SIUD | N 52–61, 355, 389, 435 |
| notification_preferences | SIU | N 68–102 |
| notification_frequency_caps | SIUD | N 111–124 |
| geofences | S | N 266 |
| waves | S | N 361; F 146, 354 |
| gifts | S | N 363 |
| user_id_verifications | SIU | I 144–175, 264–297, 350–410 |
| alerts | S | F 221 |
| pulse_check_ins | S | P 130 |
| pulse_place_trends | S | P 206 |
| follows | SID | R 60–69, 177–182, 270, 483–491 |
| friend_requests | SIUD | R 108–120, 146 (lock), 173, 220, 249, 280 |
| analytics_events | SID | A 114, 124, 226 |
| analytics_subjects | SIUD | A 120, 219–225 |
| user_blocks (existing) | SID | B 44, 79, 90–116 |
| friendships (existing) | SID | R 96, 168, 260, 276 |

U 628 contains dynamically assembled profile UPDATE; V 227 and 327 and I 175/297 use existing users UPDATE. No new location or verification feature authorization is implied. Other service paths can require additional rights. Earlier device-token denial is verified before widening the candidate and is no longer a final-state restriction.

## Important blocker: account deletion

U 160–196 checks confirmation and password when present, then deletes storage objects before opening a database transaction; that transaction performs DELETE on conversations and users. Those two DELETE privileges are deliberately withheld in the current candidate. Therefore the proposed role is **not ready to run the existing account deletion endpoint**. Do not deploy it or disable account deletion as a workaround. Resolve the design with explicit review: either justify narrowly scoped deletion privileges for the service and test authorization, rollback, cascades and media cleanup, or use an independently restricted deletion workflow with authenticated authorization and auditable recovery. Review existing side-effect ordering and shared/group conversation behavior separately; do not infer production behavior from this fixture.

## Rehearsal and constraints

The previous #1204 tests run unchanged before these grants. Then two synthetic private users are created in a single transaction: friend request/lock/accept SQL, follows, block edge and cleanup, profile photo insert/update/delete, device-token upsert and removal, notification preference write and frequency cap first/second decisions. All rows roll back; a user lookup confirms both fixture rows are gone. No NestJS endpoints, notifications, S3, or external provider calls. Four additional EXPLAIN (without ANALYZE) probes cover ID verification reads, Pulse trends and analytics pruning. Seven final negative tests include both account-deletion relation privileges, tracker read/write, block UPDATE, ID verification TRUNCATE and schema DDL. Anonymous users remain denied in the parent rehearsal. No claims until CI succeeds.

## Remaining work

- Account deletion design; password reset, age/session guards, location services, enabled feature modules and all jobs, including moderation, must be reviewed. This is not exhaustive.
- Privileged verification/admin access, sensitive columns, routines and sequences: review separation and actual backend queries. Some operations are only planned or read, not executed.
- Two-account NestJS endpoint authorization and real cross-account negative tests, rather than only common-role SQL privileges; inspect discovery view owner semantics.
- Supabase-compatible isolated provider rehearsal, TLS/pooler and extension namespace compatibility; dedicated Redis, recovery evidence and operator Data API confirmation.
- Separate approval for real staging role/ACL changes and subsequent bootstrap. Production unchanged.
