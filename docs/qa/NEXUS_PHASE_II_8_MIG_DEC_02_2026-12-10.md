# NEXUS Phase II.8 — MIG-DEC-02 source checkpoint

Owner approval: 2026-12-10, validation-only. SQL is authored but has not been executed.
0082 blob: 70152bb637c88b872fbc21178779d9536b9f6da9. Prior 75 paths/blobs are preserved.

## Design decisions
- One persistent registry per exact canonical media URL; additional live state prevents premature deletion.
- Store owner, URL and object key; SQL validates syntactic S3 URL and owner path, actual configured bucket/region must be verified by the worker.
- Permanent URL uniqueness is a write fence, including after completed jobs. Historical same-owner duplicates are grouped. Malformed historic URLs block migration, not silently rewrite.
- Trigger-based registration and transactional enqueue for expiry, manual, moderation and hard/cascade removal; no resurrection or media/author reassignment.
- Claim only when no nondeleted story references the URL, including expired stories still available to archive queries.
- Non-login owner guard locks trigger writes and worker functions until separately reviewed disposable owner/privilege provisioning. No provider grants or role creation.
- No FK to stories/users; retain retry state across deletion. Bounded lease, retry and reap. Completed state is storage request completion, not proof of physical erasure of versioned objects.

## BLOCKERS — do not execute as standalone production migration
- Existing StoriesCleanupService still invokes S3 directly; replace this path with expiry-only marking plus verified function-only worker before runtime acceptance. No bypass or disable-to-pass.
- Dedicated owner/worker provisioning, helper EXECUTE/ownership, narrow SELECT(media_url,deleted_at) on stories and outbox ACL require disposable review.
- Historical migration gate is pinned to 74; unified gate must explicitly test all 76 and the two new triggers, not silently relax assertions.
- Test malformed history rollback, concurrent duplicate insert, shared active references, all deletion paths, transaction rollback, expired leases, attempt 8 reap, stale token, role denial, provider partial failure/restart, worker canonical bucket binding, S3 versioning/late upload and signed URL lifetime.
- Existing historical noncanonical media require a separately reviewed reconciliation decision; no managed query performed.
- STG-05 BLOCKED; Production NO-GO. No deployment, merge, credentials, managed ACL or remote SQL.
