# NEXUS Release First — Phase II.6 managed ledger fingerprints

Date: 2026-12-07 UTC. Disposition: PASS for managed provider fingerprint observation only; runtime binding UNVERIFIED; STG-05 and production NO-GO.

## Scope and provenance
This owner-approved documentation-only update to draft #1263 carries forward the recorded Phase II.6 checkpoint, not a fresh database query. See [Phase II.5](NEXUS_RELEASE_FIRST_PHASE_II_5_MANAGED_PROVENANCE_2026-12-07.md) for historical ledger-only filenames and exact applied_at timestamps. No historical records or migration bytes changed. No remote write, deploy, credential access, infrastructure change or cost.

Master 866b15ea736e6472f620be82ec02c174ad745e8a (72 migrations); C2 #1228 6d0ac08a333c5794ccc251da12edec190a434cc9 (74 migrations; historical SHA-256 fb2dee8427253f4420c09848e94600f6f5ee57338cff3371f924c03769763e5d). #1261 historical production reconciliation at efedbb227c8666f8f63c23661850b4aab4a89c69 is synthetic-subset evidence, not remote execution authorization.

| Observation | NEXUS-STAGING | G88 production |
| --- | --- | --- |
| Provider project | dvpgvchvackudnjyosag | hmtwlkplyjbskljntdkl |
| Timestamp UTC | 2026-12-07T07:54:32.657378Z | 2026-12-07T07:54:33.833665Z |
| Ledger rows | 71 | 85 |
| Master matches | 71 | 71 |
| Ledger-only | 0 | 14 |
| Master-only | 1 | 1 |
| SHA-256 | daebc6ea548434947452f5c3527dc223ffbc53758158dcd92457ef524bce073a | 43c1280b839f6eb5b4c9a78650656aedf2420fa8b1874a44d9f68268ed457522 |

Recorded canonicalization: migration filenames and applied_at timestamps in canonical UTC representation, sorted by filename COLLATE "C". Tracker public.schema_migrations has filename TEXT and applied_at TIMESTAMPTZ, no SQL checksum. Exact serialization implementation was not independently replayed during this documentation update; do not infer historical SQL-byte integrity from this digest.

## Invariants and blockers
- Both managed targets lack 0079_user_ugc_terms_acceptances.sql and corresponding table, 0077 account cleanup outbox and both 0080 effects. MIG-0079 remains P0 BLOCKED; actual UGC enforcement flag UNKNOWN. Never treat version-only acceptance as affirmative hash-bound consent.
- Preserve all 14 production ledger-only filenames and timestamps; guard rejects unknown history absent reviewed reconciliation. No blanket allowlist, ledger rewrite, migration execution or startup migration runner.
- Conditional numbering only: 0080_function_search_path_hardening.sql (blob 6178ccf19d13de02a550f73569f47afbd1b43115), proposed 0081_account_deletion_capability.sql (original blob 3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0), expected unified inventory 75; no rename authorization.
- Managed fingerprint is not actual TypeORM pool fingerprint; runtime must not gain tracker SELECT to facilitate attestation. Separate owner metadata channel and restricted runtime identity evidence.
- INF-01 binding, INF-02 worker TLS/ACL, INF-03 Redis isolation, INF-04 backup/restore and INT-03 semantic reconciliation remain open/blocked. OFF-01–17 unified acceptance NOT RUN. See [Phase II.7](NEXUS_RELEASE_FIRST_PHASE_II_7_ACL_ROOT_CAUSE_2026-12-07.md).

Stability before expansion. Security before release. Product before features.
