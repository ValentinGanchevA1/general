# NEXUS Release First — Phase II.5 managed migration provenance

**Date:** 2026-12-07 UTC. **Disposition:** Current target metadata attested; conditional numbering proposal only; STG-05 and production NO-GO.

## Scope and evidence controls

Owner explicitly approved limited read-only metadata attestation of NEXUS-STAGING and G88 Production and this documentation-only update to draft PR #1263. No database writes, migration edits/renames, merge, close, deploy, rebase, runtime source, credentials, infrastructure changes, Sonar exclusions, signing or publishing. Provider project inventory identified two distinct ACTIVE_HEALTHY projects. This status is not application health or Render-to-database binding proof.

Immutable references (unchanged at revalidation):
- Master: `866b15ea736e6472f620be82ec02c174ad745e8a`
- C2 #1228: `6d0ac08a333c5794ccc251da12edec190a434cc9`
- #1243: `4981fb18d435c7032d15e01efcfe0814ce5078f2`
- #1261: `efedbb227c8666f8f63c23661850b4aab4a89c69`
- #1258: `2e77cc27b53fd261030043e0fd8695701101cc72`
- #1263 parent: `1032f921d083b6720a28b3407bf7fc86fe57e2f8`

Source of tracker contract: [migration runner](../../apps/backend/scripts/migrate.js), [history guard](../../apps/backend/scripts/migration-history-guard.js). Master full Git tree (not truncated): 72 SQL files, maximum prefix 0079. Tracker is public.schema_migrations (filename text, applied_at timestamptz); no SQL checksum column. Runner records filename and SQL in one transaction on normal execution; absence of tracker row cannot rule out manual execution followed by rollback/reversion.

## Native Git and archived evidence carried forward

Owner-supplied previous checkpoint records native bare Git exact-ref validation and fsck (25,197 objects), 75 conflict occurrences/43 unique files; target/C2 24, master/C2 23, #1243/C2 28, master/#1243 0. Master is ancestor of #1243 (0/243); this is not semantic sign-off. INT-02 resolved on historical refs; do not repeat without drift. Owner reports SHA-256 preservation of historical artifacts 15642201844 and 15642881067 from run 46947497060. Six native evidence files previously accepted; independent byte-level hash verification not repeated here. See [Phase II.4](NEXUS_RELEASE_FIRST_PHASE_II_4_BLOCKER_DESIGN_2026-12-07.md). #1243 remains conditional candidate base, not approved for integration.

## Render evidence

Both services had successful manual deployments on 2026-12-07 of master 866b15ea: staging dep-dcb4j6ivcj2c73c1q3kg finished 05:53:54 UTC; production dep-dcb4jke8bjmc73c6862g finished 05:54:56 UTC. Both provider deploy statuses live. Exact filename searches across both service logs 2026-12-05 00:00 UTC to 2026-12-07 07:37 UTC yielded zero for both 0080 names, 0077 variants, 0078 precursor, 0079 and 0081 prefix. Follow-up 05:50–07:47:23 UTC yielded zero for MIGRATION_HISTORY_DRIFT, Running migration:, 0079 filename and both project references. No raw log payload persisted. Negative log search is not absence-of-execution proof; source deploy is not migration execution or target binding. Binding remains UNVERIFIED. Existing production archive #1261 blob 43acd0522e51c63dbfc809d7b455dc7678accb0d remains relevant.

## Managed metadata observations

Each query used BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout = '5s'; SET LOCAL lock_timeout = '1s'; SELECT metadata only; ROLLBACK. Both returned transaction_read_only=on and configured timeouts. First preflight 07:46:38/39 UTC. Final ledger/catalog snapshots: staging 07:47:21.606778 UTC, production 07:47:22.860156 UTC. Only tracker filenames/timestamps and allowlisted pg_proc/pg_namespace, information_schema, to_regclass metadata were queried; no application user records. Both database names are postgres, which does not establish service binding. An initial local response parsing error required repeating the read-only snapshot; final parsed results below.

| Metric | Staging | Production |
| --- | ---: | ---: |
| Ledger rows | 71 | 85 |
| Match master filenames | 71 | 71 |
| Ledger-only | 0 | 14 |
| Master-only | 1 | 1 |
| 0080 / 0081 rows | 0 / 0 | 0 / 0 |

Both missing `0079_user_ugc_terms_acceptances.sql` and corresponding public table. Staging latest row 0076_child_safety_report_reason.sql at 2026-12-02T17:25:08.766175Z. Production latest row 0077_adult_only_rc1_visibility.sql at 2026-11-08T08:54:18.018611Z. Both lack 0077_account_cleanup_outbox.sql, 0078_pin_application_function_search_paths.sql, both 0080 filenames and any 0081 prefix. Production legacy 0077 is not the outbox migration.

