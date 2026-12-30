# RC14-P1.3 — Disposable PostgreSQL Snapshot & Failure Recovery Qualification

**Status: OPERATOR_REPORTED_SYNTHETIC_LOCAL_P13_PASS (2026-12-30)** — operator provided a full WSL terminal transcript with all pinned-source, image, runtime and completion markers plus explicit zero exit code. Agent Docker access remained denied; this is operator-provided evidence, not agent-witnessed execution. Actual managed recovery and release remain HOLD.

## Source boundaries

- P1.3 pinned source: `5d3f30c5a47e4936e7478c9b9996cac48058a4e4`. Replay verifies eight exact Git blobs and SHA-256 digests.
- P1.2 remains independently reproducible from `b9361470b1b717511be15625edaf9b15a9ce28d4` using its original replay script and seven historical blobs. The current integration fixture is extended for P1.3, not rewritten in the historical commit.
- Adapter, harness, 74 migration source blobs, catalog/manifest, inside.sh and run-local.sh remain unchanged. Two existing preloaded image IDs remain exactly PostGIS `sha256:6a01569e512c9a8650b51b60f167fbccc05f3604078f646b26162bddb77bcdc8` and Node `sha256:9a2ed90cd91b1f3412affe080b62e69b057ba8661d9844e143a6bbd76a23260f`. Missing image: stop; no pull or substitute.

## Tests

| Probe | Required independent runtime observation |
| --- | --- |
| Snapshot isolation | Actual schema stream completes first. In a separate local administrator session, commit a change to one synthetic ledger timestamp before the ledger dump starts. A fresh reader must see the changed timestamp while the exporting repeatable-read transaction still sees the initial value. Both dump argument lists must bind the same actual exported snapshot ID. |
| Restore ledger | All 71 restored filename/timestamp pairs equal the pre-writer data, while the independent source still contains the committed change. Reset the single synthetic timestamp before the failure probe. |
| Server-observed rollback (success/failure) | Observe restricted backend in an active transaction before ROLLBACK and idle with no transaction after ROLLBACK, using a distinct local admin session. After close, the captured backend must vanish and no restricted capture sessions may remain. |
| Injected stream failure | Complete the first real schema stream; inject a deliberate exception before the second stream. Require the exact redacted adapter failure, rollback and close exactly once, no partial/sealed output, no additional restricted sessions, and unchanged synthetic ledger. |
| Synthetic metadata restore | Compare names/owners, column order/type/nullability/default/identity/generated metadata, constraints, index definitions, view definitions and effective relation ACLs for 62 local fixture relations. Existing public schema ACL and 59 empty-table checks remain mandatory. |

The hardening regression tests are in-memory control-flow tests, not a substitute for these PostgreSQL observations. The injected failure is a deliberate stream failure, not a DB write/rollback of application data or an actual pg_dump child crash. Synthetic metadata equality is not full provider/schema semantic parity or real migration execution.

## Operator replay

Run from an existing WSL/Linux repository checkout containing this exact source and replay script. The wrapper reconstructs private kit files from Git objects and verifies all eight; it does not fetch, install, pull, pass provider credentials or mount the repository into the container. Runtime uses the original network-none container with localhost TLS and no host port.

```bash
bash docs/qa/rc14-p1.3-local/replay.sh --verify-only "$PWD"
bash docs/qa/rc14-p1.3-local/replay.sh --run "$PWD"
```

Required sanitized output:
- `RC14_P13_KIT_BLOBS_8_OF_8_PASS`, `RC14_P13_SOURCE_COMMIT=5d3f30c5a47e4936e7478c9b9996cac48058a4e4`, exact images and PG17.12+.
- `RC14_P13_EXPORT_SNAPSHOT_WRITER PASS`, `RC14_P13_SUCCESS_ROLLBACK PASS`.
- `LOCAL_CAPTURE_AUTHENTICATED PASS`, `LOCAL_PUBLIC_SCHEMA_TOC PASS`, `LOCAL_PUBLIC_SCHEMA_ACL PASS`, `LOCAL_RESTORE_SCHEMA_LEDGER PASS`.
- `RC14_P13_LEDGER_TIMESTAMP_PARITY PASS`, `RC14_P13_RELATION_METADATA_PARITY PASS`.
- `RC14_P13_INJECTED_FAILURE_ROLLBACK PASS`, `RC14_P13_FAILURE_NO_ARTIFACT PASS`.
- Final `SYNTHETIC_LOCAL_P13_PASS` JSON and `RC14_P13_REPLAY_COMPLETED`, script exit 0. No failure may be waived. Record only sanitized markers, no secrets, keys, archives or row values.

