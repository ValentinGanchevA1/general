# RC01.05-C.3-F.2 — TLS Transport Boundary Review & Evidence Registration

Date: 2026-12-28. Owner-approved analysis, preparation and evidence registration in draft PR #1287 only. **F.2 REVIEW COMPLETE; F/F.1 TRANSPORT HOLD; MANAGED CAPTURE HOLD; STG-05 BLOCKED / PRODUCTION NO-GO.**

No TLS guard weakening, infrastructure or credentials changes, paid upgrade, SQL writes, real backup, restore, deployment, merge or release publication in F.2. No additional managed SQL/connection was opened for this review. Prior F/F.1 observations are separately identified below.

## Evidence provenance and source reconciliation

- RC01.03 parent: `49caa8c7a188337ea856a996b35a791226dedb5c` (PR #1284).
- Tested capture source: `b04c8f3bf69e45d383406c75845506e3ac199c9a` (PR #1287 C.3-C).
- F.2 parent: `5e33ada2531974cce89c94ac9b4d49e85a78f51a` (C.3-E). Re-fetched four exact source/manifest/catalog blobs from this head; all match C.3-E:
  - capture adapter `55818d82e546bf4102d9786eca3fb1c58650df5d`
  - offline harness `cb174cffb5e0f0f38d5b556200905097cd753080`
  - source manifest `25570791246ee1ae53985416c71dd3389370b0ba`
  - catalog baseline `86629224b75b288fa4d810392837e8946806b921`
- The local operator files' SHA-256 values were independently rechecked in F.2 against the delivered files. F and F.1 hashes were also reported by the operator. The diagnostic file's hash is from the delivered local file; no separate operator hash was reported for that file.

| Operator tool (private delivery, not committed) | SHA-256 |
| --- | --- |
| rc01-c3f-staging-readonly.sh | `9026bc090b50940a6a298d7a02b4e19eb6f67c9ac877954de46b2c08b72fdb54` |
| rc01-c3f1-pooler-readonly.sh | `d418c02f24ee785a3810f798ecc2761108c84bd2fd4618337d3cf33218238707` |
| rc01-c3f1-identity-diagnostic.sh | `6a5d9d8b3c7ca150754693e1b3f3a9841eec4b6ad3cfa7187bdce726fc60c011` |

The terminal findings below are **operator-reported**, not independently witnessed or signed. Local IP addresses, user filesystem paths, credentials and unrelated console data are omitted. No user rows or archive contents are present.

## F — direct route

- Connected management metadata (2026-12-28): NEXUS-STAGING, project ref `dvpgvchvackudnjyosag`, region eu-west-1, ACTIVE_HEALTHY, PostgreSQL 17.12. This is historical for F.2; no fresh provider call was made in F.2.
- The connected SQL tool's single identity-only SELECT ran as `postgres`, effective/login role both postgres; TLS 1.3, transaction/default read-only OFF, read committed, row_security ON, restricted_role false. The tool was stopped without catalog, ledger or row counts. This was not a restricted migrator acceptance.
- Operator installed local psql 16.16 and obtained the CA certificate from the staging dashboard. Certificate parsing and file hash verification are not a successful TLS handshake. WSL direct TCP to the IPv6 endpoint failed with Network is unreachable. Native Windows Test-NetConnection resolved the same IPv6 endpoint but reported TCP failed despite a local IPv6 source address. No direct PostgreSQL authentication or SQL occurred in those operator attempts. The precise root cause of direct TCP failure was not established.
- The source capture adapter remains fixed to direct staging host/port, fixed role and CA verification. Session Pooler is not interchangeable with that source guard.

## F.1 — shared Session Pooler diagnostic

The operator connected using the confirmed shared pooler hostname, port 5432, database postgres, username `nexus_staging_migrator.dvpgvchvackudnjyosag`. Client libpq verify-full connected with TLS 1.3 (TLS_AES_256_GCM_SHA384); this attests the **client-to-pooler leg**, not upstream peer verification.

The read-only qualification stopped at C3F1_HOLD identity_or_readonly_mismatch and rolled back. A separate restricted identity diagnostic returned the following observed values:

| Predicate / reported value | Result |
| --- | --- |
| database postgres; database_ok true | PASS |
| session_user/current_user both nexus_staging_migrator; role_identity_ok true | PASS |
| server_version_num 170012; server_version_ok true | PASS |
| can_login true; superuser/bypass_rls/create_role/create_db/replication false; parent_role_memberships 0; restricted_role_ok true | PASS |
| transaction/default_transaction_read_only on; repeatable read | PASS |
| row_security off; statement_timeout 30s; lock_timeout 5s | PASS |
| pg_stat_ssl backend row present true; backend_tls false; backend_tls_version null; backend_tls_ok false | **FAIL** |
| ROLLBACK; C3F1_IDENTITY_DIAGNOSTIC_COMPLETE_NOT_ACCEPTED | completed, no acceptance |

No catalog, migration ledger or aggregate counts were reached in F.1. No user-row SELECT, pg_dump, exported snapshot, backup, restore or SQL writes. Local transaction settings were scoped to the transaction and rolled back. The reported failure is the existing backend TLS predicate, not an authentication failure. Do not retry unchanged or suppress the predicate.

## Provider documentation and decision

Supabase documents that shared pooler client TLS terminates independently and that backend connections can be plaintext when project SSL Enforcement is not active. The documentation identifies enabling project SSL Enforcement as the remedy and warns about disconnects/restart. This is consistent with the observed backend TLS false, but it does **not** establish the actual project setting, the presence/absence of other provider transport protection, or backend certificate identity verification. No setting was read or changed in F.2.

Official references reviewed 2026-12-28:
- [pg_stat_ssl false via pooler](https://supabase.com/kb/troubleshooting/pg_stat_ssl-shows-ssl-false-when-connecting-via-the-connection-pooler-59edc3)
- [Postgres SSL Enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement)
- [Connect to Postgres: direct vs session pooler](https://supabase.com/docs/guides/database/connecting-to-postgres)

The direct route is still required for the existing capture adapter. Enforcing TLS on the project, even if subsequently approved and proven, would only address the observed pooler transport blocker; it does not prove direct reachability, certificate verification on the pooler-to-server leg, the actual managed node-postgres dependency factory, full catalog/data parity or recovery acceptance.

## Prepared next decision — no authorization implied

1. **Recommended next read-only action:** operator inspect (do not toggle) SSL Configuration on the exact NEXUS-STAGING Database Settings dashboard. Record only whether Enforce SSL is enabled/disabled/unknown, the project identity and date; no keys/passwords or other projects. If the setting is already enabled, stop and request provider clarification about the observed backend SSL state instead of toggling it.
2. If disabled, prepare an owner-approved staging-only change plan before any change: inventory of active staging clients and isolation; verify supported TLS clients; confirm expected disconnect/restart and recovery procedure; schedule an isolated change window; verify project health, role restrictions, client verify-full TLS and backend TLS, then catalog/ledger/counts through F.1 under a separately authorized read-only rerun. No automatic rollback to an insecure setting. Any change to SSL Enforcement requires new explicit approval and is out of F.2 scope. Do not modify production or activate any backend.
3. Independently arrange a trusted operator environment with a reachable direct IPv6 endpoint using the existing restricted credentials and CA, only under separate read-only approval. Do not use shared pooler to substitute for direct capture or open firewall/network changes without approval. Repeat F direct guard and verify exact ledger/catalog and count-only classification. Stop on any drift, privilege denial, nonempty inventory, TLS or role mismatch.
4. Actual managed capture, actual managed driver qualification and disposable restore require separate decisions. No claim of production RPO/RTO, no real backup size, no gate bypass.

F.2 adds this evidence document only; runtime source, guards, manifests, migrations and CI workflows remain untouched. CI intentionally suppressed by [skip ci] for this evidence-only update; no new CI success claimed.

**STG-05 BLOCKED / PRODUCTION NO-GO.**
