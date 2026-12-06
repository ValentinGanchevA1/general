# SonarCloud CI preflight (Phase VII)

Validation-only candidate; not a scanner or a migration of the analysis method.

- Baseline: `866b15ea736e6472f620be82ec02c174ad745e8a`.
- Existing Automatic Analysis, Quality Gate, ruleset and CPD configuration remain unchanged.
- The workflow is restricted to this same-repository draft branch and checks out the exact PR head.
- All tracked tsconfig*.json files are resolved using the installed frozen pnpm workspace. The workflow captures the NUL-delimited Git index with the Linux runner's absolute Git executable and reuses it for LCOV validation. The validator reads the inventory through stdin from the repository root and does not spawn OS processes.
- Backend and mobile Jest collect production TypeScript coverage with explicit test and declaration exclusions. Backend database tests use only the disposable local PostgreSQL service, as in existing CI.
- LCOV verification requires nonempty reports, tracked regular source files under the expected package, complete records, and line coverage entries. Original reports remain untouched; normalized reports use repository-relative paths. Only normalized LCOV reports are retained as a short-lived GitHub Actions artifact.
- No Sonar authentication, scanner submission, release signing, publishing, remote database operations or deployment. The prepared scanner job has a literal false job condition and cannot run in this draft.

## Acceptance

Inspect the exact-head preflight run and validator regression results (including malformed tracked-file inventories), resolved configuration count, Jest results, and normalized LCOV record counts. This is not a full LCOV grammar validator, a source coverage completeness proof, or a SonarScanner analysis. Check actual scanner import after a separately authorized migration. Python runtime and source encoding diagnostics remain separate. Do not merge this draft without separate approval and a reviewed cutover plan.

## SONAR-MIG-PR-02 — dormant scanner and scope contract

The existing preflight remains credential-free. It uploads normalized LCOV, downloads the same-run exact-head artifact with digest mismatch treated as an error, and compares both files byte-for-byte. The scanner job depends on the preflight but its literal false condition takes precedence: no runner or OIDC exchange is requested for that job. Static contract tests reject removed or variable-based interlocks, global OIDC permissions, mutable action references, repository secrets, widened triggers, changed CPD policy and incorrect LCOV handoff. These tests are repository-specific text assertions, not a general YAML parser or a proof against arbitrary workflow modifications.

The candidate uses official immutable references:
- SonarSource/sonarqube-auth-action @ b372e2c2930aadfcc4f4399446da1e12772709ad (GitHub verified commit).
- SonarSource/sonarqube-scan-action @ 70bad232163b09d998ea0707ee80c0ec80798c16 (v8.5.1 tag resolved to this commit; GitHub reports unsigned; provenance review remains a cutover prerequisite).
- actions/download-artifact @ 9000827ccba6bdab643e8b6fd33ac0654aef8333 (v8.0.2; GitHub verified commit; digest-mismatch error).

The scanner would use EU SonarCloud, the existing project key, root checkout, frozen dependencies without lifecycle scripts, and shared TypeScript compilation. OIDC permission is job-scoped, not step-scoped: all steps in an enabled scanner job would have that permission. The token exchange is immediately before scanning, with export-env false and only the scanner step receiving the short-lived token. No stored repository token is needed. Only the two normalized LCOV reports are restored from the same workflow run. No new source, test or coverage exclusions are introduced; the current two Figma CPD-only exclusions are copied verbatim to scanner arguments. Existing automatic-analysis properties remain untouched. Scanner signature verification stays enabled. The scanner requests the existing quality gate result without changing its definition.

## Cutover prerequisites (separate approval required)

1. Verify this exact candidate revision: preflight and all contract tests PASS, scanner SKIPPED, all eight required GitHub checks PASS, unchanged protected master. Review remaining Sonar issues and verify unresolved review threads; do not dismiss findings.
2. Record current Sonar project settings, analysis method, Quality Gate, Quality Profiles, New Code Definition, global/project analysis inclusions/exclusions, language/test classification, and current master revision. Compare automatic vs CI effective scope before enabling anything. No project key change or quality-gate weakening. Python runtime and source encoding diagnostics remain open; the proposed UTF-8 argument does not resolve invalid source bytes by itself.
3. Review the pinned scanner action provenance and runner/dependency trust boundary, including the job-wide OIDC grant and whether the no-lifecycle-script install resolves all scanner dependencies. Confirm organization-level secretless eligibility and impact on other linked projects. Activation must be a separate authorized operation.
4. Only after explicit authorization: enable secretless for the intended organization/project as supported, disable Automatic Analysis, and replace the literal false guard in a reviewed commit with a restrictive same-repository, approved-branch/event condition. Update the dormant guard tests to enforce the newly authorized condition. Do not add master push or fork execution until separately approved. Run CI-based analysis only after confirming Automatic Analysis is off.
5. Verify the exact submitted revision, project key, branch/PR decoration, LCOV import logs (both reports and no unresolved SF paths), TypeScript/encoding/Python warnings, effective source and test scope, Quality Gate, and required check name/provider (SonarCloud Code Analysis, integration 12526). Missing checks are not PASS. A green preflight is not proof of scanner import. Obtain separate merge authorization.

