# NEXUS Release First — Phase II.7 provider and ACL root cause evidence

Date: 2026-12-07 UTC. Status: COMPLETE with scoped/partial evidence; STG-05 NO-GO; production NO-GO. This documentation update is owner-approved; no remediation, migration, deploy, merge, runtime source change, credential extraction, or application row reads.

## Evidence provenance
Phase II.7-A1/A2/A2.1 observations below are carried from the recorded checkpoint. Phase II.7-A2.1-B observations are direct connector results from the immediately preceding audit; not rerun merely for documentation. Exact source was rechecked during II.7-B planning. Distinguish provider catalog state from actual runtime identity and historical disposable test acceptance. 
- Master 866b15ea736e6472f620be82ec02c174ad745e8a; C2 #1228 6d0ac08a333c5794ccc251da12edec190a434cc9; target branch qa/stg-04j-c-integrated-candidate e8f9d62b6071492750bb133099382e231500c099 (prior direct ref read). PR metadata base_sha d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b differs; resolve before integration, not proof of branch drift. #1228 Draft/unmergeable.
- Staging Render srv-dc3ccde8bjmc73f9jieg / dep-dcb4j6ivcj2c73c1q3kg LIVE 05:53:54.333963Z; production srv-d8d8ujojs32c73fb1gfg / dep-dcb4jke8bjmc73c6862g LIVE 05:54:56.351872Z. Recorded deployed master SHA both; Free compute, Frankfurt, auto-deploy OFF, no shell/SSH. No change or restart.
- Supabase staging dvpgvchvackudnjyosag and production hmtwlkplyjbskljntdkl. Prior managed status ACTIVE_HEALTHY does not attest app health.
- Source: apps/backend/src/app.module.ts, config/postgres-ssl.ts, scripts/db-target-attestation.cjs, modules/health/health.controller.ts, main.ts, scripts/render/build-backend.sh. Standalone probe not actual TypeORM pool, lacks shared TLS resolver/server timeouts and full fingerprint comparison; exit 2 by design. /health does not check DB; /health/ready checks Redis, not DB binding.
- Historical C2 exact-head CI: 7 successful, 1 neutral, 1 skipped; 242 targeted tests, 1515 column checks, 37 negative SQL checks, 10 direct worker denials, Sonar QG PASS but six new findings and actual LCOV import OPEN (0% Sonar new-code coverage). [Disposable job](https://github.com/ValentinGanchevA1/general/actions/runs/47713809114/job/146285347663), [coverage job](https://github.com/ValentinGanchevA1/general/actions/runs/47713809114/job/146285347875). Not managed acceptance.

## A2 — provider correlation (historical checkpoint)
Window 05:40–06:10Z. Staging TypeORM initialization 05:53:48.853/49.321; Supavisor SCRAM 05:53:49. Production TypeORM 05:54:51.654/52.252; Supavisor SCRAM 05:54:52. Session pooler mode. PostgreSQL/PostgREST/Supavisor event counts staging 88/280/185, prod 58/280/13. Historical production deploy 2026-12-06 14:31:43.475Z, Supavisor 21 events 14:31–14:34 vs staging 0. Hashed peers staging 6, prod 4, overlap 4 (different earlier aggregation not directly comparable). Alternative Render DB dpg-dc3cciflk1mc73eisudg-a: 61 metric samples, 59 zero, two one active connection at 06:06:30 and 06:07:00; authorized connections without app identity. Likely not primary, not excluded. COR-01–04 PASS, COR-05/06 PARTIAL, COR-07–09 UNVERIFIED, COR-10 NOT RUN.

## A2.1 — role/session evidence (historical checkpoint)
Read-only repeatable-read transactions; statement_timeout 5s, lock_timeout 1s; observations 08:11:03.459385Z staging and 08:11:04.859125Z production. Staging API login and runtime NOLOGIN, migrator LOGIN; all three no superuser, bypassrls, createrole, createdb, replication or inherit. Worker/owner roles absent. Production no nexus-prefixed roles. postgres LOGIN, rolsuper=false, BYPASSRLS/CREATEROLE/CREATEDB/REPLICATION/INHERIT true in both. Staging snapshot 5 provider sessions, production 4; no postgres/NEXUS sessions. TLS 1.3: staging 4, production 3; one non-TLS supabase_admin each; pooler-side TLS is not end-to-end TLS. No query text or raw IPs.

## ACL-A — denied relations and attribution
Window 2026-12-07T05:40:00Z–08:10:00Z. Historical SQLSTATE 42501 count staging 32, production 0; role postgres, class Supavisor. Direct follow-up exact regex of PostgreSQL event_message emitted only validated identifiers, counts and timestamp extrema (no raw messages). Targeted Render searches returned counts and timestamps, no raw payload persisted.

| Relation | Count | DB UTC first / last | Render matched error count | Render UTC boundary |
| --- | ---: | --- | ---: | --- |
| chat_location_sessions | 30 | 05:54:20.329 / 06:08:50.331 | 30 | 05:54:20.341311209 / 06:08:50.342569021 |
| stories | 1 | 05:54:23.533 | 1 | 05:54:23.545186964 |
| analytics_external_deletion_requests | 1 | 06:08:50.302 | 1 | 06:08:50.314108023 |

All 32 identifiers classified; counts, boundary timestamps and source operation agree. Individual intermediate timestamps were not paired one-by-one; do not claim a per-event join or definitive connection identity. Strong operation-level attribution, actual runtime pool attestation still BLOCKED. Staging catalog: each table owned by nexus_staging_migrator; postgres effective SELECT only, no write, no direct ACL; API login/runtime/anon/authenticated/service_role have no table or any-column privileges; no RLS/FORCE RLS on these tables. Inherited pg_read_all_data explains postgres read permission; BYPASSRLS does not bypass table ACL.

Source at deployed master: realtime/location-share.sweep.ts calls LocationShareService.sweepExpired every 30s; mutation uses SELECT/row locks and UPDATE with RETURNING. 30 failures span 870.002s. StoriesCleanupService startup after 30–60s, repeats 15min; UPDATE deleted_at RETURNING id,media_url before S3 delete. AnalyticsService first prune after 15min: enqueueRetentionDeletion (INSERT provider,kind,cutoff_at), then pruneExpiredAnalytics, then processPending; exact retention error corroborates first operation, not a standalone PostHog worker failure (targeted worker error search 0). No successful expiry, actual affected rows, retention breach, or exploit demonstrated.

## ACL-B — effective public ACL summary
Direct managed catalog inspection used read-only repeatable-read transactions, local 5s/1s timeouts. Relation grain includes r,p,v,m,f (not just tables); staging 61 relations/494 columns/1 sequence/5 routines; production 67/530/3/52. Ordered tuple SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN:
- Staging postgres 61,0,0,0,0,0,0,0 (no direct grants); runtime 38,27,18,10,0,0,0,0; API login/anon/authenticated/service_role all zero; migrator all 61. Runtime effective columns SELECT 333, INSERT 238, UPDATE 200, REFERENCES 0; no explicit column ACL entries. Migrator owns all 61; runtime owns none, has 1 routine EXECUTE, no sequence privileges. postgres sequence SELECT 1 only; migrator all three privilege types on 1 sequence. 
- Production postgres and service_role each all 67; anon/authenticated all zero. postgres owns 67, service_role owns none. postgres/service_role all 530 effective columns per S/I/U/R; all three sequence privileges on 3; all four selected roles have EXECUTE on 52 routines. No explicit column ACL entries. RLS staging 0, production 1; FORCE RLS 0 both. Effective grants on views do not prove supported DML or API reachability.
- Production full per-object matrix across every role, effective column REFERENCES outside scoped inventory, and non-public application dependencies remain PARTIAL. No data rows or DML.

## ACL-C/D — membership/default ACL/schema trust
Postgres staging ADMIN OPTION on migrator/runtime/API login but INHERIT and SET false. No API login -> runtime membership/path. Catalog reachability confirms pg_read_all_data membership for postgres; no SET ROLE executed. Scoped membership COMPLETE. Production postgres has administrative memberships; no dedicated NEXUS roles in checkpoint. 
Both postgres and supabase_admin have public default ACL entries; staging postgres defaults include all relation rights for anon/authenticated/service_role, routine EXECUTE, sequence rights; production postgres relation defaults include service_role (not anon/authenticated in returned table defaults). Provider-owned defaults also broadly grant these roles. Staging migrator GLOBAL function default EXECUTE owner only. Existing public object ACL and future default ACL differ. No PUBLIC relation/sequence grants observed. public/extensions CREATE: postgres both; staging migrator public only among selected roles; runtime/anon/authenticated/service_role no CREATE in tested trusted schemas.
Staging 5 application routines, PUBLIC EXECUTE none; production 52 public routines (47 extension-owned, 5 app), all PUBLIC EXECUTE; none SECURITY DEFINER in inspected public inventory. All five app routines lack local search_path in both: g88_slugify, enforce_event_review_update, clear_event_attendee_pulse_share_on_non_going, queue_posthog_subject_deletion, sync_dm_conversation_members. Actual Data API exposure and all cross-schema paths not verified. Do not blanket revoke provider-owned extension ACL/defaults or infer public exposure.

## ACL-E — C2 manifest comparison
Exact C2 apps/backend/scripts/qa-gate-2-3c-manifest.json blob 90a9f61022c2ca8b7ab5b73f4ea4408ed2cfaa98. 63 expected relations, 61 present; 26 matching, 35 mismatching by reviewed operations and column overrides, 2 absent (account_cleanup_outbox and user_ugc_terms_acceptances), zero unexpected names. 76 missing operation groups; 9 overbroad operation groups (18 diagnostic flags counting both excessive columns and table-instead-of-column); 80 excess column-operation pairs: refresh_tokens S/I/U 1/3/7, user_id_verifications 1/6/15, users 1/42/4. These counts are scoped comparisons, not complete role-wide ACL sign-off. Runtime sequence USAGE absent although C2 fixture grants analytics_events_id_seq USAGE. No automatic GRANT/REVOKE. Missing unshipped capabilities not deployed regressions. 
Exact C2 source additionally confirms retention INSERT cutoff_at not in runtime manifest, worker SELECT/UPDATE intentionally held; current stories cleanup DB UPDATE precedes S3 deletion. See [II.7-B offline plan](NEXUS_RELEASE_FIRST_PHASE_II_7_B_ACL_RUNTIME_RECONCILIATION_2026-12-07.md).

## Findings and disposition
| Finding | Status |
| --- | --- |
| INF-ACL-01/03–06 | CONFIRMED from recorded catalog; actual activation not authorized |
| INF-ACL-02/08–10 | 32 denied events; operation-level cause corroborated by matching counts/time/source |
| INF-ACL-07 / INF-01 | CORROBORATED / UNVERIFIED actual runtime identity and DB binding |
| INF-ACL-11 | CONFIRMED broad production service_role ACL; exposure/necessity UNVERIFIED |
| INF-ACL-12 | CONFIRMED default ACL drift risk |
| INF-ACL-13 | CONFIRMED five unpinned app routines |
| INF-ACL-14 | CONFIRMED scoped manifest drift |
| INF-ACL-15 | CONFIRMED source/manifest mismatch for retention enqueue; worker design OPEN |
| ACL-A / C | COMPLETE scoped |
| ACL-B / D | PARTIAL |
| ACL-E | COMPLETE scoped comparison |
| ACL-F | PREPARED; see II.7-B |
| INF-TLS-01, INF-02, INF-03, INF-04 | UNVERIFIED/BLOCKED/OPEN |
| MIG-0079, production reconciliation, INT-03 | BLOCKED/OPEN |
| SEC-SESSION-01 / SEC-PRIVACY-01 / SEC-CAP-01 | OPEN |
| OFF-01–17 unified, QA-01/02 | NOT RUN / OPEN |
| STG-05 / Google Play production | NO-GO |
| MANY WORLDS | FROZEN |

Findings identifiers are working labels, not issue creation or approved severities. No actual user impact established. No runtime source, migrations, infrastructure or release gates changed.
