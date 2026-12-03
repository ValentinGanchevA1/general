# NEXUS-STAGING — scoped runtime privilege candidate (review only)

**NO-GO for remote grants or deployment.** Source reviewed at master `2cf7fe0418bf6900fa09dae807cbd3469651948b`. This is a conservative table-level union of evidenced SQL needs in ten inspected files, not a complete privilege matrix, not a least-privilege sign-off and not a production grant script. Column-level constraints and all other backend modules/jobs remain for review. The only executable grants are in the guarded disposable role rehearsal; do not copy them into Supabase.

## Candidate relations (19)

S = SELECT, I = INSERT, U = UPDATE, D = DELETE. Include SELECT for RETURNING, conflict handling and row predicates; row locks require UPDATE rights on the locked relation. No default DELETE, DDL, TRUNCATE, REFERENCES, TRIGGER, blanket sequence/function grants or migration tracker access.

| Relation | Candidate | Source evidence (path below / line at pinned commit) |
| --- | --- | --- |
| users | S/I/U | A 71, 95, 189, 208, 229, 268–269 (FOR SHARE) |
| refresh_tokens | S/I/U | A 115–125, 147, 267–269, 291 |
| events | S/I/U | E 83, 131, 220–229 (lock), 280–288 |
| event_attendees | S/I/U | E 132, 246–282 (upsert) |
| event_polls | S/I | E 312, 342, 351, 588 |
| event_poll_options | S/I | E 322, 369, 595 |
| event_poll_votes | S/I/U | E 380–384 (upsert), 596, 604 |
| event_questions | S/I/U | E 398, 427, 496–501 |
| event_question_upvotes | S/I | E 429, 485–489 |
| user_blocks | S | E 225, L 145, G 146, D 82, R 53 |
| listings | S/I/U | L 130, 186, 224, 343, 379, 546, 718 |
| trade_offers | S/I/U | L 122, 140–149 (lock), 398–407 (upsert), 446, 603 |
| trade_favorites | S/I/D | L 620–632 |
| conversations | S/I/U | C 51, 140–143 (lock), 181; G 95; M 152 |
| conversation_members | S/I/U | G 121, 189–193, 225–236, 295–306; R 37 |
| messages | S/I | C 37–46, 86–98, 171, 349, 436 |
| conversation_reads | S/I/U | C 56–60, 265–269 (upsert), 335 |
| friendships | S | C 307, G 324 |
| v_discoverable_entity | S | D 346, 411; X 136 |

## Source index

All paths under `apps/backend/src/modules/`; exact Git blob IDs recorded for source review provenance.

| Key | Path | Git blob |
| --- | --- | --- |
| A | auth/auth.service.ts | d43bef362cac03b0db7503c81cbe0bdc3c6a67f3 |
| E | events/events.service.ts | a385f537809d745fcf7dfabd8748f7435f6c7f74 |
| L | listings/listings.service.ts | 02dc4d55608f33633e240773d5b90440f77c7cc8 |
| C | chat/chat.service.ts | 2c0a3dff246fab0dffa7725d9aebdd0a7da6adc5 |
| G | chat/group-conversations.service.ts | 3edd1fce7c2183108ef7cdb0b9c1fe46536203a6 |
| M | messaging/messaging.service.ts | 7552f61298f8529d230f805157d2f0a70e7d962f |
| D | discovery/discovery.service.ts | 2c524c0e2718e29432445239a81809abac7b06f3 |
| T | discovery/ranking/sql-thin-candidates.ts | b5552adc2d323069d18f448400fbb626556a5ac9 |
| X | discovery/discovery-entity-resolver.service.ts | 855900f6a45e0cac82588d02c1145d3866811b6d |
| R | chat/chat-realtime-access.service.ts | 12f1f5436f7610a54360bd504f4907ff0063dad7 |

T 70, 86, 106 also confirms base relation SELECT needs for thin discovery candidates. R 29–58 reads conversation membership and block relationships. Realtime gateway delegates to services; gateway alone is not a complete SQL inventory.

## Disposable rehearsal

The existing #1203 negative tests run first with only users SELECT. Then the new helper applies explicit candidate grants to the separate restricted runtime login in the fresh local CI container. Auth SQL registration, login lookup, token issuance with FOR SHARE and refresh claim/replay denial run in one transaction and roll back. This is not a real AuthService/JWT or HTTP test. Eight representative EXPLAIN statements cover discovery geography, event lock/upsert, chat insert/read upsert, listing lock/offer upsert and favorite delete. EXPLAIN without ANALYZE does not execute those DML statements or prove their triggers/constraints. Seven denied operations include tracker access, user delete, block mutation, unreviewed device token access, public DDL and message truncation. Anon SELECT stays denied. Fresh CI must pass before any claims.

## Remaining work / release gates

- This candidate excludes or incompletely covers password reset, age/session guards outside AuthService, verification, profile/location, blocks/friends mutations, discovery enrichment, device push, feed/Pulse/stories, analytics, notifications, moderation, billing, background jobs, cleanup, migrations/seed, stored routines and sequences; review every enabled runtime path. In particular, device_tokens denial is an intentionally out-of-scope fixture check, not a permanent application requirement.
- Add column-level review for sensitive relations (users and refresh_tokens), review security-invoker/owner rights of discovery views, trigger/routine execution and extensions, role memberships and effective privileges. The common backend role spans multiple authenticated users and is not row-level tenant isolation; NestJS authorization and two-account tests remain mandatory.
- Prove all required actual backend flows under restricted login, including mutations, error paths, RLS policy compatibility and cross-account denial. Reconcile this candidate with the migration security index.
- Rehearse on Supabase-compatible isolated environment, with actual TLS/pooler and extension namespace compatibility; retain backup/recovery evidence and operator Data API confirmation. No external credentials in repository/CI. Real staging role/ACL changes and subsequent bootstrap each require explicit separate approval.
