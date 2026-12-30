# RC14-P1.3 — Disposable PostgreSQL Snapshot & Failure Recovery Qualification

**Status: RUNTIME HOLD** — source preparation and synthetic control-flow tests only. Local Docker Desktop Linux Engine access was denied in the agent session. Do not treat this as new runtime acceptance.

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

**Scope:** disposable local synthetic only. No managed driver, actual staging/production recovery, application data/real migrations, network change, elevated provider grants, deployment, merge or publication. PR #1287 remains draft. STG-05 BLOCKED / PRODUCTION NO-GO.
