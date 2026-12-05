# INF-09C — Privileged worker and moderation candidate

## Current reconciliation — 2026-12-06

The identity descriptions below are historical candidate contracts. Legacy moderation binding and pending linked-wave concurrency statements are superseded for disposable application acceptance by INF-09C.6 and INF-09C.7. Managed identities and row/state authorization remain separate gates.

See [STG-05 blocker tracker](NEXUS_STG_05_BLOCKER_TRACKER.md) and [INF-09C.6](NEXUS_INF_09C6_MODERATION_FALLBACK_REMOVAL.md) / [INF-09C.7](NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md). STG-05 BLOCKED / production NO-GO.
Pinned source 21cbf721e0e39299e84c7c132cc10d2046cf5786; disposable only. No provider authorization.
 
## Identity contracts
- Account deletion: existing AccountDeletionWorker distinct URL validation and fail-closed ACCOUNT_DELETION_REQUIRE_WORKER; Gate 2.3D uses nexus_staging_deletion_worker. Explicit locks need one UPDATE column on users/conversations. Seven scoped relations, no general token or queue read. Separate cleanup worker uses only existing queue function EXECUTE.
- Moderation: existing ID and content report paths use MODERATION_DATA_SOURCE; Gate 2.3D wires a fixture pool. EventReviewsService listReports/hide still use general db. Candidate event grants use events(id)/UPDATE(updated_at) for lock, event_reviews SELECT(id,event_id,hidden_at)/UPDATE(hidden_at), event_review_reports SELECT(id,review_id,reason,created_at). Do not grant hidden_at to general runtime.
- Analytics: PostHogPrivacyService currently uses injected default DataSource for enqueue, claimPending, syncSubmitted, markSubmitted, scheduleRetry. Candidate worker gets retention INSERT(provider,kind,cutoff_at), SELECT of referenced/returned fields, UPDATE of lifecycle fields; no subject_hash INSERT or UPDATE, no DELETE, no user/token access. Subject enqueue stays on runtime and account-delete trigger identities. Column ACL does not restrict literal values or enforce lease/state transitions; row-level/state isolation and provider credential separation remain open.
- Role names nexus_qa_moderation and nexus_qa_analytics_privacy are disposable fixtures; no managed login or credential is provisioned. Event moderation and analytics application pool routing remain pending. Existing moderation binding in test is not evidence of production configuration.

## Linked-wave FK
Gate 2.3C tests a historical naive DELETE without unlink and expects 23503; it manually unlinks in fixture. Current account-deletion-worker.ts locks DM conversation rows, unlinks waves, nulls reviewed_by, deletes DM, enqueues cleanup, deletes user within one transaction. Gate 2.3D invokes that application worker, including injected failure. New assertions prove the actual linked wave reference is restored on rollback and the departing user's wave disappears on successful deletion. No historical migration or FK change. A separate concurrent writer/lock race acceptance is still open.

## Acceptance
Three role contracts across 63 relations/505 columns and analytics sequence; independent loopback logins, negative cross-role operations, synthetic analytics lifecycle (no provider calls), event moderation SQL shape with no matching rows, actual Gate 2.3D HTTP deletion regression. Catalog scope excludes extension-owned objects. Not exhaustive schema/function ACL, per-row authorization, application routing, provider TLS or managed backup acceptance. STG-05 BLOCKED / production NO-GO.
