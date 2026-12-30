# RC14-P1.2 — exact-source disposable PostgreSQL replay

**Status: OPERATOR_REPORTED_SYNTHETIC_LOCAL_PASS (2026-12-30)** — the operator subsequently ran the pinned replay on WSL with the two exact local images and supplied its terminal transcript. The agent session itself was denied Docker Engine access; this is operator-provided evidence, not an independently witnessed runtime. Managed capture/restore and release remain HOLD. This result is distinct from historical C.3-D/R2 evidence.

- Runtime source revision: `b9361470b1b717511be15625edaf9b15a9ce28d4` (R1 Linux qualification: 31/31; 74 migration blobs; SonarCloud PASS).
- Source manifest commit: `49caa8c7a188337ea856a996b35a791226dedb5c`; manifest remains 74 candidate files, 71 ledger entries for the fixture.
- Historical image IDs remain exactly PostGIS `sha256:6a01569e512c9a8650b51b60f167fbccc05f3604078f646b26162bddb77bcdc8` and Node `sha256:9a2ed90cd91b1f3412affe080b62e69b057ba8661d9844e143a6bbd76a23260f`. Missing images are a stop, never an implicit pull.

The older R2 README pins the historical runner and adapter, **not** R1's changed integration/adapter/harness bytes. Do not mix the two baselines. This replay creates a private temporary kit from the pinned Git object without touching the worktree, preserving the existing local network-none runner and its guards.

## Operator steps (WSL/Linux, preloaded images)

From an existing local Git checkout of this repository, first ensure the approved commit and this new replay script are available from the repository. No fetch/pull is performed by this script. If needed, use the normal authenticated Git fetch procedure separately; never download replacement images.

```bash
# From the repository root, on WSL/Linux:
bash docs/qa/rc14-p1.2-local/replay.sh --verify-only "$PWD"

# Only when authorised for disposable local synthetic runtime:
bash docs/qa/rc14-p1.2-local/replay.sh --run "$PWD"
```

The verify-only mode reconstructs seven files in a private temporary directory, checks exact Git blob IDs and SHA-256, syntax-checks the two historical shell scripts, then exits without Docker. The run mode additionally requires a local Docker endpoint and the two exact preloaded image IDs. It runs the original isolation mechanism (`--pull never --network none`, non-root postgres, read-only kit, no host ports, no Docker socket or provider credentials inside the fixture) and cleans up its own temporary directory. The runtime environment drops inherited provider variables.

## Evidence pins

| Filename | Git blob | SHA-256 |
| --- | --- | --- |
| `inside.sh` | `225496a43ec32c97622a5f7542f0a910319a2ab3` | `f3e5053e01a98c94182fa6228be1903cdd902ad65b27e79353028ea6a9006b6b` |
| `integration.cjs` | `be13413053e47dcbac7bdf1de16f9f89375beca8` | `bf41e60d9c739ade184d939942e82fbbbf82d1095635018f1725af3a16f6f83b` |
| `run-local.sh` | `888aa1e59453fe257d37340ea5ba5fe9ec521108` | `74c3e1e796b834cda87691894df32efbf830e9662bf6ea441eacaea8455a95a8` |
| `rc01-backup-capture-adapter.cjs` | `9758f97cff4725b97a85d1e74d9559bf75aa4232` | `2d9525b92fbece8c6a95d1affd8c3cb8bfea8978a69eded307db31622fd48555` |
| `rc01-backup-harness.cjs` | `536954dec2a923f63274959834894fa6f44866b6` | `cfd9067146294a9b77e8a43b2de9507de0f416fbc72bdf3b26157a597b92eb0b` |
| `rc01-backup-source-manifest.json` | `25570791246ee1ae53985416c71dd3389370b0ba` | `99cf91cb9b3178a1628ad042ba7a10147c4bb9b8ca2e071d840561fde0d58dcf` |
| `inf-09b-managed-baseline.json` | `86629224b75b288fa4d810392837e8946806b921` | `98a3a8fbe80c94dda53e1a64d4be28ee8fae848a1e4a6490fae8b419bb4e9c07` |

## Required runtime evidence

