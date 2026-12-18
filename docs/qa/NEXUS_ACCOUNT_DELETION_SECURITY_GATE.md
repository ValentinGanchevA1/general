# NEXUS account deletion — security and reliability gate

Status: **partial mitigation / NO-GO for restricted-role staging rollout**. Source reviewed at `2ace68a1c7fefd00d962b1bf9c3f82111fa1f367`. This PR only moves external presence/media cleanup after successful database commit and tests failure ordering. It preserves the HTTP 204 contract and existing confirmation/password checks. It does not grant DELETE to the common runtime role, change schema, create a worker, or certify durable deletion.

## Historical source behavior (original partial mitigation)

- `apps/backend/src/modules/users/users.controller.ts` 179–187: JWT-guarded DELETE /users/me, identity from CurrentUser, explicit confirmation, age-bootstrap exemption, HTTP 204.
- `apps/backend/src/modules/users/users.service.ts` 155–203 before this change: lookup active account and password check when password hash exists; OAuth-only account uses existing authenticated session; presence and S3 cleanup before transaction; DELETE conversations by participant_ids and DELETE users. Current #1204/#1205 restricted candidate denies both table DELETE privileges.
- `apps/backend/migrations/0038_conversation_kind_members.sql`: group created_by uses ON DELETE SET NULL, membership references users ON DELETE CASCADE. `0067_group_conversation_legacy_participant_isolation.sql`: group participant_ids must be empty. Therefore legacy array DELETE is not a group-owner succession policy. Verify active group ownership, membership, shared messages, recipient retention and FK behavior with two synthetic accounts and a third member before designing deletion semantics.
- `apps/backend/src/common/s3.service.ts` 259–287: lists user prefixes and sends DeleteObjects, counts requested keys; response Errors, versioned objects, late presigned uploads, durable retry and retention must be reviewed. Do not equate attempted deletes with confirmed erasure. No verified sweeper evidence in this audit.
- Mobile `authSlice.ts` deleteAccount thunk treats successful DELETE as session termination; a failure keeps the session. Any future accepted/queued API response needs an explicit compatibility plan for existing clients.

## Target design proposal (not implemented)

Prefer a dedicated deletion worker and transactional outbox with independently restricted DB and object-store permissions. Avoid granting the common runtime role broad users/conversations DELETE merely to make startup pass.

1. Authenticate subject from JWT, require existing confirmation, define recent reauthentication for password and OAuth accounts. Do not accept arbitrary target user IDs. Within a locked transaction, recheck account state and credential version; durably record a unique idempotent request; revoke/fence sessions and write paths atomically with the deletion-pending state. Verify JWT, refresh, socket rooms, location/discovery and presigned upload revocation behavior. Do not mark the request complete before durable acceptance.
2. Dedicated worker claims bounded jobs with a lease, retry/backoff and safe recovery after crash. Keep identifiers to the minimum needed, do not persist passwords/tokens or raw provider errors. Define a deletion-specific privilege matrix and no owner/admin membership. Runtime only requests authorized deletion; worker has explicitly reviewed table and object-prefix privileges.
3. Review relational plan for all foreign keys and non-FK references, group owner succession/empty groups, messages and reports/retention. Avoid cross-account data loss. Commit relational changes and an independent durable media-cleanup task together. Preserve required job identity after user row deletion without accidental cascade. Ensure S3/Redis work can be retried idempotently; account cannot become accessible again while cleanup is pending. Handle per-object failures, late uploads and versioning where applicable.
4. Only finalize on verified relational, media and session postconditions; record minimal audit outcome, retention and escalation policy. Decide API response/status and older mobile-client compatibility before enabling. No destructive remote commands in this design.

## Acceptance gates

- Wrong confirmation/password, expired/replayed authentication, concurrent password reset, duplicate requests, foreign account target, concurrent sessions and socket activity.
- DB denial/rollback/commit failure causes no premature external cleanup (this slice adds regression tests). Ambiguous commit/network failures require explicit recovery semantics.
- Crash after durable commit, provider failure/partial batch error, worker retry, expired lease, duplicate execution, late upload and cleanup confirmation.
- Two/three synthetic-account DM and group-owner deletion: unaffected peers, normalized memberships, cascade/retention and remaining owner behavior verified.
- Runtime denied direct destructive privileges; worker may only process an authorized job and cannot perform schema DDL, role escalation or unrelated destructive operations; least-privilege review and negative tests required.
- Existing app account deletion remains enabled. Do not deploy a role that breaks it. Review legal retention and privacy policy with release owner. No production deployment, flags, remote role or database changes.

## Limits of this patch

Moving external cleanup after commit prevents premature media deletion when a known DB transaction fails. It does not make external cleanup durable, resolve group-owner succession, close credential races, address ambiguous commit outcomes or solve restricted runtime compatibility. A crash or S3 failure after commit can still leave orphaned objects. Keep the staging rollout blocked until those decisions and tests are completed.

## Credential snapshot locking follow-up
Source reviewed at 9265d51aaa87c2ff4f6d941cff497ef13fce54fa. PasswordResetService.confirmReset locks the user row before updating password_hash and incrementing auth_version. Previously deleteAccount verified the password outside its deletion transaction and could continue after a concurrent credential change. This patch selects the active user credential snapshot, performs the existing password verification, then locks the same active row inside the delete transaction and rejects a missing row or changed password_hash/auth_version before either DELETE. The lock is held until commit or rollback. The existing external-cleanup-after-commit order is retained. Tests cover a changed version, changed password hash (including OAuth-to-password transition), and disappearance before lock; no destructive SQL or external cleanup is attempted in those cases. The new error asks the client to authenticate again, retaining the existing error response format.

Limits: this only closes the interval between snapshot verification and deletion under the row lock. JwtStrategy currently validates JWT expiry/signature and maps sub/email, without an auth_version claim or DB version check. AuthService refresh tokens are versioned, but access-token revocation and OAuth recent reauthentication are not solved. The HTTP 204 contract is unchanged. No durable outbox, session fencing, dedicated deletion role, group policy, migration or provider changes. Restricted-role staging rollout remains NO-GO. A real PostgreSQL concurrency test is still needed; Jest mocks verify branch ordering, not lock scheduling.

## Current C2 disposition

The earlier proposed outbox and dedicated worker design is partially implemented by 0077/0080. Real disposable HTTP deletion, credential snapshot lock, group successor, relational rollback and function-only worker checks passed on head 861a3b51. See [exact evidence](NEXUS_ATOMIC_ACCOUNT_DELETION_CAPABILITY.md#c2-evidence-reconciliation--2026-12-06). The old text is historical, not the latest source description. Independent one-time authorization for a compromised worker, full concurrency, provider erasure, versioned objects, late uploads, process isolation and managed ACL sign-off remain open. No remote authorization.

## REM-02.1-A — deletion challenge lifecycle regression candidate

Baseline: `6d0ac08a333c5794ccc251da12edec190a434cc9`. Authorized scope: disposable Redis only, mock account lookup and email delivery. DC-01–DC-16 cover issuance, expiration, cooldown, hourly limit, failed attempts, user/epoch/ID binding, concurrent consumption, replay, replacement, failed delivery, readiness, unavailable Redis connection, ineligible account and controller DTO/forwarding. TTL boundary is accelerated by fixture operations; no production clock or provider is touched. CI selector is explicit and opt-in; regular Jest runs skip this isolated suite. No migration changes. Test results are **PENDING** until the new exact-head CI logs establish execution of all sixteen cases. Mobile compatibility, managed runtime, SonarCloud import and formal acceptance remain open. STG-05 BLOCKED; no remote authorization.