## Rollback (only if an authorized cutover later fails)

- Stop/cancel in-flight scanner runs if necessary; restore the literal false interlock with a reviewed forward commit and restore the dormant contract tests. Confirm no scanner jobs can execute and no token is exported. Do not force-push or bypass branch protection.
- After CI scanning is disabled, restore the previous Automatic Analysis setting and verify a new analysis on the intended revision. Do not enable both analysis methods simultaneously.
- Restore organization secretless settings only if this migration changed them and an impact review confirms no other linked project relies on them; obtain approval first. No exposed or long-lived token is to be reintroduced.
- Recheck project configuration, master SHA, all required checks and provider IDs, and external deploy isolation. If a required check is missing or Quality Gate fails, keep merge blocked. Report rollback evidence and residual issues before proceeding.

Current state: dormant preparation only. OIDC activation, analysis method switch, scanner execution, merge, production operations and deployments are outside this approval.

## CONFIG-08D/E — tracked source and Python diagnostics

The exact-head preflight now reads the committed tree (not checkout-transformed text) and streams regular Git blobs via the absolute Git executable. It records path and blob ID for UTF-8 BOM, UTF-16/32 BOM, strict UTF-8 decoding failures and NUL/possibly binary data. Known binary extensions are classified separately; unknown types are not silently excluded. Symlink and submodule entries are counted, not followed. No source bytes are logged, no file is rewritten, and historical SQL migrations are untouched. This diagnostic classification is not the Sonar effective source scope; binary extension classification is heuristic.

The inventory includes tracked Python extensions and Python shebangs. It compiles bytes without execution and checks best-effort grammar compatibility from Python 3.10 through the installed interpreter minor (capped at 3.15). It does not import audited modules, execute application or QA code, install Python dependencies, check third-party API compatibility, or analyze Python embedded in other file types. A native compile or grammar success is not a runtime support declaration. Report native interpreter version and per-file results before deciding whether to configure sonar.python.version. Findings are diagnostic, not hidden or silently repaired; malformed inventory, missing/truncated blobs and regression failure fail the step.

No scanner/OIDC change, no global exclusions and no analysis method change. Actual Sonar warning closure remains a separate cutover verification. Source audit results appear in exact-head job logs; the LCOV artifact contract stays unchanged.

### CONFIG-08D/E security correction

The initial automatic analysis reported a command-line path traversal finding. The audit now accepts only a fixed mode argument. The workflow redirects the committed tree into stdin for object enumeration and into inherited descriptor 3 for the audit, with blob bytes on stdin. The Python process never opens an argument-derived pathname. Regression tests exercise invalid extra arguments and both input channels. No warning suppression or scanner configuration change is used.

### CONFIG-08F — maintainability remediation

The six reported open Sonar findings on the previous candidate are addressed in the source audit and its tests: extract encoding and Python reporting from the audit loop, use ASCII-equivalent digit classes in the bytes shebang regex, remove redundant UnicodeError handlers (covered by ValueError), and prepare the trailing-batch fixture before the exception assertion. Added synthetic regression coverage for ASCII shebang classification and mixed inventory aggregation/record order. No workflow, scanner, migration or analysis setting changes. Fresh exact-head CI and Sonar results are required before acceptance; warning closure and runtime compatibility are not implied.

## CONFIG-09F — dormant trust boundary hardening

Supersedes the earlier scanner-side dependency installation description. A separate exact-head, same-repository preparation job has only contents: read. It installs the frozen workspace without lifecycle scripts, compiles shared declarations, and prepares an allowlisted context of JSON and TypeScript declaration files plus bounded internal symlinks. No dependency JS, executable binaries, .bin links or hard links are transported. The preparation job restores the archive into a clean Git archive of the exact revision and compares all tracked tsc --showConfig results with the original installation. The existing preflight and LCOV contract remain intact. Archive digest and same-run artifact digest checks are required before restore.

The dormant OIDC job has no package manager installation, dependency build or compiler invocation. It still runs pinned checkout/download actions and the reviewed first-party stdlib archive validator; these remain inside the job-wide OIDC trust boundary. The type-only context is a candidate, not proof of equivalent Sonar semantic analysis: packages relying on JS or non-declaration TS sources may differ. Do not activate until scanner scope/type parity is separately assessed. The preparation job is not a trusted attestation against a malicious authorized PR.

R01: reject any pre-existing sonar-scanner-cli tool cache, pin CLI version 8.5.0.16571 and official distribution, keep GPG verification enabled. No binary is downloaded or run in this phase. R02/R03: remove install and tsc execution from the privileged job. R04: compare returned organization/project against fixed expected identifiers before scan; organization key is taken from the owner-provided SonarCloud organization URL and must be confirmed administratively before activation. No token is exported globally.

The literal false interlock is retained. Organization eligibility, full bundle provenance, scanner import and effective scope, Sonar warnings and analysis revision are still separate cutover prerequisites. No master, migration, OIDC, analysis-method, deployment or exclusion change is authorized.

