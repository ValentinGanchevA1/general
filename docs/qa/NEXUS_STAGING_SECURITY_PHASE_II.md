# NEXUS-STAGING Security Hardening Phase II — review only

**NO-GO for remote SQL, role creation or deployment.** This draft prepares review evidence; it does not change any provider settings or database. #1200 merged at 38dff246 with six CI workflows and Sonar gate PASS. NEXUS-STAGING ref: dvpgvchvackudnjyosag. Data API disabled per operator attestation, exposed schemas unknown. Previous catalog evidence: empty app/auth/storage, 24 postgres default ACL entries for anon/authenticated, postgres BYPASSRLS/CREATEROLE/CREATEDB. Dedicated role names not observed. Recheck before any change.

## Exact migration security review
The CI index verifies worktree SQL bytes against the SHA-256 manifest, then lists line-level markers for ACL, RLS, SECURITY DEFINER, extensions, role/ownership, search_path, views, routines, triggers, dynamic SQL, and managed schemas. It is lexical (comments, literals and dynamic SQL may produce false positives; unrecognized syntax may be missed). It is not a SQL parser, cannot attest security, and a zero count is not clearance. Review every flagged statement and manually inspect each migration. No SQL content or credentials are emitted. Compare the manifest against the disposable rehearsal (71/71 migrations on previous integration head c53f691, run 46756920652).

## Role decision
- Keep postgres for controlled administration and extension setup, not runtime. Initial 0001_initial.sql calls CREATE EXTENSION IF NOT EXISTS postgis CASCADE, pgcrypto, citext; PostGIS/pgcrypto were observed installed, citext was not. Verify extension namespace/search_path, ownership, and privilege behavior on a disposable Supabase-compatible target. Do not assume a restricted migrator can install extensions; do not grant it broad admin privileges to make CI pass.
- Proposed app schema owner/migrator: nexus_staging_migrator; dedicated login or NOLOGIN owner with separate controlled login and SET ROLE, decision after rehearsal. No superuser, CREATEROLE, CREATEDB, BYPASSRLS. Grant only schema creation/access and extension usage needed by reviewed migrations. If the existing migration runner cannot safely operate under that identity, stop and revise the plan; do not silently fall back to postgres.
- Proposed backend login: nexus_staging_runtime; no ownership, migration tracker writes, DDL, admin memberships, or BYPASSRLS. Set a reviewed search_path and grant only necessary relation DML, read-only views, sequence USAGE and selected routine execution. No access to auth/storage/vault unless specific reviewed backend use requires it.
- Never store passwords, connection strings or role secrets in the repository. Use provider-supported secure secret handling; test both actual identities privately.

## Proposed SQL fragments (review examples ONLY; not executable as a deployment)
For a newly created dedicated migration owner, rehearse the following default grants policy. Role creation, credentials and extension preparation are intentionally not provided as an executable remote script.

```sql
ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, service_role;
-- Global implicit PUBLIC EXECUTE must be removed at the dedicated-owner level.
ALTER DEFAULT PRIVILEGES FOR ROLE nexus_staging_migrator
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
```

These examples affect future objects of that specific role only. They are NOT sufficient to remediate existing objects, global role grants, role inheritance, explicit migration grants, managed extension objects or objects created by another owner. Do not execute them against postgres or supabase_admin indiscriminately. Review global and schema-local defaults, effective privileges and role memberships; verify Data API remains disabled. No blanket grants on all tables to runtime. No blanket RLS flip: NestJS uses its own JWT authorization; direct Data API access must remain denied and any intended RLS policies require two-account tests. For future views/functions evaluate security_invoker, search_path and SECURITY DEFINER exposure separately.

## Disposable rehearsal acceptance
1. Pin manifest and source commit; verify clean SQL bytes and review index. Rehearse on isolated disposable PostgreSQL 17/PostGIS and, separately, provider-compatible schema/role environment.
2. Before migration, confirm no app objects, no auth/storage data, no production data, no conflicting migration owner, known provider settings and restorable backup/empty reset plan. Confirm TLS and exact endpoint using #1200 preflight. Existing preflight checks postgres direct/session-pooler only; extend and review it for the selected dedicated migrator identity before using that identity. Never relax allowlist.
3. Validate extension creation/namespace and public schema privileges. Verify no dangerous effective default grants before creating objects. Rehearse negative checks under anon/authenticated/service_role; include role membership and PUBLIC grants.
4. Execute only approved migration baseline in disposable environment, compare exact tracker names and hash manifest, then inventory each app table/view/sequence/function and record owner, grants, RLS, security mode. Test runtime CRUD with synthetic accounts, tracker write and DDL denial, no direct API access, no unintended cross-account reads, Socket.IO access/revocation. Derive a relation-by-relation privilege matrix from actual backend queries/jobs; do not claim least privilege until validated.
5. The runner commits each SQL file separately. If a rehearsal fails, retain first failure and applied-name list; investigate partial state rather than stamp or blindly retry. For empty staging use a provider-approved isolated reset or validated snapshot restoration, never production data. Any reset/restore is separately approved.
6. Only after review, explicit staging-only approval and safe endpoint attestation: apply reviewed ACL/role change set, repeat read-only verification, approve migration separately, verify postconditions. Render remains auto-deploy off; dedicated Redis and provider isolation required before connected device QA.

## Outstanding
- Full migration review and effective privilege matrix.
- Dedicated owner/runtime role compatibility and exact staging change set approval.
- Backup/recovery evidence and independently confirmed Data API settings.
- Render billing recovery and isolated Redis.
- #1048/#1198 device QA. #1199 is validation-only; never merge it.

### Input-boundary remediation
The security index reads manifest JSON only from stdin and rejects CLI arguments. SQL bytes come only from regular SQL entries enumerated in the fixed migrations directory; manifest filenames are map keys, not paths. Missing, extra, malformed or symlinked migration entries are rejected. This addresses Sonar path injection without suppressing the finding; rerun analysis to confirm.

## Current C2 status (2026-12-06)

Earlier empty-schema and suspended-service observations are historical, not current facts. The 74-file disposable manifest and atomic deletion ACL passed on head 861a3b51. See [current evidence](NEXUS_ATOMIC_ACCOUNT_DELETION_CAPABILITY.md#c2-evidence-reconciliation--2026-12-06). Actual managed database routing, Redis/TLS, provider ACL, Data API, backup and worker activation remain unverified. Follow [C2.5](../ops/NEXUS_C2_5_READ_ONLY_ATTESTATION.md); remote change approval remains separate.
