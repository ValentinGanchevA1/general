# NEXUS controlled staging activation

**Decision: HOLD.** This is an approval sequence for staging only. Record decisions against immutable artifacts. A missing approval, unexpected privilege or unproven safety requirement stops the sequence.

## 0. Review the release candidate

Record master, all four upstream PR heads and bases, the consolidation head, its synthetic PR merge SHA, run/job IDs, and the intended staging image digest. Compare the candidate with current master. On December 3, 2026, the stack forked from `b5dbe1c0890aba2eda72804a7855aec65c8ec091` and master was at `c7e0d161f83b931ab573d4eb9832081cc180f447`. Preserve the Android and Render build supply-chain fixes from master in the eventual release candidate and retest that exact candidate. Keep every PR draft during rehearsal.

Verify all 71 baseline Git blobs against SHA-256 manifest `b9e946810c86b0ae9809b09732d8a5079904f405ff58ef7f24a9f6ab3f16c5a1`. Record a separate SHA-256 per reviewed proposed SQL file and the exact database state each file expects. Rehearse on restored disposable PostgreSQL 17/PostGIS and isolated Redis with dummy credentials. Require the complete ACL matrix and successful rollback rehearsal before approval to change staging.

## 1. Approve read-only provider verification separately

The staging owner and security reviewer must authorize the named operator, target, access surface and expiry. Capture a sanitized inventory in the restricted change record.

| Surface | Required evidence |
| --- | --- |
| Project and network | Staging project/account, region, database name, direct/pooler hosts and ports, pool mode, DNS/TLS hostname and trusted CA. Confirm service identity from the same connectivity path the application uses. Confirm production endpoints and credentials are excluded. |
| Database | PostgreSQL/PostGIS versions, schema and migration ledger, owners and creators, role login flags and memberships, effective schema/table/column/sequence/function privileges including PUBLIC and defaults, RLS policy/force settings, extensions/search paths, triggers, FK actions and security-definer owner/search paths. Include inherited grants, roles reachable via SET ROLE, and all objects reachable through views. |
| Data API | REST and GraphQL exposed schemas, grants and RLS for anon/authenticated/service_role, routine execute permissions and exposed views, especially owner-executed views. Exclude account_cleanup. Any proposed provider policy change needs separate change approval and a documented reverse action. |
| Storage and Redis | Account, endpoint, bucket, region, versioning, Object Lock, replication, lifecycle, IAM for the five cleanup prefixes, signing lifetimes, multipart support, maximum request lifetime, all independent writers and Redis namespace/TLS/TTL. Inventory the provider control that fences or bounds late storage writes. The application Redis fence covers presence. Demonstrate durable handling of failed and retained versions in a separately approved QA exercise. |
| Billing and analytics | Staging Stripe mode and webhook endpoint, secret references, the restricted API key permission to list subscriptions for the linked customer, ordering and repeat-delivery evidence, orphan customer procedure, external deletion queue and its operator. Confirm synthetic QA accounts and isolated destinations. |

After read-only authorization, run the reviewed `apps/backend/scripts/nexus-data-api-acl-attestation.sql` as a single catalog query against the nominated PostgreSQL 17 target. Confirm the result has zero rows after overlays in the disposable rehearsal and after approved staging SQL. Before overlays, record rows as drift to reconcile against the reviewed ACL manifest. The query checks direct, inherited and SET ROLE paths for the three database API roles against application relations, sequences and routines in public and account_cleanup, shielded schema access, and the migrator's application defaults. Inventory extension objects, other creators and other API roles separately. The query does not inspect the provider's exposed schemas or establish REST/GraphQL reachability.

Verify TLS hostname and CA with the scoped staging target. Preserve redacted fingerprints and public certificate metadata. Keep raw DSNs, secrets, tokens and personally identifiable records out of the evidence record. A read-only approval covers inventory only.

## 2. Approve restore drill and recovery point

The CI dump/restore smoke reconstructs a second database in the disposable PostgreSQL cluster and compares its migration ledger, a queued cleanup fixture, and the application Data API ACL. The logical rehearsal reuses synthetic cluster roles. A separate CI physical rehearsal verifies a PostgreSQL 17 base backup, copies disposable WAL to an isolated loopback instance, and replays to a named recovery point between two changes to the same cleanup job. It checks the recovered queue state, migration ledger and API ACL. This supplies local WAL replay evidence. Managed backup inventory, staging WAL retention, time-based recovery and a traffic switch each need provider-specific evidence. Independently validate staging backup availability, role and settings recovery, WAL retention and recovery to an exact UTC point in a separately approved restore drill.

Identify backup ID, retention, recovery point UTC and expected loss window. Restore to a new isolated target with dummy endpoints and egress disabled. Verify the migration ledger and its baseline hash, privileges and owners, row-count queries, representative FK/trigger behavior and isolated application startup. Record restore and validation duration, RTO/RPO, how to switch traffic and how to reconcile writes since the point. Review provider-specific restore procedures with the owner before approving a recovery plan. Database PITR cannot reverse deletion of storage versions, Redis data, sent mail or Stripe operations.

## 3. Approve the reviewed database change

The database owner and security reviewer approve the exact transaction bundles, principals and authorized staging target. Pause staging writes and jobs. Capture recovery marker, lock timeout and before-state ACL/ownership/DDL inventory. Stage distinct NOLOGIN roles with explicit restricted attributes and no inherited roles. The checked-in rehearsal fixture contains grants and bootstrap operations for disposable use. Build a separately reviewed staging manifest for the intended existing schema, including the exact Grant/Revoke SQL, and exclude fixture roles, temporary triggers, grants of convenience, and test data.

Apply in this order, only after the staging database change approval.

