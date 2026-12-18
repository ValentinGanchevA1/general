# INF-09C.6 — Legacy moderation fallback removal

Implemented at parent 181d3ba3d816aa5fcd6079ce8846a1c016569a47. No managed authorization.

ID verification admin decision transaction, idempotent retry read, pending list/count and detail now require PrivilegedDbConnections.moderation(). Content report admin list and decision transaction use the same validated pool. No optional DI token or runtime default remains in either service. Public verification start/submit/status and report submission continue using the default DataSource. All admin guards and SQL logic are preserved.

Gate 2.3D no longer injects the legacy moderation token or opens an independent observer pool for these operations; its assertions observe the actual application-owned pool. Missing, runtime-substituted and analytics-substituted moderation credentials must return 503 even with a cached pool. Tests assert no ID decision or report state change on failure, public status/report submission remains available, and ID idempotent retry cannot bypass credential validation. Existing negative SQL, admin guard, linked-wave and cleanup assertions remain. Unit fixtures explicitly supply the required provider; the schema-local content integration fixture is not role isolation evidence.

Scope: application routing and the existing disposable moderation role contract, not managed role provisioning, provider acceptance, process separation or row-level authorization. getOperationalReadiness remains an existing configuration summary, not a live moderation database probe. The previous INF-09C role ACL revocations are disposable only; managed ACL reconciliation and sign-off remain required. STG-05 BLOCKED / production NO-GO.

## Disposable acceptance evidence

Validated source commit: `1e0a6e619c07e7147b9dd945acc12922283819aa`. [Staging Role Disposable Rehearsal run 47580296092](https://github.com/ValentinGanchevA1/general/actions/runs/47580296092): 3/3 jobs passed; Gate 2.3D 95/95 tests passed. The INF-09C.6 evidence reports all seven routing, override, credential rejection, public availability, state preservation and retry assertions true. Migration manifest remains 74 files. This is historical evidence for the validated commit, not a claim about subsequent commits.

[Run 47583110679](https://github.com/ValentinGanchevA1/general/actions/runs/47583110679) validated source head `42b2dbe2092bed2a98a15e95392f965052af878f`, PR test-merge checkout `6ed676d177fb31c57d02b90c138af5826d0223b0`: 3/3 jobs passed, Gate 2.3D 97/97. The checked-out legacy consumer audit reported `legacyConsumers: 0` within apps and packages, excluding the retained token declaration. This is not a repository-wide audit outside those paths. INF-09C.7 concurrent linked-wave disposable acceptance passed in the same run; see [acceptance evidence](NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md). Independent managed sign-off is not granted.

`DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION` — STG-05 BLOCKED / PRODUCTION NO-GO.

## Final ACL synchronization (candidate, 2026-12-06)

The existing moderation-specific runtime revocations are now declared by `apps/backend/scripts/qa-c2-final-acl-overlay.json` and consumed by the guarded Gate 2.3D rehearsal. Runtime ID verification retains SELECT(id) and 13 submission INSERT columns, no UPDATE; content reports retain five conflict/upsert SELECT columns, four INSERT columns and UPDATE(reason). The overlay also removes UPDATE(users.id_verified_at). The deletion worker retains its independently tested reviewer-reference cleanup. The disposable round trip asserts the full INF-09B scope, exact inverse rollback and other-grant preservation. Additional restricted-login tests cover every removed and retained scoped privilege and completed report escalation must preserve its reviewed state. Fresh CI is required; the earlier 97/97 result is evidence for the preceding head only.

This is column-level isolation, not row/state enforcement: runtime can still insert verification status and update users.id_verification_status / verification_level, and direct UPDATE(reason) is not constrained by report state. Those are separate architecture risks, not silently solved by this overlay. No managed SQL, migrations, deployment or merge authorized.
