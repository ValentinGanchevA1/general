# NEXUS Gate 2.3C — disposable runtime ACL rehearsal

**Review-only; no remote SQL, production changes, staging LOGIN activation or deployment.**

Uses existing `Staging Role Disposable Rehearsal` PR workflow, a fixed runner-local PostgreSQL 17/PostGIS service, independent fixture roles and ephemeral credentials. The migration byte manifest is pinned to fbfcca03bc73be9d75b72892348caed52d35c70f; all 71 blob IDs matched master b5dbe1c0890aba2eda72804a7855aec65c8ec091 on 2026-12-02. The 61-relation manifest reproduces the Gate 2.3B baseline and 76 additions as upper-bound candidates. Eight selected relations narrow candidate privileges to explicit columns. Existing broad grants are not represented as final column-minimized permissions.

The experiment recreates extensions in the verified empty CI database's extensions schema, then uses the actual migration runner and checks migration filenames. CI-only entry guard and fixed IPv4 loopback database name prevent provider use. No provider secrets are consumed. It uses actual independent runtime logins **only on the disposable service**; the live Supabase role remains NOLOGIN.

Evidence is the existing Actions job log, including a final JSON block only after assertions pass. The original matrix, runtime extension and outbox tests remain. Added checks cover catalog table/column grants, API-role denial, four invoker triggers, PostGIS schema and discovery, location share, attendance/consent/review, social/dating fixture operations, analytics sequence/trigger, negative admin/managed-schema/TEMP operations and the ten-world registry contract. A separate disposable account-deletion probe reproduces the linked-wave foreign-key failure in the current delete order, then explicitly detaches that fixture to exercise the other cascades. This is not a product fix or a grant of DELETE to the general runtime. Do not copy fixture GRANTs to Supabase.

Known limitations: source SQL shape fixtures are not real NestJS HTTP or Socket.IO, or Android device tests. The account deletion path and moderation require an explicit design decision; worker/external provider calls, Data API toggles, RLS policy, provider TLS, complete source-to-column mapping, and latest-source endpoint integration remain open. Local TLS is intentionally off on the loopback CI service; this does not authorize unverified provider TLS. Master has newer auth/password reset, reporting and users deletion source; migration bytes are unchanged but service behavior is not certified by the pinned review. No automatic release/deploy path is added. Do not merge solely because the fixture passes.

## Running

Open the draft PR Actions checks. Rehearsal uses the existing workflow's GitHub-hosted CI service. The script refuses direct/local workstation invocation unless the guarded CI harness is used. No live credentials are needed. Any failed assertion is a failed rehearsal, not a reason to broaden grants.

## Remaining acceptance

- Full NestJS and Socket.IO two-user flows across enabled domain modules, with mocked external services and actual runtime login; world registry only is covered here.
- Review actual effective provider routine/type/default ACLs and Data API, verify restricted session via provider TLS, complete column and admin/worker isolation audit.
- Resolve deletion FK and external side-effect handling, test reviewer NO ACTION path and verify actual account-deletion endpoint with synthetic fixtures.
- Obtain separate approval for every remote action. No staging LOGIN, remote grants, Render connection, migrations, deployment or connected APK signoff in this gate.
