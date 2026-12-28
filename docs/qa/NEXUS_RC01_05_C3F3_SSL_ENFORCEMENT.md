# RC01.05-C.3-F.3 — Staging SSL Enforcement Hardening (change evidence)

Date: 2026-12-28. Owner explicitly approved SSL Enforcement OFF -> ON for NEXUS-STAGING only, conditional on isolation verification, accepting possible temporary staging disconnects; read-only qualification and evidence registration in draft PR #1287. No other infrastructure changes, credentials changes, SQL writes, real backup/restore, paid upgrade, deployment, merge or release publication authorized.

**SETTING ON / PROJECT ACTIVE_HEALTHY / RESTRICTED POOLER REQUALIFICATION PENDING. STG-05 BLOCKED / PRODUCTION NO-GO.**

## Change scope and preflight

- Only project NEXUS-STAGING (`dvpgvchvackudnjyosag`), organization and direct host matched prior source guard; region eu-west-1; PostgreSQL 17.12. Provider API returned ACTIVE_HEALTHY.
- Owner had reported SSL Enforcement OFF. Browser access was verified against the named project and exact project ref, then Database Settings showed the unchecked Enforce SSL on incoming connections switch.
- Immediately before the change, metadata-only SELECT via the provider connector reported runtime and API login roles NOLOGIN, migrator LOGIN; all three nonsuperuser and no BYPASSRLS. Other client backends: 2 authenticator idle, 1 pgbouncer idle, 2 supabase_admin idle, 1 supabase_storage_admin idle (6 total); no observed active client transactions, no prepared transactions. This was an instantaneous database-side observation, not proof of complete infrastructure isolation or future absence of traffic. No application rows, raw SQL text, client addresses or credentials queried. Connector audit role postgres was used solely for session/role metadata, never as the restricted migrator qualification substitute.

## Executed change

On the exact staging settings page, clicked only Enforce SSL on incoming connections. The provider confirmation stated that non-SSL connections close immediately and must reconnect with SSL. The user had already accepted temporary disruption. Confirmed Enforce SSL; UI briefly showed Updating SSL enforcement then the checked switch and success notice (Successfully updated SSL configuration).

No other switch, credentials, compute, disk, access control, billing or project setting changed. No manual restart, deployment, production interaction or SQL mutation; provider-internal restart/downtime not measured. The provider result is observed by the agent, not an operator-only report. No claim is made about other projects or the duration of any interruption.

## Post-change observations

- Provider API: NEXUS-STAGING ACTIVE_HEALTHY / PostgreSQL 17.12.
- Metadata-only postcheck: same role login and privilege flags; 2 authenticator idle, 1 pgbouncer idle, 2 supabase_admin idle (5 total); no observed active client transactions; 0 prepared transactions. This is not a full workload or application health test.
- Source adapter remains exact blob `55818d82e546bf4102d9786eca3fb1c58650df5d` at parent F.2 head `e23078c8b8d1621defe8a36895dfeb4709f90049`; no runtime code, TLS guards, manifests, migrations or CI workflows modified.

## Remaining read-only acceptance (operator)

Repeat the unchanged previously delivered `rc01-c3f1-pooler-readonly.sh` (SHA-256 `d418c02f24ee785a3810f798ecc2761108c84bd2fd4618337d3cf33218238707`) from an interactive WSL terminal with existing trusted CA and existing migrator password. Use the same previously confirmed shared pooler host / port 5432, no admin role. No password or certificate contents in evidence.

Expected marker sequence: C3F1_POOLER_CLIENT_TLS_VERIFY_FULL_CONNECTED; C3F1_IDENTITY_AND_BACKEND_TLS PASS; C3F1_CATALOG PASS 62/62; C3F1_LEDGER PASS 71/71; C3F1_COUNT_PRIVILEGES PASS; count-only classification (all 59 application tables and auth/storage counts empty); C3F1_POOLER_DB_READONLY_PASS after rollback. Any missing marker, nonzero count, role/privilege/TLS drift or error is HOLD; do not broaden privilege, downgrade TLS or bypass validation. No real backup, dump, restore or exported snapshot is authorized.

Pooler client certificate identity verification is distinct from observed backend SSL; backend peer certificate verification is not proven. The direct IPv6 TCP route remains blocked from earlier observations; the direct-only capture adapter and actual managed driver are not qualified by pooler success. No production RTO/RPO or recovery acceptance claimed. F.3 is **partial** until the restricted retest is registered.

F.3 evidence-only commit: [skip ci] applied, no CI success claimed; PR remains open draft against RC01.03, not master. No release gate bypass.

**STG-05 BLOCKED / PRODUCTION NO-GO.**
