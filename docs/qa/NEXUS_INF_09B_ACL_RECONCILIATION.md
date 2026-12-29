# INF-09B full runtime ACL reconciliation — candidate only

## Current reconciliation — 2026-12-06

The catalog snapshot and candidate ACL counts remain historical. Subsequent privileged routing and concurrency disposable acceptance do not establish managed grants or exhaustive endpoint authorization.

See [STG-05 blocker tracker](NEXUS_STG_05_BLOCKER_TRACKER.md) and [INF-09C.6](NEXUS_INF_09C6_MODERATION_FALLBACK_REMOVAL.md) / [INF-09C.7](NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md). STG-05 BLOCKED / production NO-GO.

Source: managed NEXUS-STAGING SELECT-only catalog audit on 2026-12-06 against PR #1243 at d934754f074db09a33fc037d9670b131391405fd. The committed fixture is metadata only (names, columns, direct runtime grants); no account rows or credentials. All 61 present relations and one sequence are owned by the migrator, with no explicit column ACLs, direct runtime grants from the owner without grant options, and no inherited runtime membership. The 71-file tracker exactly matches the first 71 manifest filenames. Three migrations remain unapplied; the outbox and Terms relations are absent.

Managed audit: 26 matching, 35 drift, 2 absent; 62 missing and 9 excess table privileges; 470 missing and 80 excess effective column privileges (overlapping counts); missing analytics sequence USAGE. No API-role grants on audited objects. The target after migration includes seven additional effective Terms column privileges, so the simulated 74-file baseline has 477 missing effective column privileges.

## Evidence boundary
The 74-file Gate 2.3C manifest is a **candidate policy**, not a proven minimal authorization model for every endpoint. Do not execute generated statements remotely. The test reconstructs the catalog baseline after migrations and checks exact table/column ACLs, direct grantors, grant options, API isolation, normalized rollback and reapply. Existing Gate 2.3C domain and Gate 2.3D endpoint fixtures supplement this catalog proof; they are not exhaustive.

## Backend review (pinned source)
- auth/password-reset.service.ts: rate-limit and request SELECT/INSERT/UPDATE/DELETE (including delivery claim/lease cleanup).
- auth/ugc-terms-acceptance.service.ts: SELECT and three-column INSERT only.
- chat/location-share.service.ts: session creation, read, coordinate/state updates.
- content-reports/content-reports.service.ts: report creation; moderation decisions use moderationDb.
- events/event-reviews.service.ts: attendance confirmation, reviews, review reports; hidden_at write held for moderation identity.
- dating/dating.service.ts: likes, matches and passes, including upsert and delete.
- friends/friends-suggestions.service.ts: read and dismissal upsert.
- alerts/alerts.service.ts, geofences/geofences.service.ts, gifts/gifts.service.ts, interactions/interactions.service.ts: alert insert, geofence upsert, catalog read, gift insert/seen update, waves.
- feed/place-catalog.service.ts, feed/place-save.service.ts, feed/pulse-check-in.service.ts, feed/pulse-place-trending.service.ts: place catalog and external-reference upserts, place save/delete, check-ins, trend upsert.
- stories/stories.service.ts, stories/stories-cleanup.service.ts: story reads/create/soft-delete/counters, reaction upsert and view insert.
- social/social.service.ts: social link upsert/read/delete.
- challenges/challenges.service.ts, gamification/gamification.service.ts, achievements/achievements.service.ts: progress, XP ledger, gamification and achievement writes.
- analytics/posthog-privacy.service.ts: subject insert matches policy; retention cutoff_at insert and worker SELECT/UPDATE are **not authorized** by the general runtime policy. Separate worker role review required.
- personal_activity_notifications and user_strikes: write-path ownership and column narrowing require further source review; manifest candidate only.
- users, refresh_tokens, user_id_verifications: reuse INF-09A validated column allowlists. No general users/conversations DELETE.

## Preflight / rollback
Do not use the generated SQL against the provider without independent approval, actual backup/restore proof, a fresh post-upgrade catalog snapshot, provider role and Data API checks, and verified owner authentication. The review output is available via `node apps/backend/scripts/qa-inf-09b-acl.cjs`. Its forward/rollback arrays contain exact scoped statements; the disposable harness applies each in one transaction with preflight and assertions. Rollback restores the verified **semantic** ACL, not raw NULL ACL representation. No blanket grants, ownership change, CASCADE, default-ACL edits, or API grants. Held operations remain held. Full per-column backend review and moderation/worker role separation remain release gates.

Disposition: DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION.

## Final C2 runtime overlay (candidate, 2026-12-06)

INF-09B is the intermediate 371-direct-grant contract, not the final runtime ACL. The separate `apps/backend/scripts/qa-c2-final-acl-overlay.json` declares exactly 29 column revocations already exercised by Gate 2.3D: 21 ID verification, seven content report and one users verification timestamp update. Final direct runtime count is 342; no other runtime grants are added. Generate review-only output with `node apps/backend/scripts/qa-c2-final-acl-overlay.cjs` (five forward, five inverse statements; combined forward is INF-09B then overlay, combined rollback reverses that order). The original 97/97 INF-09B intermediate delta and migration manifests remain unchanged.

The disposable harness now uses the overlay, checks the exact 74-file ledger and full 2527 effective privilege matrix per snapshot, then verifies apply/rollback/reapply equality and preservation of non-runtime grants. Actual restricted-login tests check all 29 removed privileges and all 24 retained ID/report grants plus two user status grants. No remote authorization; results for this revision require fresh CI. Managed baseline remains 71 files and runtime NOLOGIN; do not apply either delta remotely. TEMP/search_path, backup and restore, independent privileged role provisioning, provider TLS and Data API, row/state enforcement and remaining managed acceptance remain open.