### CONFIG-09F corrective acceptance

The e3028176 candidate passed 53 regression tests, all existing coverage checks, and Sonar PR decoration with zero new issues. Its preparation restored 54,961 members (133,548,149 bytes) but the raw tsc --showConfig comparison failed at byte 21081, line 385. A local isolated TypeScript experiment demonstrated that implicit outDir excludes contain checkout-dependent absolute paths. The original CI log does not identify the differing field, so the exact cause remains to be confirmed by rerun.

The comparator now reads JSON through fixed descriptors and normalizes only checkout-local absolute exclude entries into tagged relative paths. All other fields, presence, value types and array ordering remain strict. It reports differing field names on mismatch; no mismatch is ignored. Added tests for valid relocation, changed source membership/order/options/excludes and malformed fields. Archive inventory now reports directories, symlinks, JSON and declarations; preparation also downloads its own exact-head context artifact and verifies the archive SHA-256 and byte-for-byte equality. No change to the disabled scanner job or the existing preflight job.

### CONFIG-09F-R2 — Sonar maintainability remediation

The 38a08859 revision passed 57/57 regression tests, all eight workflows, 6/6 configuration parity checks, and both artifact round trips, with the scanner skipped. The archive restored 54,961 members (27,849 declarations, 19,127 directories, 5,358 symlinks, 2,627 JSON files; 133,548,149 bytes). The PR decoration passed but reported two open maintainability findings. Owner-provided Sonar issue details identify AaJNhLoHNbhlxoEKReAJ (restore cognitive complexity) and AaJNhLoHNbhlxoEKReAK (nested context managers). Extracted inventory classification without changing validation or restore ordering and combined the fixed-descriptor contexts. Extended round-trip inventory assertions and added descriptor comparison regression coverage. No workflow, scanner, migration or analysis setting changes. Fresh exact-head CI and Sonar acceptance remain required.

## CONFIG-10E — Master analysis continuity (dormant design)

Acceptance baseline: 2f3f8b271d9f1e5a286e284bf318689daae4f41f. Exact-head eight workflows, 58 regression tests, 6/6 configuration parity checks, both artifact round trips and scanner SKIPPED were verified; Sonar PR decoration reported zero new/accepted issues and zero hotspots. The context inventory was unchanged (54,961 members, 133,548,149 bytes). Run 47712389750, context artifact 16014126080, LCOV artifact 16014086237. Direct Sonar analysis revision and four analysis warnings remain unverified.

### Future routing contract — not activated

- Current PR pilot remains same-repository, exact PR head, and literal false scanner condition; do not change the active trigger here.
- Future master route requires a separately approved push-only trigger restricted to refs/heads/master in repository ValentinGanchevA1/general (ID 1238636759), with the expected default branch. Reject tags, foreign repository identities, created/deleted/forced pushes, malformed or zero commit IDs, inconsistent event after/head_commit/context SHA and unknown run IDs. Do not treat PR merge refs or the latest fetched master as the pushed revision. These checks complement GitHub event authenticity and branch protection; they do not prove either.
- All preparation and scanner checkouts must use the exact pushed revision and full history with no persisted credentials. Use the same credential-free preparation, coverage validation and data-only context handoff as the pilot. Artifact names bind to the revision; validate same-run/repository/branch/revision metadata and both artifact digests, including inner context digest. Never reuse PR artifacts for master. No project key, source scope, CPD, quality gate or ruleset change.
- Master analysis is branch analysis, not PR decoration; do not pass PR properties on a master push. Verify server-side branch/revision/analysis ID and Quality Gate. Avoid changing projectVersion until the project New Code Definition and release version policy are confirmed.
- Before any future submission re-read the authenticated remote master tip and reject stale candidates. Serialize master submissions and do not assume GitHub concurrency guarantees FIFO delivery or cancellation of already submitted server work. Reconcile completed Sonar revision against the current protected master tip, flag missing/stale/failed analyses, and arrange a separately authorized exact-current-tip recovery path. A freshness check alone cannot eliminate a race with a concurrent push or an already queued Sonar analysis. Do not claim every intermediate commit is analyzed; the acceptance goal is that the current master eventually has a verified analysis, with a documented alert/recovery SLA approved before cutover.
- Required check identity/provider, branch protection, organization eligibility, analysis mode, project-level New Code, effective scope/type parity and scanner provenance still require evidence. Do not disable Automatic Analysis until a coordinated owner-approved cutover can preserve both PR and master coverage. Roll back by disabling CI scanner first, then restoring prior automatic settings and verifying analysis continuity; never run both methods concurrently.

The pure design model in scripts/ci/sonar-master-continuity.mjs is imported only by the existing dormant regression test file. It performs no filesystem/network access, authentication, deployment or scanner execution. Synthetic tests validate candidate identity and same-run artifact metadata, not actual GitHub push delivery, digest content, server-side OIDC claims, branch protection or analysis. The active workflow YAML is unchanged; no master push trigger, dispatch or activation mechanism is introduced. This is a design/contract checkpoint, not a master analysis implementation or cutover authorization.
