# NEXUS-STAGING disposable role rehearsal

**Validation only. No remote database writes, provider settings, deployments, or production feature flags.**

This experiment runs only in a GitHub Actions job with a new loopback PostgreSQL 17/PostGIS service and explicit opt-in. The existing disposable-target allowlist rejects remote targets, and additional preconditions require an empty app inventory and no pre-existing experiment roles. CI uses per-run fixture credentials, not GitHub secrets. It does not import production data.

The administrator preinstalls the three known extensions. The experiment creates NOLOGIN roles and switches effective identity with SET ROLE. It simulates provider-style explicit ACL defaults and removes them for the dedicated migration owner, including global PUBLIC function EXECUTE. The repository's unchanged migration runner then applies every current SQL file as the restricted owner.

Postconditions: exact migration filenames; no unexpected application object owners; no effective application table, sequence or routine grants to the three mock API roles or the runtime role before a specific grant. The experiment grants runtime SELECT on users only, verifies SELECT with LIMIT 0, checks tracker UPDATE and DDL are denied, and checks anon SELECT is denied. A failure is an investigation blocker, not permission to increase privileges or retry on Supabase. Container is discarded by CI.

## Limits
- This is generic PostgreSQL, not a Supabase provider-compatible rehearsal. It does not prove Supabase extension namespace, managed roles, RLS policy, Data API, TLS or pooler compatibility.
- SET ROLE tests effective permissions on an administrative session; it does not prove actual restricted login/session privileges. Runtime SELECT on users is a narrow fixture, not a production or staging privilege matrix.
- No application endpoint, realtime, cross-account, user creation, provider API, or full CRUD tests are included.
- No remote bootstrap command, automatic migration or role changes are added to the deployment process.
- Approval remains separate for real staging ACL/roles and migrations. Compare actual provider settings, reviewed migration manifest and backup recovery evidence first.

## Phase IV — separate login sessions (proposed)
The updated experiment creates ephemeral random fixture credentials inside the CI process and connects independently over fixed IPv4 loopback as the migrator and runtime. It checks session_user/current_user, restricted role attributes, and denies switching to the administrator or (for runtime) migration owner. Runtime still receives only the specific users SELECT grant; tracker read/write, unrelated events SELECT, users DELETE and DDL must be denied. This supersedes the earlier SET ROLE-only limitation for these two identities; anon still uses SET ROLE as a mock. No actual provider login/TLS, NestJS privileges, real users or endpoint QA is certified. The new result must pass CI before acceptance. No remote SQL execution or production changes.

### Negative authentication and escalation gates
The disposable test now rejects a randomly generated incorrect runtime password (SQLSTATE 28P01), checks both independent login identities have no administrator membership or replication privilege, rejects SET SESSION AUTHORIZATION to the administrator, and verifies RESET ROLE preserves each login identity. The administrative client also uses fixed explicit loopback parameters. This tests password enforcement and escalation denial only in the temporary PostgreSQL fixture; no real Supabase login or pooler behavior is certified.

## Current scope (C2, 2026-12-06)

Earlier sections describe historical phases. The latest exact-head rehearsal adds actual restricted HTTP/socket integration, 74-migration recovery, function-only deletion ACL and real-driver TLS fixtures; it is no longer a SET ROLE-only or SQL-only experiment. See [current evidence](NEXUS_ATOMIC_ACCOUNT_DELETION_CAPABILITY.md#c2-evidence-reconciliation--2026-12-06). Provider compatibility remains unverified.
