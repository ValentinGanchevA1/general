# INF-09C.7 — Linked-wave concurrency

Status: disposable regression PASS at source head `595ae792127f8ff30234ca3f117262df9e63b1ce`; final sign-off pending refreshed CI and legacy consumer audit.

Disposition: `DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION`. STG-05 BLOCKED; production NO-GO.

## Confirmed evidence

- [Draft PR #1243](https://github.com/ValentinGanchevA1/general/pull/1243)
- [Staging Role Disposable Rehearsal 47582210400](https://github.com/ValentinGanchevA1/general/actions/runs/47582210400): 3/3 jobs passed.
- [Disposable roles job 145869026059](https://github.com/ValentinGanchevA1/general/actions/runs/47582210400/job/145869026059): 645/645 Jest tests across 48 suites, including 97/97 Gate 2.3D tests.
- PR test-merge checkout: `5ec188220f6313aafded09e518d76af49f0bdbd8`.
- 74 migrations; independent manifest SHA-256 `8186a79ef55123ee5c7fa32a9f0a0ab4ffc62bf7bee04832298013a8a10ea9fb`.
- 7581 role ACL checks, 7572 table/column grant-option checks, 34 negative SQL checks, four independent logins.

## Acceptance coverage

The restricted-runtime wave writer and deletion worker use independent PostgreSQL sessions; a separate blocker session enables the deletion-first schedule. Actual blocking relationships are checked using pg_blocking_pids, not sleep alone.

- Wave-first: committed wave survives injected deletion rollback; user and conversation remain; no cleanup outbox entry. Retry deletes the account and conversation, removes linked references, and persists exactly one cleanup job.
- Deletion-first: a blocked late wave insert fails with SQLSTATE 23503 after deletion commits; no linked orphan remains; exactly one cleanup job persists.
- Harness verifies four queued jobs across two HTTP and two concurrent deletion scenarios, and no cleanup job for a surviving account.
- No production worker, ACL, rate-limit or historical migration changes in the concurrency test commits.

## Pending evidence

- Dedicated INF-09C.7 JSON marker added at `f827e9b2cb757a20e3fd6927144a1832b1ed2af0`; refreshed run must confirm emission.
- Legacy consumer checkout audit added at `e674c8c298804f73f4966c5aaf6f70151961f3e3`; scope apps and packages excluding the legacy token declaration. Zero consumers not yet confirmed.
- Final CI and sign-off on latest head. No managed database mutation, remote grant/revoke, migration, deployment or merge is authorized by this evidence.
