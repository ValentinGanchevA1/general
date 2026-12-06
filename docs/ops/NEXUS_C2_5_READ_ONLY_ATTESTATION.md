# C2.5 — managed staging read-only attestation (NOT authorized to execute)

Status: PREPARED / BLOCKED. Source evidence: [C2 disposable capability](../qa/NEXUS_ATOMIC_ACCOUNT_DELETION_CAPABILITY.md). This runbook is a checklist for separately authorized observation, not an installer. Do not execute migration 0080, grant privileges, change role LOGIN/password, set secrets, invoke deletion/cleanup functions, run application startup, deploy or merge. No remote SQL is executed by preparing this document.

## 1. Identify the actual target before connecting

Record UTC time, approved checkout SHA, exact deployed commit/service identity, provider project and operator approval reference. Inspect only authorized provider metadata/configuration privately. Candidate staging service nexus-staging-api (srv-dc3ccde8bjmc73f9jieg); Supabase project dvpgvchvackudnjyosag; production project hmtwlkplyjbskljntdkl must be excluded. Another Render PostgreSQL service nexus-staging-db exists; do not infer which database is used. Compare approved host, port, DB and project identity privately with the actual runtime configuration. No URL or passwords in evidence. If target is unknown, mismatched, production, or Render DB (not supported by the present probe), STOP. No IP allowlist expansion or new shell access.

## 2. Inventory and integrity (owner metadata connection only)

After explicit read-only SQL approval and verified staging identity/TLS, use the existing migration inventory and [runtime privilege inventory](../qa/NEXUS_G88_V17_RUNTIME_PRIVILEGE_INVENTORY.sql) as reviewed query sources; inspect each statement first. Use BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY; confirm transaction_read_only; SELECT catalog/ledger metadata only; ROLLBACK in finally. No application row reads or routine execution. Compare exact sorted ledger filenames with the selected source manifest (74 for 861a3b51); preserve historical 73-file prefix digest b4bb70e68b1267efa3b3b91f44b152e94767dbed75cc45ed85cfe5f57720f626. Filename parity does not verify deployed DDL bytes. Record counts of missing/unexpected migrations and existence of 0077 outbox, 0079 Terms, 0080 atomic function. If missing, stop; no repair. Never grant tracker access to runtime.

## 3. Catalog ACL evidence (no SET ROLE, no destructive tests)

Use pg_roles, pg_auth_members, pg_namespace, pg_class, pg_proc, pg_default_acl, aclexplode and has_*_privilege to inspect metadata only, in the same read-only transaction pattern. First establish existence of roles/objects; if missing, report unavailable rather than calling helpers on absent names.

- Runtime login: exact identity, restricted attributes, expected inherited runtime rights, no migrator/owner membership, public CREATE/ownership/tracker access denied; compare full effective table/column/sequence/function ACL against reviewed manifest, including inherited/PUBLIC/default grants.
- Deletion owner: nexus_account_deletion_owner must be NOLOGIN, non-admin, no incoming/outgoing memberships, no schema CREATE; compare explicit column/table privileges with qa-gate-2-3d-http.cjs; no unrelated object grants. Check exact function signature delete_account_atomic(uuid,text,integer), owner, SECURITY DEFINER and fixed search_path; verify function body against reviewed source privately. Public/extensions must not be writable by untrusted roles, including legacy trigger dependencies.
- Deletion login: nexus_staging_deletion_worker, restricted non-owner; no direct application table/column privileges, schema CREATE, sequence access, tracker, role escalation or unrelated routine access. Only the intended capability may be executable among application routines. Check PUBLIC/anon/authenticated/service_role/runtime/cleanup denied deletion EXECUTE, including effective privileges and exposed schemas.
- Cleanup login: nexus_staging_cleanup_worker, restricted non-owner; only claim/finish/reap application routines, no direct outbox DML or user reads, no deletion capability or migrator membership. Cleanup routines currently have migrator ownership; record this, not a dedicated cleanup-owner sign-off.
- Inspect default ACL (global and schema scoped), RLS/managed API policy and actual Data API setting via operator evidence. Do not enable/disable RLS or Data API. No claims based solely on role names.

Catalog evidence is not an actual login test. A missing role/function, unexpected privilege or unreviewed ACL is a blocker; no automatic grants/revokes.

## 4. Runtime and provider isolation

Follow [runtime attestation](NEXUS_STAGING_RUNTIME_ATTESTATION.md) only after separate authorization. It requires the reviewed source available on the actual service and verified allowlists. No deployment to make it available. PostgreSQL client certificate validation AND observed session TLS, restricted role, Redis approved separate Upstash instance, verified TLS/PING. CLI exits 2 even when checks pass. No production credentials. Distinct hostnames alone do not prove instance/credential isolation. The existing probe covers the API login only, not worker login or their actual pools. Worker connection identity/TLS checks require a separately reviewed read-only probe; do not enable ACCOUNT_CLEANUP_ENABLED or use Nest startup. Verify worker URLs target the same approved DB, distinct identities/credentials, required-worker flag true; record booleans only. If worker roles or secrets are absent, do not create them. No S3/Redis mutation, provider erasure test or queue claim.

## 5. Evidence report (null = not checked)

Record exact source/deploy SHA, manifest digest, provider target reference, operator approval reference and timestamps. Report only boolean/count/enum evidence: targetVerified, migrationParity, ownershipVerified, runtimeAclVerified, deletionOwnerVerified, deletionWorkerAclVerified, cleanupWorkerAclVerified, providerApiIsolationVerified, runtimeTlsVerified, workerTlsVerified, redisIsolationVerified, recoveryEvidenceReviewed. Avoid raw connection strings, credentials, user data, cert contents or raw exceptions. Keep source/fixture evidence separate from managed observations. Historical 71-file ledger/disabled API login observations require fresh verification.

## 6. Decision

Any false/null required check => BLOCKED_REMEDIATION_REVIEW_REQUIRED. Even all true => READ_ONLY_ATTESTATION_COMPLETE_REVIEW_REQUIRED, not remote sign-off. Account deletion compromised-worker authorization, concurrency/fencing, external erasure/retention, Sonar individual review, full product and device QA remain separate acceptance gates. STG-05 NO-GO until explicit owner approval of all applicable gates. No merge/deploy or writes as part of this runbook.

## 7. C2.5-A operator evidence / C2.5-B source remediation — 2026-12-06

Operator reports database target `supabase-staging`, Redis provider `dedicated-upstash`, TLS scheme `rediss`, worker configuration `unknown`. These are operator declarations, not technical runtime observations; all required managed boolean checks remain null. Disposition BLOCKED_REMEDIATION_REVIEW_REQUIRED. No remote authorization.

Source review at f53eb64bbbd17cc5ecfe988acef9b0ceb8c0c905: deletion worker uses a distinct pool and checks identity and partial capability ACL; legacy fallback remains if required-worker flag is absent; cleanup runner is opt-in and checks identity but not full effective ACL. Existing API probe does not cover workers. The URL validator compares encoded passwords; the new review-only worker probe compares decoded passwords across all three identities, pins project/endpoint/role, refuses disabled required-worker or cleanup configuration without changing either flag, and verifies TLS and restrictive catalog predicates. This is diagnostic only; runtime legacy semantics and ACL enforcement remain unchanged and require separate review. No claims of actual worker activation, process isolation, complete ACL, credential ownership, provider erasure or managed migration parity. Missing settings/ACL block review; no automatic fix. Do not copy secrets. See runtime attestation runbook for manual-only worker mode. CI test execution pending exact-head verification.
