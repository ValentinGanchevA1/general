# RC01.05-C.3-F.3 — Staging SSL Enforcement Hardening (change evidence)

Date: 2026-12-28. Owner explicitly approved SSL Enforcement OFF -> ON for NEXUS-STAGING only, conditional on isolation verification, accepting possible temporary staging disconnects; read-only qualification and evidence registration in draft PR #1287. No other infrastructure changes, credentials changes, SQL writes, real backup/restore, paid upgrade, deployment, merge or release publication authorized.

**SETTING ON / PROJECT ACTIVE_HEALTHY AT POST-CHANGE CHECK / RESTRICTED POOLER TLS, CATALOG AND LEDGER PASS / COUNT PRIVILEGE HOLD. STG-05 BLOCKED / PRODUCTION NO-GO.**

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

## Original post-change retest criteria (historical plan)

Repeat the unchanged previously delivered `rc01-c3f1-pooler-readonly.sh` (SHA-256 `d418c02f24ee785a3810f798ecc2761108c84bd2fd4618337d3cf33218238707`) from an interactive WSL terminal with existing trusted CA and existing migrator password. Use the same previously confirmed shared pooler host / port 5432, no admin role. No password or certificate contents in evidence.

Expected marker sequence: C3F1_POOLER_CLIENT_TLS_VERIFY_FULL_CONNECTED; C3F1_IDENTITY_AND_BACKEND_TLS PASS; C3F1_CATALOG PASS 62/62; C3F1_LEDGER PASS 71/71; C3F1_COUNT_PRIVILEGES PASS; count-only classification (all 59 application tables and auth/storage counts empty); C3F1_POOLER_DB_READONLY_PASS after rollback. Any missing marker, nonzero count, role/privilege/TLS drift or error is HOLD; do not broaden privilege, downgrade TLS or bypass validation. No real backup, dump, restore or exported snapshot is authorized.

Pooler client certificate identity verification is distinct from observed backend SSL; backend peer certificate verification is not proven. The direct IPv6 TCP route remains blocked from earlier observations; the direct-only capture adapter and actual managed driver are not qualified by pooler success. No production RTO/RPO or recovery acceptance claimed. F.3 remains **partial**: the registered restricted retest below is not full readiness acceptance.

F.3 evidence-only commit: [skip ci] applied, no CI success claimed; PR remains open draft against RC01.03, not master. No release gate bypass.

**STG-05 BLOCKED / PRODUCTION NO-GO.**

## Registered operator retest — 2026-12-28

The operator repeated the previously delivered F.1 wrapper. Its expected SHA-256 was independently verified earlier and rechecked against the saved source here. The first attempt rejected terminal-control characters in the hostname input before opening a database session. The subsequent attempt accepted the expected shared pooler hostname. The sanitized terminal result is:

```text
C3F1_POOLER_CLIENT_TLS_VERIFY_FULL_CONNECTED
SSL connection (protocol: TLSv1.3, cipher: TLS_AES_256_GCM_SHA384, compression: off)
BEGIN
SET
SET
SET
SET
C3F1_IDENTITY_AND_BACKEND_TLS PASS
C3F1_CATALOG PASS 62/62
C3F1_LEDGER PASS 71/71
psql:<stdin>:125: ERROR:  permission denied for schema auth
```

**OPERATOR_REPORTED_PARTIAL_PASS / COUNT_PRIVILEGE_HOLD.** This is an operator attestation, not independently witnessed managed execution. The previously failing backend TLS predicate is now reported PASS, along with restricted identity, read-only repeatable-read and exact pinned catalog/ledger name checks. The after-change TLS result is evidence of client verify-full and server-reported backend TLS, not proof of backend peer certificate verification.

The failure happened during the privilege precheck that resolves schema-qualified relations via to_regclass; it precedes the app/auth/storage count query. The restricted role cannot resolve the auth schema as required by the current probe. The result does not establish missing table SELECT grants separately (schema permission failure occurred first), actual emptiness, or storage privilege status. **No aggregate counts were returned or reached.** ON_ERROR_STOP is configured; psql exited on error. No explicit ROLLBACK marker appears in this transcript; the incomplete read-only transaction is expected to abort on connection termination. No data writes, pg_dump, actual backup/restore or user rows. No privileged fallback, role grants, or TLS guard changes.

| Post-change acceptance | Result |
| --- | --- |
| SSL Enforcement setting | ON, agent-observed in F.3 |
| Project health after change | ACTIVE_HEALTHY, agent-observed in F.3 |
| Client TLS verify-full + backend TLS predicate | operator-reported PASS |
| Restricted role/read-only/RLS guard | operator-reported PASS |
| Catalog shape/owner/kind/columns | operator-reported 62/62 PASS |
| Expected migration filenames | operator-reported 71/71 PASS (not timestamps, SQL checksums or migration execution) |
| Count privilege precheck | FAIL, permission denied for schema auth |
| 59 app tables and managed auth/storage row counts | NOT EXECUTED |
| Full pooler qualification | HOLD |
| Direct route + actual managed driver | HOLD / not qualified |
| Managed capture and independent restore | HOLD / not executed |

## Decision — keep least privilege

Do not grant SELECT/USAGE on managed Auth/Storage simply to turn this check green, switch to postgres, omit managed counts, or treat a permission error as zero rows. The direct-only capture adapter has the same conservative inventory requirement, so even a direct-route fix alone cannot resolve this blocker.

Recommended next action: **read-only privilege and inventory evidence design review**, no remote changes. Inspect the existing pinned source and available provider-supported aggregate/metadata evidence paths, determine whether a trusted and independently authorized count-only attestation can safely satisfy the narrow capture classification without broader migrator access. Clearly separate any proposed independent evidence from the adapter's required same-snapshot control. An external count cannot replace same-snapshot inventory by assertion; if the requirement cannot be satisfied with existing privileges, keep capture HOLD and propose an explicit reviewed architecture/security decision. A real auth/storage data export is not needed for this review. A direct operator route still requires separate read-only verification.

No change to the original restricted role or guard. Retest registration is documentation only; [skip ci], no new CI success claimed. STG-05 BLOCKED / PRODUCTION NO-GO. The separately reported 836B4-B0-R1 probe HOLD (synthetic acquisition program) is not part of this acceptance and has not been used to claim real bootstrap/acquisition success.