## Operator runtime evidence — 2026-12-30

Reconciled with exact PR #1287 checkout `4becdfd205995dcd71f849c5b84e2f23466991ad`, replay blob `23d7acec7eb2dcb60bf42110126a3ef270546837`, runtime source `5d3f30c5a47e4936e7478c9b9996cac48058a4e4`. Both verify-only and run modes reported all eight pinned files; the exact preloaded PostGIS and Node image IDs matched the pins above.

```text
RC14_P13_SOURCE_COMMIT=5d3f30c5a47e4936e7478c9b9996cac48058a4e4
RC14_P13_KIT_BLOBS_8_OF_8_PASS
v24.11.1
pg_dump (PostgreSQL) 17.12
LOCAL_PG_POSTGIS_FIXTURE PASS 170012 3.7.0
RC14_P13_EXPORT_SNAPSHOT_WRITER PASS same_snapshot_two_streams
RC14_P13_SUCCESS_ROLLBACK PASS server_idle_then_closed
LOCAL_CAPTURE_AUTHENTICATED PASS 29887
LOCAL_PUBLIC_SCHEMA_TOC PASS owner=pg_database_owner skipped=1
LOCAL_PUBLIC_SCHEMA_ACL PASS
LOCAL_RESTORE_SCHEMA_LEDGER PASS 62/62 relations; 71/71 ledger; 59/59 empty app tables
RC14_P13_LEDGER_TIMESTAMP_PARITY PASS 71/71 pre_writer_rows
RC14_P13_RELATION_METADATA_PARITY PASS 62/62
RC14_P13_INJECTED_FAILURE_ROLLBACK PASS server_idle_then_closed
RC14_P13_FAILURE_NO_ARTIFACT PASS empty_output_unchanged_ledger
{"status":"SYNTHETIC_LOCAL_P13_PASS","network":"none","managedConnection":false,"productionData":false,"source":"49caa8c7a188337ea856a996b35a791226dedb5c","restoredRelations":62,"restoredLedger":71,"concurrentWriter":true,"serverObservedRollback":true,"partialArchive":false,"elapsedMs":2476,"scope":"synthetic schema and ledger snapshot/rollback, not application migrations, managed driver or actual user data"}
RC14_P13_REPLAY_COMPLETED source=5d3f30c5a47e4936e7478c9b9996cac48058a4e4
RC14_P13_EXIT_CODE=0
```

All required recovery test markers and the explicit zero exit code are present. The operator-reported earlier paste error precedes the successful Git fetch and replay, and is not a failed replay. Duration is fixture-only (not an RPO/RTO). Evidence admission is scoped to the disposable fixture: actual same-snapshot writer visibility, success/failure rollback and termination, timestamp/metadata parity and absent partial artifact. No managed connection, actual migration/application data, provider recovery or actual pg_dump subprocess-crash qualification is established.

Exact-head source and CI at the operator checkout: [Linux 35/35, 74/74 and pinned kits 7/7 + 8/8](https://github.com/ValentinGanchevA1/general/actions/runs/52774839429), [Render build](https://github.com/ValentinGanchevA1/general/actions/runs/52774847266), SonarCloud PASS without new findings. Maps to STG-05 Acceptance Register S05-03 (scoped evidence only; row remains HOLD) and the disposable failure-recovery subset of S05-02 (planned actual upgrade still HOLD). Do not duplicate these tests without an affected-source or scope reason.

**Scope:** disposable local synthetic only. No managed driver, actual staging/production recovery, application data/real migrations, network change, elevated provider grants, deployment, merge or publication. PR #1287 remains draft. STG-05 BLOCKED / PRODUCTION NO-GO.
