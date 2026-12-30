# RC01.05-C.3-F.4 — Least-Privilege Inventory Readiness Review

Date: 2026-12-28 (Europe/Sofia). Owner approved analysis, metadata-only read and evidence registration in draft PR #1287, NEXUS-STAGING only. No user-data extraction, grant/role/credential/infrastructure changes, SQL writes, actual backup/restore, deployment, merge or publication.

**METADATA REVIEW COMPLETE / MANAGED INVENTORY PRIVILEGE HOLD (3/3 MANAGED TABLES) / STG-05 BLOCKED / PRODUCTION NO-GO.**

## Provenance and boundary

- Provider project lookup matched NEXUS-STAGING, ref dvpgvchvackudnjyosag, eu-west-1, ACTIVE_HEALTHY, PostgreSQL 17.12.0.000.
- Reviewed exact PR head 64e4ad21f5245e92dc1d85b194d2e27092d09535, draft, base 49caa8c7a188337ea856a996b35a791226dedb5c. Capture adapter blob 55818d82e546bf4102d9786eca3fb1c58650df5d, baseline blob 86629224b75b288fa4d810392837e8946806b921. Baseline contains 62 non-extension relations, 60 ordinary tables (59 application + schema_migrations).
- One standalone SELECT via provider connector, actual audit role postgres, assessed role explicitly nexus_staging_migrator by role OID. No SET ROLE, privilege escalation, application/managed table SELECT, row counts, statistics estimates, or snapshot export. This audit role is not the restricted adapter login; this is catalog evidence, not a new TLS/read-only-session qualification. No transaction settings were asserted for the connector.
- F.3 operator transcript remains historical evidence: TLS and identity PASS, catalog 62/62, ledger 71/71, auth schema privilege precheck failed, no final count/qualification marker.

## Independent catalog observations

Role nexus_staging_migrator: LOGIN true; SUPERUSER, BYPASSRLS, CREATEROLE, CREATEDB, REPLICATION all false; zero parent memberships.

| Expected object scope | Exists | Ordinary | Schema USAGE | Table SELECT | Any-column SELECT | Owned by target | RLS enabled / forced |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| public (60 pinned ordinary tables) | 60/60 | 60/60 | 60/60 | 60/60 | 60/60 | 60/60 | 0 / 0 |
| auth.users | yes | yes | false | false | false | false | true / false |
| storage.buckets | yes | yes | false | false | false | false | true / false |
| storage.objects | yes | yes | false | false | false | false | true / false |

All managed objects exist; the target also has no INSERT/UPDATE/DELETE/TRUNCATE table privilege among the three. No public privilege/owner/RLS gate blockers in this metadata predicate; this is NOT proof that any table is empty, the real count succeeds, or full catalog is unchanged. The public RLS observation is limited to the pinned 60 tables: exposure, API configuration and other role privileges were not evaluated. If any are exposed to untrusted clients, independently review access controls before release; do not infer safety or exposure merely from the schema name. No changes proposed here.

The original auth error is explained by missing schema USAGE, independently from missing table and all column SELECT. Storage has the same restrictions. OID-based catalog lookups avoid schema-name resolution under the target role; they do not confer relation access. All three managed inventory count predicates remain unfulfilled. No application or managed cardinality was queried; never equate denied access, missing rows, RLS visibility, or estimates with global zero.

## Source reconciliation and evidence design

The unchanged adapter uses read-only repeatable read, exact identity/role/TLS checks, row_security=off, catalog/ledger checks, then same-transaction count(*) of all 60 ordinary public tables and auth.users/storage.buckets/storage.objects. It reviews emptiness (59 application tables zero; ledger 71) before pg_export_snapshot and scoped pg_dump. The role lacks rights to perform the managed part. A direct transport fix alone will not solve it. The direct-only adapter is not qualified by pooler results.

Options:
- A (recommended for now): retain HOLD and preserve all current grants/guards. Independent metadata or provider aggregate evidence can narrow diagnosis, but cannot certify same-snapshot counts. No new managed count, capture, or source changes authorized in F.4.
- B (future design only, explicit separate security approval): evaluate an existing authorized count-only attestation path in an isolated rehearsal, with exact global counts, the same database/transaction snapshot, independent identity/privilege checks, no row payload, no elevated migrator role, and failure-closed semantics. PostgreSQL supports importing a still-live exported snapshot into another transaction under its documented constraints. A coordinated two-session design would require a reviewed adapter redesign (current emptiness gate is BEFORE export), snapshot lifetime/ordering, trusted principal authorization, RLS-completeness verification, and disposable integration tests. No existing suitable trusted path has been established; no such session, function, grant or snapshot was created. A provider dashboard count or separately timed administrator count is insufficient. Do not add a SECURITY DEFINER function as a shortcut.
- C (future recovery policy only): a separately approved provider-backed recovery strategy, scoped schema+ledger recovery semantics and independent Auth/Storage recovery evidence; does not satisfy this adapter's empty-only gate and cannot constitute a bypass. Provider database backups do not include Storage object bytes. Availability/retention, restore and recovery objectives have not been verified by this review.

Recommendation: decide whether the empty-only adapter remains required for staging release or needs a separately reviewed recovery architecture. Do not run any real backup/restore or elevate privileges to make the gate green. Keep STG-05 BLOCKED, Production NO-GO and the separate 836B4 gate HOLD. No claim of independent managed restore, real driver, direct IPv6 route, RPO/RTO, or production readiness.

