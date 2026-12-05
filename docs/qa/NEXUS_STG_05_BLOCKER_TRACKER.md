# STG-05 blocker tracker — 2026-12-06

Disposition: DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION. STG-05 BLOCKED / production NO-GO.

Source head: `ac4d775eaea7d20954074dd5489c49fc3ce43d5d`. [Disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47584066346) 3/3 jobs passed; [Marketplace D5](https://github.com/ValentinGanchevA1/general/actions/runs/47584066371) passed. At observation 19/21 workflows passed; Android build and dependency provenance pending. Historical detailed evidence: [INF-09C.6](NEXUS_INF_09C6_MODERATION_FALLBACK_REMOVAL.md), [INF-09C.7](NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md).

| Blocker | Status | Required evidence |
| --- | --- | --- |
| B01 Disposable security | PASS at source head | Latest full CI separately |
| B02 Managed catalog | Pending | Exact staging target, verified TLS, read-only ledger and ACL snapshot |
| B03 Recovery | Pending | Backup and isolated restore proof |
| B04 Migration reconciliation | Held | Exact missing filenames and reviewed manifest, separate approval |
| B05 ACL reconciliation | Held | Fresh drift, scoped forward/rollback plan, separate approval |
| B06 Privileged identities | Pending | Actual independent roles, credentials and negative checks |
| B07 Data API | Operator attestation only | Independent staging setting and exposure evidence |
| B08 Render staging | Unknown current state | Service availability, target and auto-deploy attestation |
| B09 Redis | Unknown current state | Dedicated endpoint, TLS and isolation evidence |
| B10 Connected QA | Held | Synthetic login, discovery, realtime and Android acceptance |

Historical managed snapshot: 71/74 migration filenames, 26 matching / 35 drift / 2 absent relations, 62 missing and 9 excess table privileges, 470 missing and 80 excess effective column privileges. These are not fresh observations. See [ACL reconciliation](NEXUS_INF_09B_ACL_RECONCILIATION.md).

Proposed sequencing (local planning labels, not existing official gates): A documentation; B read-only attestation; C recovery; D separately approved managed execution; E runtime acceptance. No remote grants/revokes, migrations, deployment, merge or production changes authorized. Never expose credentials in evidence. Stop on target mismatch or TLS failure.
