# INF-09C.7 — Linked-wave concurrency

Status: disposable regression PASS at source head `595ae792127f8ff30234ca3f117262df9e63b1ce`; disposable acceptance PASS at source head `42b2dbe2092bed2a98a15e95392f965052af878f`.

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

## Final disposable evidence

- [Run 47583110679](https://github.com/ValentinGanchevA1/general/actions/runs/47583110679): all three jobs passed; 645/645 Jest tests, including 97/97 Gate 2.3D tests.
- Checkout `6ed676d177fb31c57d02b90c138af5826d0223b0`.
- Legacy audit: `legacyConsumers: 0` in apps and packages excluding token declaration.
- INF-09C.7 JSON marker emitted with all five acceptance flags true.
- Evidence applies to the validated source head, not automatically to subsequent commits. Full PR CI remains a separate check.
- No managed database mutation, remote grant/revoke, migration, deployment or merge is authorized. STG-05 BLOCKED; production NO-GO.
