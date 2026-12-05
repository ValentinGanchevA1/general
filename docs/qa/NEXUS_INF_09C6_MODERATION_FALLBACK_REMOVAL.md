# INF-09C.6 — Legacy moderation fallback removal

Implemented at parent 181d3ba3d816aa5fcd6079ce8846a1c016569a47. No managed authorization.

ID verification admin decision transaction, idempotent retry read, pending list/count and detail now require PrivilegedDbConnections.moderation(). Content report admin list and decision transaction use the same validated pool. No optional DI token or runtime default remains in either service. Public verification start/submit/status and report submission continue using the default DataSource. All admin guards and SQL logic are preserved.

Gate 2.3D no longer injects the legacy moderation token or opens an independent observer pool for these operations; its assertions observe the actual application-owned pool. Missing, runtime-substituted and analytics-substituted moderation credentials must return 503 even with a cached pool. Tests assert no ID decision or report state change on failure, public status/report submission remains available, and ID idempotent retry cannot bypass credential validation. Existing negative SQL, admin guard, linked-wave and cleanup assertions remain. Unit fixtures explicitly supply the required provider; the schema-local content integration fixture is not role isolation evidence.

Scope: application routing and the existing disposable moderation role contract, not managed role provisioning, provider acceptance, process separation or row-level authorization. getOperationalReadiness remains an existing configuration summary, not a live moderation database probe. The previous INF-09C role ACL revocations are disposable only; managed ACL reconciliation and sign-off remain required. STG-05 BLOCKED / production NO-GO.

## Disposable acceptance evidence

Validated source commit: `1e0a6e619c07e7147b9dd945acc12922283819aa`. [Staging Role Disposable Rehearsal run 47580296092](https://github.com/ValentinGanchevA1/general/actions/runs/47580296092): 3/3 jobs passed; Gate 2.3D 95/95 tests passed. The INF-09C.6 evidence reports all seven routing, override, credential rejection, public availability, state preservation and retry assertions true. Migration manifest remains 74 files. This is historical evidence for the validated commit, not a claim about subsequent commits.

Repository-wide legacy consumer audit remains pending; the unused-token candidate file is retained until exact-branch consumers are verified. INF-09C.7 concurrent linked-wave acceptance remains pending. Independent managed sign-off is not granted.

`DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION` — STG-05 BLOCKED / PRODUCTION NO-GO.
