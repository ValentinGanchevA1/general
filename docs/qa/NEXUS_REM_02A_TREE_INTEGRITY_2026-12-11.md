# REM-02A tree integrity evidence — 2026-12-11

DRAFT/HOLD — NO MERGE — NO DEPLOY — DISPOSABLE ONLY.

Verified snapshot: C2 6d0ac08a333c5794ccc251da12edec190a434cc9; INF 4981fb18d435c7032d15e01efcfe0814ce5078f2; candidate 4f58424bb8d8516122a8b63413f8bfb9f75cad9c; ancestor d2e13b7a114ab4ff9ea2468cd045b12dcfaf5c44; master fb8bb2ad65154ad7e159ebc602f503c709138c34.

GitHub contents API at each immutable ref returned 74 migration entries; 73/73 common actual blob IDs matched manifest in each ref (219/219 comparisons), zero mismatches. C2 0080_account_deletion_capability.sql blob 3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0; INF and candidate 0080_function_search_path_hardening.sql blob 6178ccf19d13de02a550f73569f47afbd1b43115. No 0081 in these directories. No managed provenance or numbering authorization inferred.

Recursive Git tree API returned truncated=false for all four source trees. Leaf counts ancestor 1432, C2 1456, INF 1499, candidate 1500. Union 1517 including candidate-only evidence path: 1275 identical source states (including that absent-on-both path), 183 INF-only, 25 C2-only, 34 divergent bilateral states. Classification uses mode/type/blob relative to ancestor; not a textual merge or semantic acceptance. Candidate differs from INF only by docs/qa/NEXUS_REM_02A_BASELINE_INVENTORY_2026-12-11.md at verified snapshot. Historical master base 866b15ea736e6472f620be82ec02c174ad745e8a to master: 28 commits, 17 documentation paths in net compare; no source/migration changes reported. Individual commit semantic review outstanding.

MIG-0080 HELD. No migration rename, executable unified manifest, source reconciliation, managed operations, disposable runtime acceptance, CI/Sonar/LCOV acceptance claimed. Next: reconcile worker/capability contracts offline; keep source changes dependent on migration resolution held. STG-05 BLOCKED; production NO-GO; MANY WORLDS FROZEN.