- `RC14_P12_SOURCE_COMMIT=b9361470b1b717511be15625edaf9b15a9ce28d4` and `RC14_P12_KIT_BLOBS_7_OF_7_PASS`.
- Exact local image identities and PG17.12+ version, only loopback inside the network-none container.
- `LOCAL_PG_POSTGIS_FIXTURE PASS`, `LOCAL_CAPTURE_AUTHENTICATED PASS`, `LOCAL_PUBLIC_SCHEMA_TOC PASS`, `LOCAL_PUBLIC_SCHEMA_ACL PASS`, `LOCAL_RESTORE_SCHEMA_LEDGER PASS` (62 relations, 71 ledger names, 59 empty application tables).
- Final `SYNTHETIC_LOCAL_PASS` JSON and `RC14_P12_REPLAY_COMPLETED`, zero exit code. Record only sanitized stage markers, no archive, keys, row values or credentials.
- No failures may be waived. Historical R2 operator attestation is not a new exact-source runtime result.

## Operator replay evidence — 2026-12-30

The operator-provided terminal transcript was reconciled with the exact script at PR #1287 head `df099c8e4fe2b7e0487744aeae4f4bb4ce6be8af` (script blob `f52caea205f08fb14e69ca4ae8158f84325e350e`). Both verify-only and run modes reported all seven pinned blobs. The two image IDs matched the pins above.

```text
RC14_P12_SOURCE_COMMIT=b9361470b1b717511be15625edaf9b15a9ce28d4
RC14_P12_KIT_BLOBS_7_OF_7_PASS
v24.11.1
pg_dump (PostgreSQL) 17.12
LOCAL_PG_POSTGIS_FIXTURE PASS 170012 3.7.0
LOCAL_CAPTURE_AUTHENTICATED PASS 29887
LOCAL_PUBLIC_SCHEMA_TOC PASS owner=pg_database_owner skipped=1
LOCAL_PUBLIC_SCHEMA_ACL PASS
LOCAL_RESTORE_SCHEMA_LEDGER PASS 62/62 relations; 71/71 ledger; 59/59 empty app tables
{"status":"SYNTHETIC_LOCAL_PASS","network":"none","managedConnection":false,"productionData":false,"source":"49caa8c7a188337ea856a996b35a791226dedb5c","restoredRelations":62,"restoredLedger":71,"elapsedMs":2455,"scope":"schema shape and ledger transport, not real migration/managed driver acceptance"}
RC14_P12_REPLAY_COMPLETED source=b9361470b1b717511be15625edaf9b15a9ce28d4
```

All required stage and completion markers are present; the script reached its final success echo. The operator did not separately print the process exit code. The malformed outer terminal-paste closing token occurred after the completion marker, not during the replay. Earlier terminal shell errors and the separate failed direct staging connection (IPv6 network unreachable) are not part of this runtime acceptance. No managed connection was established by the replay, and the direct staging attempt is not evidence of TLS or authentication acceptance.

Pre-existing exact-head CI at the operator script revision: [Linux 31/31, migrations 74/74 and replay 7/7](https://github.com/ValentinGanchevA1/general/actions/runs/52771565091), [Render build](https://github.com/ValentinGanchevA1/general/actions/runs/52771572971) and SonarCloud PASS. The operator result certifies only the disposable local synthetic schema/ledger transport scope stated below. Do not equate it with actual migration or managed-driver acceptance.

### Acceptance boundary

The existing fixture exercises real local TLS, an exported repeatable-read snapshot and two real pg_dump streams, authenticated capture and a disposable destination database. The R1 synthetic unit suite covers failure/rollback handling and same-snapshot argument binding. This replay alone does **not** independently demonstrate concurrent-writer snapshot visibility, server-observed rollback after injected failure, full schema/ACL/ledger-timestamp parity, application migration execution, managed driver, provider recovery or actual data integrity. Those remain separate test/readiness items. C.3-F4 count privilege blocker remains HOLD; do not broaden grants, select user data or connect as an elevated role.

No merge or release authorization follows from source verification or this synthetic replay. PR #1287 remains draft, dependent on draft PR #1284 and the unresolved connected/managed acceptance gates. STG-05 BLOCKED; Production NO-GO.
