# NEXUS-STAGING fresh database bootstrap — review gate

Status: evidence only / NO-GO for live staging deployment. No production data restore.

## Observations (2026-12-02 EET)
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
