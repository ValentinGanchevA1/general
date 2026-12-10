# MANY WORLDS combined validation — DO NOT MERGE

Validation only, on a dedicated branch with no deployment. Current source master 866b15ea736e6472f620be82ec02c174ad745e8a; Fusion #1198 05d55b772e1151e3077546ffe5f96508f0027f1b; Portal #1048 44a860d55c4537d6bb13cefa8108f24aad4a4c15. Combine the exact source deltas on master, preserve both typed routes, and run combined CI, isolated Android QA package compile/signature verification, and scoped LCOV evidence. The offline APK uses worlds-qa-ci.invalid and placeholder provider config: not a usable app for login/device E2E; no APK distribution.

## Staging attestation (2026-12-01, read-only)
- Render workspace g88: nexus-staging-api exists, auto-deploy off, suspended by billing. g88-api and web demo also suspended by billing.
- Only g88-redis listed, suspended. No dedicated staging Redis.
- Supabase NEXUS-STAGING ACTIVE_HEALTHY, PostgreSQL 17.12, PostGIS present, zero public base tables, no public.schema_migrations. No changes were made.
- Connected QA APK remains NO-GO. Do not configure production endpoints or provider credentials. After billing recovery, provision isolated Redis and approved staging schema/runtime, then attest API/DB/Redis/provider boundaries before manual QA dispatch.

## Evidence to collect for the 2026-12-06 combined head
- [ ] Combined Mobile/Backend CI, ESLint, security and Android build.
- [ ] Offline QA compile and package/signature verification; no connected APK.
- [ ] LCOV artifact and reconciliation of SonarCloud findings (source gates: #1048 nine; #1198 three; individual findings still unreviewed). This is separate evidence, not a SonarCloud coverage claim.
- [ ] iOS smoke and device checks, two-account visibility, viewport persistence and manual filter precedence.

Keep this validation PR Draft; never merge it into master. Merge source PRs separately only after their own sign-off. No production flags/deploy.

## Workflow trigger
The dedicated offline workflow is restricted to this QA branch. A branch push must register a run before counting offline build/LCOV evidence; creation of a branch/PR alone is not proof that the push-only workflow ran.

## Fusion resync — 2026-12-02
Source Fusion head `61dc41f` (refactor and regression tests); both changed files copied exactly. Source Mobile/Backend CI passed; Sonar report 3 issues (was 7), details pending. Offline workflow adds a same-repository, exact-head-branch pull_request trigger; no secrets or live endpoint. Verify the actual run before claiming offline QA completion.

## MW-P0.3 source synchronization — 2026-12-06

- Previous validation head: `c53f691c67d5ef16d0bfd896f50a33a3d690d42d`; historical base: `8f0fb353dfd137fad5eb1076fbea72cd775b0d0b`.
- Master: `866b15ea736e6472f620be82ec02c174ad745e8a`.
- Fusion #1198: `05d55b772e1151e3077546ffe5f96508f0027f1b`; source CI 155/155 suites, 837/837 Mobile tests; Android run [47648956740](https://github.com/ValentinGanchevA1/general/actions/runs/47648956740) PASS.
- Portal #1048: `44a860d55c4537d6bb13cefa8108f24aad4a4c15`; source CI 153/153 suites, 827/827 Mobile tests; 1064 backend tests passed, 31 skipped; Android run [47652964588](https://github.com/ValentinGanchevA1/general/actions/runs/47652964588) PASS.
- Source deltas: 18 Fusion files + 14 Portal files, one overlapping path (navigation/stacks.ts). Combined typed routes are identical to the existing QA branch. Keep both QA-only paths; 33 paths differ from current master.
- Source Sonar gates passed with 3 and 9 issues respectively, zero hotspots; individual findings and LCOV import remain unverified. Disposable SQL role rehearsal is not runtime privilege or remote bootstrap sign-off; account deletion permission conflict remains open in the source evidence.
- All evidence checkboxes above remain unchecked for the new combined head. Historical staging attestation is not a current environment verification. No merge to master, deployment, provider credentials, or remote DB changes. Draft / DO NOT MERGE.
