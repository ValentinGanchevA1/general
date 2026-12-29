# SONAR-06 — Coverage and reporting integrity

Status: CI evidence / Sonar import pending owner-approved analysis migration.

Current repository uses .sonarcloud.properties for automatic analysis; no sonar-project.properties or scanner workflow at audited master f733b940. SonarQube Cloud automatic analysis does not import JS/TS LCOV: https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/test-coverage/javascript-typescript-test-coverage. Do not disable automatic analysis or change gates as part of this PR.

New credential-free workflow runs existing Jest suites with LCOV, validates all SF paths against each component's src tree, rejects empty/zero-hit reports, duplicate sources and path escape, and uploads repo-relative backend.lcov and mobile.lcov evidence. Database integration suites requiring a connection may skip; standard CI separately uses disposable PostgreSQL. These measurements cover the executed tests and instrumented files, not necessarily every line or Sonar New Code coverage. No coverage threshold or analysis exclusions changed.

## Controlled cutover (separate authorization)
1. Export current project analysis scope, profiles, Quality Gate and New Code baseline. Confirm automatic mode in Administration > Analysis Method.
2. Agree on exact scanner action/version pin, trusted credentials (SONAR_TOKEN in GitHub Secrets), organization/project key and full source/test scope; preserve current Figma CPD exclusions only. Do not change project scope just to improve metrics.
3. In a coordinated change, switch automatic analysis OFF and enable CI analysis. Generate/download both validated artifacts in same exact-SHA workflow before scanning. Set sonar.javascript.lcov.reportPaths=coverage-evidence/backend.lcov,coverage-evidence/mobile.lcov. Confirm no unresolved SF paths; verify PR and master coverage imported, gate unchanged, rollback to previous analysis method if cutover fails.
4. Only then consider a new-code coverage threshold with owner approval. Do not claim imported coverage from artifact presence alone.

## Issue-count reconciliation
Previous immutable audit e2a08faf: Issues Search API and GitHub check = 892 unique OPEN/CONFIRMED new-code findings; legacy measures new_violations/new_code_smells = 629; difference 263. Master 1f3462b6: 889 unique findings. Audit evidence: https://github.com/ValentinGanchevA1/general/actions/runs/47167241263 and https://github.com/ValentinGanchevA1/general/actions/runs/47167374565. These are different analysis snapshots and must not be mixed.
For each reconciliation, record exact analysis revision and timestamp before and after the paginated search, issue status filters, New Code period, legacy measures and MQR impact counts. Compare identical revision/status/scope; impact totals may exceed unique keys. Do not infer the unexplained 263 difference is fixed by coverage. Preserve discrepancy as unresolved until a same-revision API/administrator explanation is obtained.