1. Reconcile pre-existing owners, schema privileges, defaults and baseline runtime ACL to the separately reviewed staging manifest. Compare Gate 2.3C's manifest and the reviewed runtime extension/deletion grants to the actual catalog. The disposable stages are reference inputs. Stop if staging does not match the reviewed starting state.
2. Apply `gate-2-3e-account-cleanup.sql` as approved owner. Verify schema ownership and job privileges.
3. Apply `gate-2-3e-story-moderation.sql`, then `gate-2-3e-runtime-acl.sql`. Verify story trigger behavior and role boundaries.
4. Apply `gate-2-3f-privileges.sql`, then `nexus-final-security.sql` from the exact candidate. Verify story routine signatures, ownership and execute ACL, cleanup and analytics queue privileges, billing column permissions, the discovery view invoker option, effective view access at table and column level, and the notification token, preference and cap column grants.
5. Verify the effective catalog before introducing application traffic. Require exact expected role attributes, no drift, no PUBLIC/Data API access to protected objects, and runtime negative privilege checks.

The last two scripts contain their own transaction delimiters. Review the earlier scripts in explicit independent transaction bundles and execute each with fail-on-error. The scripts are forward-only and assume they have never run. Failed uncommitted transactions can roll back. After a commit, use the reviewed object and ACL reversal manifest or the recovery procedure. Preserve queued cleanup obligations across rollback. Never drop pending queue state as a routine reversal.

## 4. Approve credential provisioning

The secret owner provisions independent runtime, moderation, story operations, billing, deletion, cleanup and analytics privacy credentials through restricted secret channels. Keep migration owner credentials outside application services. Scope cleanup DB, Redis and S3 credentials to the isolated worker identity. The API needs its configured SQL roles for the relevant operations, so an API-process compromise can expose multiple roles even when compromise of one credential is contained. Record secret references, readers, rotation procedure and independent audit ownership. Keep role logins disabled until the next approval.

## 5. Approve staging LOGIN activation

Approve roles individually. Record pre/post role attributes, allow-listed access path and authenticated current/session identity under verified TLS. Fail closed if privilege inheritance or target checks differ. Confirm that operational activation does not implicitly release a deployment or enable a scheduled worker.

## 6. Approve staging configuration changes

Approve the staging-only revision including validated runtime and restricted DB URLs, mandatory deletion worker mode, `ANALYTICS_PRIVACY_DATABASE_URL` and `ANALYTICS_PRIVACY_REQUIRE_RESTRICTED_ROLE=true`, isolated Redis, staging-only Stripe and storage, and worker timeout/alert settings. Bind the worker with `AWS_S3_BUCKET`, a separately inventoried matching `ACCOUNT_CLEANUP_EXPECTED_S3_BUCKET`, and the approved 12-digit `ACCOUNT_CLEANUP_EXPECTED_S3_OWNER`. Verify effective credentials, AWS partition and region against the inventory. The cleanup process excludes endpoint overrides. Keep live PostHog processing disabled until its provider-specific deletion and reconciliation evidence is approved. Store secret references only. If the hosting platform would auto-redeploy or activate a worker when configuration changes, keep the revision unapplied until both configuration and deploy are separately approved.

## 7. Approve deployment

Confirm exact artifact digest, candidate SHA and recorded successful checks. Stage API and worker deployment separately, with traffic and jobs paused until gates allow them. Verify health, restricted role startup and worker heartbeat in the approved environment. Keep prior compatible artifacts/configuration and a pause procedure ready.

## 8. Approve synthetic staging QA

Approve the named fixture accounts, storage prefixes, Redis keys, test webhook events and bounded writes. Verify authenticated and negative HTTP/Socket.IO paths, billing role isolation, webhook replay, competing deliveries, provider read failure and retry, moderation, account-delete atomic enqueue, lost leases, post-window uploads and final reconciliation, exact version/delete-marker behavior, and cleanup alert routing. Include a scoped digest QA approval before enabling the schedule. Verify that only authorized synthetic recipients receive a digest and that failed or skipped delivery contributes zero to the sent count. Acknowledge irreversible fixture version deletion explicitly. Require a separate signoff to expand traffic or activate scheduled cleanup after QA.

## Abort and rollback

Abort on target or TLS mismatch, missing evidence, unexpected migration history or object owner, inherited grants, Data API exposure, build or rehearsal failure, new authorization bypass, inability to bound late writes, failed restore, queue age/lease alarm, or an unexpected external write. Stop rollout, close traffic, pause workers and revoke login/rotate affected credentials under the incident approval. Preserve queue state and logs. Restore previous configuration and artifacts if compatible with committed database changes. If incompatible, use the reviewed reversible ACL/DDL changes while traffic is closed. For unrecoverable drift or data loss, restore to the pre-change recovery point on an isolated target, reconcile post-point writes and outstanding cleanup obligations, verify integrity, then switch only with owner approval. Reconcile storage, Redis and Stripe separately. Escalate unresolved provider mutations to the provider owner. Apply no changes to production.

## Evidence template

| Item | Required record |
| --- | --- |
| Approval | Gate, exact scope and target, operator, independent approver, decision, UTC timestamp and expiry |
| Artifact | PR, base/head and merge SHA, image digest, path and SHA-256 for each SQL file, baseline hash, validation run/job |
| Inventory | Sanitized endpoints, service and role names, TLS evidence, ACL/RLS report reference, storage and Redis policy references |
| Execution or rehearsal | Start/end UTC, recovery marker and backup ID, before/after catalog comparisons, failed checks and dispositions |
| Rollback | Activation order reversed, reversal or recovery artifact ID, queue reconciliation evidence, producer and reviewer |
