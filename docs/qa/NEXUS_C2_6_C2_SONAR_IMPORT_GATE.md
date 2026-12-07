# C2.6-C.2 Sonar import gate

Accepted functional baseline: 29b226b0e7713668c1211508083af3019f6a4b3f. Source preflight PR #1260: fb150a438ae1918950e3c5bd16dee2621c754883.
This candidate-only workflow has no scanner, token exchange, OIDC grant, or publication job. Existing permissions and Sonar properties remain unchanged. The PR #1260 scope baseline is not applicable: its migration inventory and tree differ. Candidate diagnostic inventory anchors to the accepted integration tree plus explicit reviewed additions; it does not configure exclusions or scanner scope.

Required offline evidence: exact checkout, six TypeScript configs and data-only archive roundtrip, source encoding/Python diagnostic inventory, source/test classification, backend/mobile LCOV normalization and same-run artifact digest/byte parity. Existing targeted security coverage remains separate. Full Jest coverage may expose additional regressions; no skipped disposable tests count as exercised coverage.

**Actual import gate: BLOCKED.** Before separate authorization, require exact candidate SHA, reviewed scanner execution boundary and project binding, same-head LCOV/context artifact digest, scanner logs showing both reports imported, analyzed revision and analysis/CE task ID, successful CE processing, and actual Quality Gate result for that analysis. No preflight success substitutes for these. Do not enable scanner, grant permissions, or change credentials under this scope.

STG-05 NO-GO; MW-P0.4 BLOCKED; managed attestation UNVERIFIED; remote authorization FALSE.
