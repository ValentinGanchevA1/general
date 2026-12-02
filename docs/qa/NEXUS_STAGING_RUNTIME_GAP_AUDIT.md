# STG-04O.1 — runtime ACL gap audit (partial, NO-GO)

Source baseline: 5fe2006f29481556f07ff05221f5a913b49de4ef (draft #1216, stacked on #1214).
Provider observation: STG-04N, 38 relation grants, runtime NOLOGIN, proposed STG-04M delta not applied.
Inventory: 194 non-test backend TypeScript files, 72 service/gateway/startup-name candidates. Full tree retrieved; full content scan exceeded connector call limit. The following is a scoped source review, not exhaustive SQL parsing or permission sign-off.

S/I/U/D = SELECT/INSERT/UPDATE/DELETE. Candidate permissions include reads for RETURNING, conflict handling and locks where relevant; additional operations require verification. No remote grants.

| Resource | Candidate missing permissions | Source under apps/backend/src/modules | Status |
|---|---|---|---|
| password_reset_requests | SIUD | auth/password-reset.service.ts:95–210 | disposable regression added |
| password_reset_rate_limits | SIUD | auth/password-reset.service.ts:51–78 | disposable regression added |
| content_abuse_reports | SIU | content-reports/content-reports.service.ts:52–116 | disposable regression added; admin authorization not tested |
| stories | SIU | stories/stories.service.ts:173–592; stories-cleanup.service.ts:35 | B/C regression added; CI pending |
| story_views | SI | stories/stories.service.ts:253–354 | B/C regression added; CI pending |
| story_reactions | SIU | stories/stories.service.ts:257–410 | B/C regression added; CI pending |
| user_strikes | I | stories/stories.service.ts:581 | B/C regression added; CI pending |
| waves | IU | interactions/interactions.service.ts | B/C regression added; CI pending |
| alerts | I | alerts/alerts.service.ts:32 | pending |
| gifts | IU | gifts/gifts.service.ts:80–205 | B/C regression added; CI pending |
| gift_catalog | S | gifts/gifts.service.ts:40–159 | B/C regression added; CI pending |
| user_gamification | IU | gamification/gamification.service.ts:88–132; gifts/gifts.service.ts:186–198 | B/C regression added; CI pending |
| user_achievements | I | achievements/achievements.service.ts:128 | B/C regression added; CI pending |
| xp_events | SI | gamification/gamification.service.ts:47–72 | B/C regression added; CI pending |
| challenge_progress | SIU | challenges/challenges.service.ts:42–93 | B/C regression added; CI pending |
| geofences | IU | geofences/geofences.service.ts:40–43 | pending |
| social_links | IUD | social/social.service.ts:216–240 | pending |
| friend_suggestion_dismissals | SIU | friends/friends-suggestions.service.ts:67–275 | pending |
| dating_likes | SID | dating/dating.service.ts:75–198 | pending |
| dating_passes | ID, verify S | dating/dating.service.ts:88–191 | pending |
| dating_matches | I, verify S | dating/dating.service.ts:118 | pending |
| event_attendance_confirmations | SI | events/event-reviews.service.ts:35–116 | pending |
| event_reviews | SIU | events/event-reviews.service.ts:56–200 | pending |
| event_review_reports | SI | events/event-reviews.service.ts:178–187 | pending |
| pulse_check_ins | I | feed/pulse-check-in.service.ts:106 | pending |
| pulse_place_trends | IU | feed/pulse-place-trending.service.ts:62–70 | pending |
| nexa_places | SIU | feed/place-catalog.service.ts:89–216; discovery/place-map-discovery.service.ts | pending |
| nexa_place_external_refs | SIU | feed/place-catalog.service.ts:163–237 | pending |
| nexa_place_saves | SID | feed/place-save.service.ts:33–185 | pending |
| analytics_external_deletion_requests | separate worker S/I/U beyond trigger column grant | analytics/posthog-privacy.service.ts:166–401 | worker design open |
| users, conversations | DELETE in current account deletion | users/users.service.ts:201–202 | intentionally denied; separate worker design |

Reviewed additional service SQL: auth/auth, verification, analytics/analytics, chat/chat and group-conversations, events/events, listings/listings and marketplace, messaging, notifications, id-verification, feed/feed and place-activity-link, discovery/discovery and discovery-entity-resolver, friends/friends, presence, trending, pulse-discovery-feed, realtime/event-room-access. Existing candidate grants cover many direct statements; no full sign-off. main.ts and app.module.ts inspected for literal DML, no direct matches. Delegated startup, dynamic SQL, ORM metadata, CTEs, scheduled jobs and all remaining files require complete review.

## Regression scope

Actual disposable migrated schema, independent runtime login, three negative pre-grant reads, password reset allowance CTE and cooldown, challenge issuance, claim, attempts and deletion; user content report insert/lock/review; rollback and six boundary denials. Tests do not invoke email delivery, NestJS authorization, external moderation or deletion. Batch A passed (run 46979572390). No new application migration, no remote writes, no merge/deployment.

Next: finish file-by-file inventory including dynamic SQL and delegated calls; verify exact candidate permission set with actual source SQL and fixtures per module; keep account deletion and analytics worker separate. Do not activate runtime login until full acceptance and separate approval.

## Batch A evidence and B/C extension

Batch A passed at 2ba97258c2e5c0d170c716408585492743a1de76: run [46979572390](https://github.com/ValentinGanchevA1/general/actions/runs/46979572390), job 143816515287; 72 migrations, password reset ledger and claim, content report lifecycle, three pre-grant denials and six negative runtime checks. SonarCloud gate passed, zero new issues. This evidence predates B/C.

B/C adds guarded disposable-only tests for six new relations (stories, story_views, story_reactions, gift_catalog, xp_events, challenge_progress) and five widened candidates (user_strikes, waves, gifts, user_gamification, user_achievements). Candidate relation total becomes 49 including the earlier column-only queue grant; not remote grants. Exercises story coarse-coordinate fixture, unique view receipts, reaction updates/counters, strikes, suspension, story report/hide and expiry, XP dedupe/summary, gift wallet debit under row lock and seen receipt, waves response, challenge completion and achievement dedupe. Nine pre-grant denials and 19 negative runtime checks; API roles remain denied. All fixtures roll back. Tests use representative SQL and synthetic H3 labels; do not establish H3 correctness, real storage, moderation authorization, concurrent gift spending, XP ledger-to-summary atomicity across service calls, or complete runtime permissions. No application migration added. B/C first script passed at 002b127 (run 46980596541, job 143820238760), but duplicate invocation failed after candidate grants were already applied. Consolidated into qa-staging-stories-gamification-acl.cjs, retaining unique pre-grant update denials, achievement DELETE and tracker SELECT denials, conditional gift seen receipt and all richer moderation/challenge assertions. XP summary conflict update now has a matching second ledger award and explicit balance assertion. Consolidated SQL execution passed at 481c097 (run 46981088251, job 143822025930), including 72 migrations, 9 pre-grant and 19 post-grant denials. SonarCloud failed on 10.9% new-code duplication (limit 3%). Shared fixture, denial, API isolation and rollback helpers extracted without removing assertions. Fresh refactor CI and quality gate pending.

Remaining: alerts, geofences, social/dating, friend suggestions, event reviews/attendance, Pulse/Places, complete dynamic SQL/startup/worker review and separate account deletion. Runtime LOGIN remains NO-GO.
