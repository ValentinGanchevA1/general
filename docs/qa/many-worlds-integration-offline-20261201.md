# MANY WORLDS combined validation — DO NOT MERGE

Validation only, on a dedicated branch with no deployment. Base master 8f0fb353dfd137fad5eb1076fbea72cd775b0d0b; Fusion #1198 db1333ce8f1e9ebba7996706cb7cd208f2ac2b79; Portal #1048 af5ae2f04215b95dec3b777c490dbb9212bcfe83. Apply Portal hunks to the Fusion head, preserve both typed routes, and run combined CI, isolated Android QA package compile/signature verification, and scoped LCOV evidence. The offline APK uses worlds-qa-ci.invalid and placeholder provider config: not a usable app for login/device E2E; no APK distribution.

## Staging attestation (2026-12-01, read-only)
- Render workspace g88: nexus-staging-api exists, auto-deploy off, suspended by billing. g88-api and web demo also suspended by billing.
- Only g88-redis listed, suspended. No dedicated staging Redis.
- Supabase NEXUS-STAGING ACTIVE_HEALTHY, PostgreSQL 17.12, PostGIS present, zero public base tables, no public.schema_migrations. No changes were made.
- Connected QA APK remains NO-GO. Do not configure production endpoints or provider credentials. After billing recovery, provision isolated Redis and approved staging schema/runtime, then attest API/DB/Redis/provider boundaries before manual QA dispatch.

## Evidence to collect
- [ ] Combined Mobile/Backend CI, ESLint, security and Android build.
- [ ] Offline QA compile and package/signature verification; no connected APK.
- [ ] LCOV artifact and reconciliation of SonarCloud findings (#1048: six; #1198: seven at last report). This is separate evidence, not a SonarCloud coverage claim.
- [ ] iOS smoke and device checks, two-account visibility, viewport persistence and manual filter precedence.

Keep this validation PR Draft; never merge it into master. Merge source PRs separately only after their own sign-off. No production flags/deploy.

## Workflow trigger
The dedicated offline workflow is restricted to this QA branch. A branch push must register a run before counting offline build/LCOV evidence; creation of a branch/PR alone is not proof that the push-only workflow ran.

## Fusion resync — 2026-12-02
Source Fusion head `61dc41f` (refactor and regression tests); both changed files copied exactly. Source Mobile/Backend CI passed; Sonar report 3 issues (was 7), details pending. Offline workflow adds a same-repository, exact-head-branch pull_request trigger; no secrets or live endpoint. Verify the actual run before claiming offline QA completion.
