# STG-05 blocker tracker — 2026-12-06

Disposition: DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION. STG-05 BLOCKED / production NO-GO.

Historical source head: `ac4d775eaea7d20954074dd5489c49fc3ce43d5d`. [Disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47584066346) 3/3 jobs passed; [Marketplace D5](https://github.com/ValentinGanchevA1/general/actions/runs/47584066371) passed. At observation 19/21 workflows passed; Android build and dependency provenance pending. Historical detailed evidence: [INF-09C.6](NEXUS_INF_09C6_MODERATION_FALLBACK_REMOVAL.md), [INF-09C.7](NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md).

| Blocker | Status | Required evidence |
| --- | --- | --- |
| B01 Disposable security | PASS at tested head 147d786e | Revalidate any new head; managed acceptance separate |
| B02 Managed catalog | Partial: ledger verified | Exact staging target, verified TLS, read-only ledger and ACL snapshot |
| B03 Recovery | Partial: C.1 local preparation PASS (operator evidence) | C.2 identity attestation, approved backup and isolated restore proof |
| B04 Migration reconciliation | Held: exact missing filenames verified | Exact missing filenames and reviewed manifest, separate approval |
| B05 ACL reconciliation | Held | Fresh drift, scoped forward/rollback plan, separate approval |
| B06 Privileged identities | Blocked: API login NOLOGIN | Actual independent roles, credentials and negative checks |
| B07 Data API | Operator attestation only | Independent staging setting and exposure evidence |
| B08 Render staging | Not suspended; old live revision | Service availability, target and auto-deploy attestation |
| B09 Redis | Dedicated external endpoint unverified | Dedicated endpoint, TLS and isolation evidence |
| B10 Connected QA | Held; local Age Gate 2/2 and Terms API 8/8 PASS (separate provenance) | Exact-candidate connected synthetic login, discovery, realtime and physical Android acceptance |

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

## Final source validation and local recovery checkpoint — 2026-12-06

- Tested PR #1243 head `147d786e4dc0d7f80704d46b89eb2553911a967f`, base/master `866b15ea736e6472f620be82ec02c174ad745e8a`: 21/21 workflows completed successfully; 32 successful / 4 skipped checks; SonarCloud Quality Gate PASS, 0 hotspots; CodeQL no new alerts; Backend Jest 1257 pass / 120 skipped, Mobile 819/819. [Final validation audit](https://github.com/ValentinGanchevA1/general/pull/1243#issuecomment-7457951483). These results belong to the tested head, not a subsequent documentation commit. Two-AVD live test skipped; coverage import, strict Gradle trust and managed acceptance remain separate.
- STG-05C.1 operator evidence: run `20261206T133620Z-87204814`, new PG17/PostGIS 3.5.2 local target, network none, TCP disabled, zero published ports, empty application tables and migration ledger, identity PASS. Synthetic age encryption/decryption/checksum PASS. No backup export or restore. Details: [recovery readiness](NEXUS_STG_05C_RECOVERY_READINESS.md).
- B03 remains open: no verified managed recovery point, backup artifact, isolated actual restore, measured RPO/RTO or sign-off. C.2 managed identity and data handling attestation is next. C.3–C.7 remain HOLD.

## Separate local API acceptance — operator evidence (2026-12-06)

Scope: local Windows backend at loopback port 3001, synthetic fixture accounts, existing `nexus-qa-postgres` (PostgreSQL 16.4; 72 applied migration rows), and local QA Redis. This is not the PG17 recovery target or managed staging. The supplied terminal transcript reports the following results:

| Scenario | Observed |
| --- | --- |
| Adult synthetic identity/login and age eligibility | PASS; protected endpoint HTTP 200 |
| Missing-DOB synthetic identity/login and age enforcement | PASS; protected endpoint HTTP 403 |
| Age Gate acceptance | 2/2 PASS |
| Initial Terms required / not accepted | PASS |
| Profile update before acceptance | HTTP 403 |
| Explicit rejection | HTTP 400 |
| Invalid Terms hash | HTTP 409 |
| Valid Terms acceptance | HTTP 200 |
| Repeated acceptance | HTTP 200 |
| Profile update after acceptance | HTTP 200 |
| Final Terms state | PASS |
| Terms API acceptance | 8/8 PASS |

The transcript also shows a persisted acceptance row for the synthetic adult fixture under Terms version `local-qa-2026-12-06-v1` (2026-12-06 12:36:03 UTC). Earlier login/connectivity failures preceded the passing runs; later readiness checks again failed to connect. The observed local Git checkout was `516d9d53d34505ef5dfccae636ec7913d1c41cb2`, but running backend binary/checkout provenance was not independently bound to those test runs. Do not attribute these results to the tested STG-04 exact head, final master, managed staging, production Terms version, or a physical Android end-to-end pass. The transcript shows debug package installation, not complete device acceptance. No raw terminal log, tokens, credentials or account details retained in this documentation.

B10 remains HOLD. These operator-reported local acceptance observations complement, but do not replace, disposable CI and future managed acceptance. No managed changes, deployment, merge or release authorization. STG-05 BLOCKED / production NO-GO.
