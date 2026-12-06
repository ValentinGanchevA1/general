# SonarCloud CI preflight (Phase VII)

Validation-only candidate; not a scanner or a migration of the analysis method.

- Baseline: `866b15ea736e6472f620be82ec02c174ad745e8a`.
- Existing Automatic Analysis, Quality Gate, ruleset and CPD configuration remain unchanged.
- The workflow is restricted to this same-repository draft branch and checks out the exact PR head.
- All tracked tsconfig*.json files are resolved using the installed frozen pnpm workspace. The workflow captures the NUL-delimited Git index with the Linux runner's absolute Git executable and reuses it for LCOV validation. The validator reads the inventory through stdin from the repository root and does not spawn OS processes.
- Backend and mobile Jest collect production TypeScript coverage with explicit test and declaration exclusions. Backend database tests use only the disposable local PostgreSQL service, as in existing CI.
- LCOV verification requires nonempty reports, tracked regular source files under the expected package, complete records, and line coverage entries. Original reports remain untouched; normalized reports use repository-relative paths. Only normalized LCOV reports are retained as a short-lived GitHub Actions artifact.
- No Sonar authentication, scanner submission, release signing, publishing, remote database operations or deployment.

## Acceptance

Inspect the exact-head preflight run and validator regression results (including malformed tracked-file inventories), resolved configuration count, Jest results, and normalized LCOV record counts. This is not a full LCOV grammar validator, a source coverage completeness proof, or a SonarScanner analysis. Check actual scanner import after a separately authorized migration. Python runtime and source encoding diagnostics remain separate. Do not merge this draft without separate approval and a reviewed cutover plan.