## Reproducible metadata-only query (executed)

```sql
WITH target AS (
 SELECT oid, rolname, rolcanlogin, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication
 FROM pg_catalog.pg_roles WHERE rolname='nexus_staging_migrator'
), expected(nsp,rel) AS (VALUES ('public','alerts'),('public','analytics_events'),('public','analytics_external_deletion_requests'),('public','analytics_subjects'),('public','challenge_progress'),('public','chat_location_sessions'),('public','content_abuse_reports'),('public','conversation_members'),('public','conversation_reads'),('public','conversations'),('public','dating_likes'),('public','dating_matches'),('public','dating_passes'),('public','device_tokens'),('public','event_attendance_confirmations'),('public','event_attendees'),('public','event_poll_options'),('public','event_poll_votes'),('public','event_polls'),('public','event_question_upvotes'),('public','event_questions'),('public','event_review_reports'),('public','event_reviews'),('public','events'),('public','follows'),('public','friend_requests'),('public','friend_suggestion_dismissals'),('public','friendships'),('public','geofences'),('public','gift_catalog'),('public','gifts'),('public','listings'),('public','messages'),('public','nexa_place_external_refs'),('public','nexa_place_saves'),('public','nexa_places'),('public','notification_frequency_caps'),('public','notification_preferences'),('public','password_reset_rate_limits'),('public','password_reset_requests'),('public','personal_activity_notifications'),('public','pulse_check_ins'),('public','pulse_place_trends'),('public','refresh_tokens'),('public','schema_migrations'),('public','social_links'),('public','stories'),('public','story_reactions'),('public','story_views'),('public','trade_favorites'),('public','trade_offers'),('public','user_achievements'),('public','user_blocks'),('public','user_gamification'),('public','user_id_verifications'),('public','user_photos'),('public','user_strikes'),('public','users'),('public','waves'),('public','xp_events'),('auth','users'),('storage','buckets'),('storage','objects')),
checks AS (
 SELECT e.nsp,e.rel,n.oid IS NOT NULL AS schema_exists,c.oid IS NOT NULL AS relation_exists,c.relkind,
 CASE WHEN n.oid IS NOT NULL THEN pg_catalog.has_schema_privilege(t.oid,n.oid,'USAGE') END AS schema_usage,
 CASE WHEN c.oid IS NOT NULL THEN pg_catalog.has_table_privilege(t.oid,c.oid,'SELECT') END AS table_select,
 CASE WHEN c.oid IS NOT NULL THEN pg_catalog.has_any_column_privilege(t.oid,c.oid,'SELECT') END AS any_column_select,
 CASE WHEN c.oid IS NOT NULL THEN pg_catalog.has_table_privilege(t.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE') END AS any_table_write,
 c.relowner=t.oid AS owned_by_target,c.relrowsecurity AS rls_enabled,c.relforcerowsecurity AS rls_forced
 FROM expected e CROSS JOIN target t LEFT JOIN pg_catalog.pg_namespace n ON n.nspname=e.nsp
 LEFT JOIN pg_catalog.pg_class c ON c.relnamespace=n.oid AND c.relname=e.rel
)
SELECT current_database() AS database, current_user::text AS audit_role,
 (SELECT jsonb_build_object('role',t.rolname,'login',t.rolcanlogin,'superuser',t.rolsuper,'bypass_rls',t.rolbypassrls,'create_role',t.rolcreaterole,'create_db',t.rolcreatedb,'replication',t.rolreplication,'parent_memberships',(SELECT count(*) FROM pg_catalog.pg_auth_members m WHERE m.member=t.oid)) FROM target t) AS assessed_role,
 (SELECT jsonb_build_object('expected',count(*),'exists',count(*) FILTER(WHERE relation_exists),'ordinary',count(*) FILTER(WHERE relkind='r'),'schema_usage',count(*) FILTER(WHERE schema_usage),'table_select',count(*) FILTER(WHERE table_select),'any_column_select',count(*) FILTER(WHERE any_column_select),'owned',count(*) FILTER(WHERE owned_by_target),'rls_enabled',count(*) FILTER(WHERE rls_enabled),'rls_forced',count(*) FILTER(WHERE rls_forced),'count_blockers',COALESCE(jsonb_agg(rel ORDER BY rel) FILTER(WHERE NOT COALESCE(relation_exists AND relkind='r' AND schema_usage AND (table_select OR any_column_select) AND (NOT rls_enabled OR (owned_by_target AND NOT rls_forced)),false)),'[]'::jsonb)) FROM checks WHERE nsp='public') AS public_metadata,
 (SELECT jsonb_agg(to_jsonb(c) ORDER BY nsp,rel) FROM checks c WHERE nsp<>'public') AS managed_metadata;
```

The count expressions above aggregate only catalog-derived metadata, not application or managed data. References: [PostgreSQL 17 access privilege inquiries](https://www.postgresql.org/docs/17/functions-info.html), [snapshot synchronization](https://www.postgresql.org/docs/17/functions-admin.html), [Supabase roles](https://supabase.com/docs/guides/database/postgres/roles), [Supabase backup scope](https://supabase.com/docs/guides/platform/backups).

Evidence registration only; [skip ci]; no runtime source, migrations, workflow, manifests, roles, credentials or infrastructure changes. No CI success claimed.
