# NEXUS staging runtime attestation (manual, review only)

NO-GO for remote migration, deployment or connected QA. This probe does not run at application startup or in CI. CI executes mock tests and a refused invocation only.

## Preconditions
- Obtain separate authorization to run from the actual staging runtime with its existing environment. Do not copy connection strings or credentials into a chat, command-line argument, GitHub or production environment.
- Independently verify the Supabase NEXUS-STAGING project and dedicated Upstash instance in their provider dashboards. The initial allowlist deliberately supports only project dvpgvchvackudnjyosag, direct or approved session pooler port 5432, and nexus_staging_api_login. Render PostgreSQL and transaction poolers are denied until separately reviewed.
- Confirm the exact approved hostnames for staging DB, staging Upstash and production Redis using provider metadata. Supply these non-secret hostnames as temporary shell environment variables NEXUS_ATTEST_DB_HOST, NEXUS_ATTEST_REDIS_HOST and NEXUS_ATTEST_PRODUCTION_REDIS_HOST. Host equality is not full provider or credential isolation. Do not supply a production credential.
- Requires a reviewed checkout containing the source and installed locked dependencies in the actual staging runtime. The current live build may not contain the source or support a shell. Do not deploy or provision access merely to execute this probe. Stop and record the blocker.
- The intended API login must inherit runtime rights without being able to assume migrator. Do not activate roles or grant privileges as part of this probe.

## Execution (NOT authorized by this document)
From the repository root, in a trusted staging shell, after the above conditions and explicit approval:

```sh
node --experimental-strip-types apps/backend/scripts/staging-runtime-attestation.cjs --reviewed-staging-only
```

The service ID must match the pinned staging Render service. Both targets must pass the allowlist before network access. The PostgreSQL adapter uses the existing verified TLS resolver with explicit connection and query deadlines. It checks the authorized encrypted client socket and server-session TLS separately; a pooler that cannot establish both is blocked. The SQL transaction is read-only and uses catalog metadata, never tracker rows or personal data. Redis uses verified TLS and PING, plus authentication/connection protocol commands; no application key writes, publication or cleanup. No migration runner or NestJS startup. No retries. Cleanup runs on success and failure. The CLI has a 35-second process watchdog and always exits 2.

## Evidence and limits
Only fixed boolean fields and a disposition are printed, never hosts, role names, credentials, URLs, certificate contents or raw exceptions. False means not established (including an unattempted check). PROBE_CHECKS_PASS_REVIEW_REQUIRED is not authorization. Report the exact source SHA and runtime deploy identity separately. New connections prove only their own observations, not the existing application pool, full ACLs, Data API configuration, Redis instance identity, credentials or Socket.IO delivery. The host allowlist is an operator-reviewed reference, not independent provider evidence. The expected runtime role intentionally cannot read migration tracker rows; use the separate owner read-only inventory and exact migration manifest. Existing account deletion permission conflict and all other STG-05 gates remain open. No production changes.
