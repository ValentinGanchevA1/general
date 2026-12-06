# STG-05 blocker tracker — 2026-12-06

Disposition: DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION. STG-05 BLOCKED / production NO-GO.

Source head: `ac4d775eaea7d20954074dd5489c49fc3ce43d5d`. [Disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47584066346) 3/3 jobs passed; [Marketplace D5](https://github.com/ValentinGanchevA1/general/actions/runs/47584066371) passed. At observation 19/21 workflows passed; Android build and dependency provenance pending. Historical detailed evidence: [INF-09C.6](NEXUS_INF_09C6_MODERATION_FALLBACK_REMOVAL.md), [INF-09C.7](NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md).

| Blocker | Status | Required evidence |
| --- | --- | --- |
| B01 Disposable security | PASS at source head | Latest full CI separately |
| B02 Managed catalog | Partial: ledger verified | Exact staging target, verified TLS, read-only ledger and ACL snapshot |
| B03 Recovery | Pending | Backup and isolated restore proof |
| B04 Migration reconciliation | Held: exact missing filenames verified | Exact missing filenames and reviewed manifest, separate approval |
| B05 ACL reconciliation | Held | Fresh drift, scoped forward/rollback plan, separate approval |
| B06 Privileged identities | Blocked: API login NOLOGIN | Actual independent roles, credentials and negative checks |
| B07 Data API | Operator attestation only | Independent staging setting and exposure evidence |
| B08 Render staging | Not suspended; old live revision | Service availability, target and auto-deploy attestation |
| B09 Redis | Dedicated external endpoint unverified | Dedicated endpoint, TLS and isolation evidence |
| B10 Connected QA | Held | Synthetic login, discovery, realtime and Android acceptance |

Historical managed snapshot: 71/74 migration filenames, 26 matching / 35 drift / 2 absent relations, 62 missing and 9 excess table privileges, 470 missing and 80 excess effective column privileges. These are not fresh observations. See [ACL reconciliation](NEXUS_INF_09B_ACL_RECONCILIATION.md).

Proposed sequencing (local planning labels, not existing official gates): A documentation; B read-only attestation; C recovery; D separately approved managed execution; E runtime acceptance. No remote grants/revokes, migrations, deployment, merge or production changes authorized. Never expose credentials in evidence. Stop on target mismatch or TLS failure.

## Managed read-only observations — 2026-12-06

- Supabase NEXUS-STAGING project `dvpgvchvackudnjyosag`: ACTIVE_HEALTHY, PostgreSQL 17.12. Administrative SELECT audit as postgres, not actual runtime authentication or TLS proof.
- Compared all 71 ledger filenames against 74 SQL paths at `a338a149532f01894792644bd7982ec8118a3676`: zero unknown, missing `0077_account_cleanup_outbox.sql`, `0079_user_ugc_terms_acceptances.sql`, `0080_function_search_path_hardening.sql`. Outbox absent. Filename comparison does not attest applied bytes.
- Runtime and API login roles are NOLOGIN; migrator LOGIN. All three lack BYPASSRLS, CREATEROLE and CREATEDB. No additional nexus_staging_/nexus_qa_ roles observed. Zero public table/view relations with table-level SELECT for anon/authenticated in scoped query; Data API toggle and full effective ACL remain unverified.
- Render staging service not suspended, master, auto-deploy off; latest live deployment `dep-dc43rdajnfac73begn3g` at `fbfcca03bc73be9d75b72892348caed52d35c70f`. Runtime connectivity not attested.
- Direct environment keys DATABASE_URL, DATABASE_SSL_CA_PEM, REDIS_URL, JWT_SECRET, NODE_ENV, CORS_ORIGINS, PUBLIC_WEB_ORIGIN, SOCKET_IO_REDIS_ADAPTER, SOCKET_IO_REDIS_CHANNEL_PREFIX, ALLOW_DEV_VERIFICATION present. Values and linked environment groups not returned by connector. No credential target, role, TLS or flag values inferred.
- Render g88 workspace lists only g88-redis, available, allowlist 0.0.0.0/0. Dedicated staging external Redis remains unverified. No configuration change.
- CI at a338a149: 20/21 success, Android Build in progress at observation.

No managed mutations, deployment, merge or authorization. Backup/restore, fresh full ACL drift, actual login, TLS and provider isolation remain gates.

## Operator screenshot evidence — 2026-12-06

Operator-provided Render environment screenshots show separate configured Supabase project references and Redis endpoints for staging and production. Staging uses the administrative postgres username, not nexus_staging_api_login; runtime least privilege FAIL. Staging uses Upstash rediss scheme, enabled Socket.IO adapter, staging channel prefix, and ALLOW_DEV_VERIFICATION=false. Displayed JWT fragments differ across environments. Production channel prefix, effective running environment, actual TLS verification, Redis ownership/connectivity and provider side effects remain unverified. Screenshots are from configuration UI, including edit mode, not proof of saved or deployed values. No screenshots or secret values are retained in the repository. Operator advised to rotate potentially exposed credentials in a separately approved controlled process.

CI at 05cb2366660172528ec8d58753b7a2fa752cc97e: 21/21 successful workflows. [Staging rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47585349396), [Android build](https://github.com/ValentinGanchevA1/general/actions/runs/47585349313). This is source-head CI evidence only.

STG-05C: [recovery readiness plan](NEXUS_STG_05C_RECOVERY_READINESS.md); backup inventory and actual restore remain pending. No production backup or restore permitted.
