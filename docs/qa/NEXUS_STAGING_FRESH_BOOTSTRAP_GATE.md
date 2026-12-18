# NEXUS-STAGING fresh database bootstrap — review gate

## Current reconciliation — 2026-12-06

The historical empty-schema observations are superseded by the managed 71-file ledger in INF-09B. Do not execute a fresh bootstrap on that target.

See [STG-05 blocker tracker](NEXUS_STG_05_BLOCKER_TRACKER.md) and [INF-09C.6](NEXUS_INF_09C6_MODERATION_FALLBACK_REMOVAL.md) / [INF-09C.7](NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md). STG-05 BLOCKED / production NO-GO.

Status: evidence only / NO-GO for live staging deployment. No production data restore.

## Reconciliation — 2026-12-04 (no authorization)

- Pinned [master 1138d428](https://github.com/ValentinGanchevA1/general/commit/1138d4286a62f42612d69f2905a5d4577a319b29) contains 72 SQL files under apps/backend/migrations; highest prefix 0079 is not a count. [#1188](https://github.com/ValentinGanchevA1/general/pull/1188) reports disposable application of 0079 and rerun skip. Source inventory does not establish a remote migration ledger.
- [#1224](https://github.com/ValentinGanchevA1/general/pull/1224) reports a managed staging catalog snapshot of 71 tracker records and no public.account_cleanup_outbox; the effective role grants differed from the disposable rehearsal. Actual runtime credential/role and TLS remain unverified. These observations supersede the earlier empty-schema inventory below; do not assume the target is still fresh.
- [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) reports staging Data API Off per operator and separate Redis configuration; the disposable run at b74183fc passed 19 realtime tests, 7 admin browser tests, 1,515 column checks, 34 baseline and 3 Terms negatives. These are revision-specific results, not current-head or managed-environment certification.
- C2 OPEN / STG-05 NO-GO. Re-attest the exact target and its current ledger before proposing any further migration; never replay a fresh-bootstrap sequence on a nonempty target.

## Historical observations (2026-12-02 EET)
- Existing Supabase NEXUS-STAGING ref `dvpgvchvackudnjyosag`: PostgreSQL 17.12, ACTIVE_HEALTHY; read-only catalog query found zero non-extension public relations and routines, no migration tracker; pgcrypto and PostGIS installed, citext not listed. This is not a full database inventory.
- Render staging API exists at `nexus-staging-api-mp3g.onrender.com`; last inspected billing-suspended, auto-deploy off. Render lists only production g88-redis (also suspended). Dedicated external staging Redis is not independently attested.
- Existing disposable CI evidence: 70/70 source migrations on PostgreSQL 17/PostGIS (run 45013449398, 2026-11-22). Repeat against the selected commit before authorizing a remote bootstrap. Production tracker historically contained 85 names; do not copy, stamp, or reconcile it here.

## Step 1 — review-only inventory
Use a trusted local shell with the staging-only migration-owner connection string injected privately as `NEXUS_STAGING_DATABASE_URL` (not the general DATABASE_URL). Use direct or session pooler port 5432 for the exact project, without URI query parameters. TLS certificate verification must remain enabled; if verification fails, stop and establish the correct CA trust chain rather than disabling it.

```sh
node apps/backend/scripts/staging-bootstrap-preflight.cjs
```

The script uses a default read-only session plus explicit read-only transaction, queries catalog metadata and rolls back. Exit 2 is intentional on every outcome. No migration runner is imported. The approved hostname/role syntax does not attest DNS, credentials, other schemas, custom types, existing users, or provider isolation. Do not treat the output as authorization.

## Step 2 — separate approval before migration
- Pin the source commit and SHA-256 manifest of its SQL files. Repeat disposable CI bootstrap, review SQL and privileges, including extension creation (citext) and any Supabase-specific compatibility.
- Check other schemas, existing custom objects, auth/storage data counts and backup/restore ability; require empty intended application schema and no production data.
- Confirm Supabase Data API is disabled or all exposed app objects have verified grants/RLS and views/functions are not accidentally reachable by anon/authenticated. Review before writing the schema, not after exposing it.
- Use dedicated migration-owner credentials privately. Plan restricted runtime role with necessary grants; do not reuse owner credentials in Render. Approve explicit staging-only migration execution separately.
- Never alter existing production tracker, use production snapshots, or blindly rerun a partially failed migration sequence. The existing runner commits per file, so a failed run may leave partial state. Stop and record evidence before resuming.
- After approval, execute the repository runner against the verified target from a controlled environment, record applied filename set and schema/extension checks, audit access/privileges and verify API data isolation. No command to execute remote migrations is added by this PR.

## Step 3 — runtime readiness
- Resolve Render billing suspension through the account owner, without changing production or auto-deploy.
- Independently verify dedicated staging Redis TLS endpoint and credentials; see docs/ops/NEXUS_STAGING_UPSTASH_REDIS_SETUP.md. Never use g88-redis. No provider provisioning is performed here.
- Pin staging service to reviewed branch; separate JWT signing key, real HTTPS frontend CORS origin, OAuth/Firebase/MapTiler/Maps/notifications/payment/sandbox integrations and storage. Disable or sandbox external side effects. Keep auto-deploy off.
- Check exact runtime DB role/target and Redis identity privately. /health is liveness-only; test DB-backed login, discovery, two synthetic accounts and Socket.IO Pub/Sub before connected QA.
- Only after sign-off set NEXUS_WORLDS_QA_API_HOST and dispatch isolated QA APK; use synthetic users only.

## Acceptance
- [ ] Offline unit tests pass; read-only evidence run from actual staging credential with verified TLS.
- [ ] Pin and rehearse migration baseline; approve remote schema changes.
- [ ] Audit Data API exposure and restricted runtime role.
- [ ] Restore staging API service and attest independent Redis/DB/provider config.
- [ ] Verify runtime smoke and connected QA; no production enablement.

## Follow-up read-only inventory (2026-12-02 EET)
- auth.users count 0; storage.buckets count 0; storage.objects count 0. No user rows or object contents retrieved.
- public schema: anon/authenticated both have USAGE, neither has CREATE. Explicit default ACL entries for postgres and supabase_admin in public grant both roles table SELECT/INSERT/UPDATE/DELETE (and additional privileges), sequence SELECT/UPDATE/USAGE and function EXECUTE.
- This is a confirmed pre-bootstrap exposure risk, NOT evidence that an actual application table is currently exposed. Data API enabled/exposed-schema settings have not been independently checked.
- The intended architecture is NestJS-mediated database access. Before any remote migration, independently verify mobile/web do not require direct Supabase Data API access; if unused, disable it in the staging project only (operator approval). If needed, restrict exposure to explicitly approved schemas/objects and verify RLS/grants and function EXECUTE including PUBLIC defaults. Do not blanket-revoke extension/managed-schema privileges or change production. Review the migration-owner role's effective defaults and any explicit migration grants, not just postgres.
- Review Supabase official guidance: https://supabase.com/docs/guides/api/securing-your-api. No ACL, API setting, auth or storage change performed.
- GitHub Actions combined QA run 46756920652: disposable DB bootstrap, lint/typecheck, mobile Jest and LCOV upload steps passed. Android compile/signature and gate still pending at observation. No remote DB bootstrap.

## Exact migration bytes manifest
The offline audit generates a JSON artifact with full Git commit SHA, ordered SQL filenames, Git blob IDs, byte sizes, per-file SHA-256 and aggregate digest. It reads committed Git blobs, not uncommitted workspace files. It does not connect to a DB or prove migration compatibility. Compare the digest against the reviewed source commit and the disposable rehearsal checkout before approving a remote run.

```sh
node apps/backend/scripts/staging-migration-manifest.cjs HEAD
```

A successful manifest command authorizes nothing. Keep the existing read-only staging preflight exit 2 behavior and review gate. No production credentials are required.

## Security decision — 2026-12-02 EET
- Operator attestation: Data API disabled; exposed schema list unknown. This is not independently verified via management API. Keep disabled; verify again before any remote migration. Unknown schema list is relevant before re-enabling.
- Supabase Security Advisor returned zero lints on the empty staging project. Catalog: 0 app relations/routines, 0 auth users/buckets/objects, 0 public Realtime publication tables, no migration tracker. Zero lints does not certify future objects.
- Current postgres has BYPASSRLS, CREATEROLE and CREATEDB; planned roles nexus_staging_runtime/nexus_staging_migrator were not present in the queried role inventory. Current postgres public default ACL: 24 explicit entries for anon/authenticated alone, independent of Data API toggle.
- Scoped GitHub search found root dependencies @supabase/ssr and @supabase/supabase-js, but no matches for searched REST URLs, SUPABASE_URL, SUPABASE_ANON_KEY or createClient supabase. Not a complete dependency audit. Do not remove libraries or change client configuration on this evidence alone.
- Enhanced read-only preflight now inventories auth/storage/Realtime counts and explicit public-schema default grants of the connected migration owner, including PUBLIC and service_role. Any nonzero count disqualifies the conservative fresh-bootstrap candidate. This is not a full effective-ACL audit (global grants, role inheritance, explicit grants in migration SQL and implicit PUBLIC function EXECUTE need separate review). Always exits 2.
- Migration manifest artifact 15546266726 (run 46758056289, source PR head b3748c4) exists; six workflows passed at that head. Compare manifest content with the rehearsal before authorizing writes.

### Proposed staging-only security preparation (NOT executed)
1. Confirm exact project and Data API toggle; retain screenshot or management evidence, and check any client use of Supabase. Do not touch production.
2. Review migration SQL for explicit GRANT, SECURITY DEFINER, extension creation and role/ownership requirements. Choose migration owner and a dedicated least-privilege runtime login; never connect the backend as postgres.
3. Rehearse removal of automatic table/sequence/function grants to anon/authenticated/service_role for the actual migration owner in a disposable Supabase-compatible environment. Review implicit global PUBLIC EXECUTE separately: schema-local REVOKE does not cancel a global grant. Scope any default-privilege changes carefully; no blanket revocation of existing extension/managed-schema privileges or changes to supabase_admin. Approve an exact staging-only change set before execution.
4. Verify future app objects and effective grants, RLS where appropriate, view security and function permissions. Runtime role must not own app tables, have BYPASSRLS, CREATEROLE, CREATEDB or broad administrator membership. Derive necessary schema USAGE, table/sequence/function privileges from backend access patterns; test using the real runtime role. Keep migration tracker write access separate.
5. Review a restorable backup/empty-baseline recovery procedure and rehearse the exact manifest. Remote migration requires separate explicit authorization. Do not seed real users or enable the Data API to resolve backend connection failures.

Status: SECURITY PREPARATION / NO-GO for remote bootstrap pending owner/ACL review, manifest verification and explicit approval. No SQL writes or provider configuration changes were executed by this review.

### Manifest executable trust
Run the manifest generator on GitHub Ubuntu CI or a trusted Linux/WSL checkout with system Git installed at `/usr/bin/git`. It intentionally does not resolve Git from PATH, inherit caller Git environment overrides, or honor Git replacement objects. Native Windows execution is not supported by this helper; use WSL or CI. The Sonar PATH finding was addressed in code; new analysis is required to confirm closure.