Production ledger-only rows (UTC; preserved, not repaired):

| Filename | Applied at |
| --- | --- |
| 0036_trade_offer_counter.sql | 2026-09-08T19:05:31.453712Z |
| 0037_conversation_kind_members.sql | 2026-09-08T19:05:31.587529Z |
| 0038_user_strikes.sql | 2026-09-08T19:05:32.011952Z |
| 0051_event_reviews.sql | 2026-10-26T18:25:39.964503Z |
| 0054_posthog_deletion_queue.sql | 2026-10-27T03:14:41.039304Z |
| 0069_realtime_room_revocation_outbox.sql | 2026-11-06T09:06:19.478663Z |
| 0072_extend_content_report_targets.sql | 2026-11-07T17:02:09.443726Z |
| 0072_personal_labels.sql | 2026-11-08T02:35:28.838706Z |
| 0072_ugc_terms_acceptance.sql | 2026-11-07T16:47:19.261582Z |
| 0073_event_question_moderation.sql | 2026-11-07T17:02:09.599954Z |
| 0073_extend_content_report_targets.sql | 2026-11-07T17:17:15.754453Z |
| 0074_event_question_moderation.sql | 2026-11-07T17:17:15.893573Z |
| 0075_dating_match_conversation_lookup.sql | 2026-11-08T06:56:36.794158Z |
| 0077_adult_only_rc1_visibility.sql | 2026-11-08T08:54:18.018611Z |

Schema corroboration in both targets: account_cleanup_outbox and user_ugc_terms_acceptances absent; delete_account_atomic, claim_account_cleanup, finish_account_cleanup, reap_account_cleanup absent from allowlisted public routines. All five INF-08E public routines exist as SECURITY INVOKER, with no function-local search_path setting: g88_slugify, enforce_event_review_update, clear_event_attendee_pulse_share_on_non_going, queue_posthog_subject_deletion, sync_dm_conversation_members. This corroborates absence of current expected INF-08E and C2 effects; not historical byte-level proof.

## MIG-0080 disposition and separate approval

Current execution state on both named projects: NEITHER REGISTERED; EXPECTED EFFECTS ABSENT. Historical execution/reversion and uninspected environments UNKNOWN. Render target binding, backup/restore and complete audit history UNVERIFIED. Recommend conditional forward-only numbering: preserve 0080_function_search_path_hardening.sql (blob 6178ccf19d13de02a550f73569f47afbd1b43115), propose 0081_account_deletion_capability.sql (current 0080 blob 3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0). No rename is authorized by this report. Before implementation confirm actual bindings, no conflicting execution elsewhere, 0081 availability in candidate, SQL byte preservation and dependencies including outbox/legacy 0077. If evidence changes, stop and reassess; no ledger manipulation or historical replay. Production drift remains #1261 reconciliation scope: master guard would reject unknown filenames if invoked on this ledger; no invocation was observed. Both projects lack 0079 despite live source; treat as release blocker, not proof of runtime failure.

## Blocker matrix

| Gate | Disposition |
| --- | --- |
| ARCHIVE-01 / INT-02 | Historical preservation and native Git accepted; independent original file hashes not reverified |
| MIG-0080 current named-target attestation | PASS: both filenames and expected effects absent |
| MIG-0080 historical provenance / numbering | CONDITIONAL; separate approval and remaining scope checks required |
| MIG-0079 | OPEN: both named databases missing ledger row and table |
| Production ledger drift | BLOCKED: 14 ledger-only rows, #1261 |
| INF-01 binding / INF-02 worker TLS ACL / INF-03 Redis isolation | UNVERIFIED |
| INF-04 backup restore | OPEN |
| INT-03 semantic sign-off | OPEN: 28 #1243/C2 conflicts and automatic merge review |
| SEC-ACL-01 | DESIGN READY / NOT IMPLEMENTED |
| SEC-CAP-01 / SEC-SESSION-01 / SEC-PRIVACY-01 | OPEN |
| SEC-02 Sonar findings / SEC-03 LCOV import | OPEN |
| QA-01 physical device / QA-02 real provider | OPEN |
| OFF-01 historical / OFF-01–17 unified | PASS historical / NOT RUN unified |
| Unified candidate | NOT CREATED |
| STG-05 / Google Play production | NO-GO |
| MANY WORLDS | FROZEN |

Documentation exact-head CI must be checked after this commit; this file does not claim future check success. Stability before expansion. Security before release. Product before features.
