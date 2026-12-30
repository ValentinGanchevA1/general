# MANY WORLDS — MW-P0.3 exact-head evidence and Device Acceptance Gate

**2026-12-06 EET | Offline acceptance PASS for pinned candidates | Connected device acceptance BLOCKED | STG-05 NO-GO | Production NO-GO.**

This checkpoint supersedes older CI/Sonar counts, not source acceptance requirements. Keep Epic merge/device boxes unchecked. Preserve source/validation heads. #1199 is validation-only, **DO NOT MERGE**.

## Exact-head evidence

Master baseline: `866b15ea736e6472f620be82ec02c174ad745e8a`.

| PR | Head | Mobile suites/tests passed | GitHub check runs | Sonar new issues / hotspots |
| --- | --- | --- | --- | --- |
| [#1048 Portal](https://github.com/ValentinGanchevA1/general/pull/1048) | `67d7bf08caef767520e9b8e21d23ca9d37ac3cae` | 153 / 833 | 18 PASS, 2 SKIPPED | 0 / 0 |
| [#1198 Fusion](https://github.com/ValentinGanchevA1/general/pull/1198) | `306521968e5e153e64b22256313230c148f41cd8` | 155 / 838 | 16 PASS, 2 SKIPPED | 0 / 0 |
| [#1199 Combined](https://github.com/ValentinGanchevA1/general/pull/1199) | `4dbeb0017be6925349826dc0ff482c4f29befb79` | 159 / 884 | 20 PASS, 2 SKIPPED | 0 / 0 |

All remain draft, unmerged; Sonar gates PASS, 0.0% new-code coverage reported. Public-docs and Supabase Preview skipped, not passed. DeepScan separately passed. Mobile logs: [Portal](https://github.com/ValentinGanchevA1/general/actions/runs/47676635221/job/146167842167), [Fusion](https://github.com/ValentinGanchevA1/general/actions/runs/47676727451/job/146168131722), [Combined](https://github.com/ValentinGanchevA1/general/actions/runs/47676860926/job/146168559468). Credential-free APK jobs: [Portal](https://github.com/ValentinGanchevA1/general/actions/runs/47676635224/job/146167841691), [Fusion](https://github.com/ValentinGanchevA1/general/actions/runs/47676727443/job/146168130559). Combined workflow verified disposable bootstrap, lint/typecheck/Jest, isolated package/debug signer and QA feature-gate source checks. No connected or physical-device QA is implied.

All seven latest remediation paths (two Fusion screen/test paths, Portal banner, portal detail state and test, EventDetail screen and portal test) match corresponding source Git blob IDs in #1199. All 72 migration SQL paths and blob IDs match master across all three heads. This is Git source integrity, not a remote migration-ledger or runtime attestation.

## Independent LCOV inspection

[Artifact 15999475441](https://github.com/ValentinGanchevA1/general/actions/runs/47676860926/artifacts/15999475441) metadata identifies run 47676860926 and combined head above; expiry 2026-12-11 17:06:23 UTC. Downloaded ZIP: 7,609 bytes, SHA-256 `03d93af85bcdc154006ffa251a4802f50ec8765900c0ba8cf67510e1c0404b70`, matches GitHub digest. Single member `lcov.info`: 29,494 bytes, SHA-256 `2d37fe7ea2720e3492450fd09c987fb08a8e9ad304b4c15bdbb041e5980452fb`. Parsed 24 records, 24 unique SF paths. All 24 resolve as tracked blobs with the `apps/mobile/` prefix on combined head; none resolve directly from repository root.

| Metric | Covered / total | Coverage |
| --- | --- | --- |
| Lines | 480 / 630 | 76.19% |
| Branches | 526 / 742 | 70.89% rounded (Jest log 70.88%) |
| Functions | 137 / 206 | 66.50% |
| Statements | Jest text report only | 71.40% |

Scoped coverage across World Modes, Portal, filter intent and EventDetail files; not whole mobile/backend or changed-lines coverage. Original report untouched. Regenerate exact-revision evidence if needed after artifact expiry.

### Sonar reconciliation

Repository `.sonarcloud.properties` describes Automatic Analysis and retains only two existing Figma CPD-only exclusions; no LCOV report path there. Combined workflow generates/uploads scoped mobile LCOV but does not invoke SonarScanner or submit LCOV. SF paths are package-relative (`src/...`). Missing import and root-relative mismatch are concrete repository-side gaps; server-side settings/import logs not independently accessible. Sonar new-code and Jest scoped total coverage use different denominators. Do not claim definitive server-side root cause or fixed coverage.

Existing [#1260](https://github.com/ValentinGanchevA1/general/pull/1260), head `3d3e4dd61a59802939fa4ce67aadbf6a9fd1121a`: [run 47676261298](https://github.com/ValentinGanchevA1/general/actions/runs/47676261298) confirms exact checkout, TS config resolution, backend/mobile coverage, normalized LCOV, artifact round-trip PASS; OIDC scanner SKIPPED by literal false interlock. No scanner import evidence. Do not duplicate its pipeline or enable scanner, OIDC, credentials or exclusions. Separately authorized cutover must verify method, exact revision, changed-line scope, import of both reports with zero unresolved SF paths, warnings and unchanged Quality Gate. Coverage reconciliation OPEN.

## MW-P0.4 — proposed Device Acceptance Gate

### Entry gates — all required before connected QA

- [ ] STG-04J-C2 acceptance and STG-05 explicit approval: independently attested isolated API/DB/Redis identity, TLS, restricted runtime roles, worker grants, migration ledger and real-provider isolation. [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) remains draft; no remote SQL, deployment or provider operations authorized here.
- [ ] Re-attest staging from approved evidence; Dec 1 empty-schema/billing/Redis inventory is historical. Master [build runbook](NEXUS_WORLDS_QA_BUILD_RUNBOOK.md) dated Dec 4 cites #1224 reporting 71 staging ledger records and dedicated resources; live runtime identity/effective privileges remain unverified. Do not infer the remote ledger matches 72 tracked source files.
- [ ] Approve pinned combined device candidate and exact staging backend revision; recheck heads, base, migration blob identity and CI. Separately approve connected build/test dispatch. No production provider keys or users.
- [ ] Verify approved QA provider/target prerequisites and restricted host mapping without exposing secrets. Credential-free placeholder builds do not resolve historical missing QA provider prerequisite.
- [ ] Verify actual candidate package com.g88.qa, debug signer, APK file SHA-256, build version, QA gate, isolated target and deep-link scheme; fail closed if any unknown. Placeholder `worlds-qa-ci.invalid` artifacts are not usable connected QA builds. Do not distribute or use production APK.
- [ ] iOS current-revision build/launch and isolated configuration evidence; if unavailable, record BLOCKED rather than waiver.
- [ ] Synthetic A/B accounts and event fixtures prepared in authorized isolated QA only. No real identifiers, precise locations, tokens or secrets in evidence.

### Execution matrix (all NOT RUN)

| ID | Scenario | Acceptance evidence |
| --- | --- | --- |
| DA-01 | Install/launch on Huawei Nova 11 and supported second Android; iOS build/launch and device | Device/OS, SHA, build provenance, cold/warm launch, map loads; distinguish absent GMS/environment failure from app defect |
| DA-02 | World Selection first-run, 10 previews, Activate/Skip, relaunch | Correct marker/preference/portal; existing account bypass; explicit only |
| DA-03 | A/B accounts, logout, switch during hydration/write or failed retry | No cross-account preference, cache, intent or late completion leakage |
| DA-04 | Portal public event, open/back, legacy deep link | Same map/camera; no implicit RSVP/share; legacy behavior unchanged |
| DA-05 | Full/ended/malformed event, stale responses, offline and 401/403/404 | No stale private metadata or unauthorized mutation; safe retry/recovery; backend authoritative |
| DA-06 | Two-account block/revocation with pending requests and realtime delivery | No post-revocation private data, polls/questions, room delivery or Pulse share; explicit observed server-side evidence |
| DA-07 | Fusion preview/apply/remove, restart, account switch, storage failure | Preview read-only; explicit persistence; guarded retry and second lens tap |
| DA-08 | Manual filters, custom/unknown intent, map camera, navigation | Manual filter precedence, no silent overwrite, one map instance, five canonical tabs |
| DA-09 | Light/dark, trust semantics, TalkBack/VoiceOver, large fonts, Reduce Motion | Existing semantic colors/entitlement, accessible state, no clipped actions; motion fallback |
| DA-10 | QA flag OFF in separate non-production build and legacy route regression | No Worlds/Portal/Fusion exposure; normal app semantics; no production dispatch |

Use existing [World selection acceptance](NEXUS_WORLDS_2_MOBILE_ACCEPTANCE.md), [Portal matrix](https://github.com/ValentinGanchevA1/general/blob/67d7bf08caef767520e9b8e21d23ca9d37ac3cae/docs/qa/portal-entry-mvp-acceptance.md) and [Fusion matrix](https://github.com/ValentinGanchevA1/general/blob/306521968e5e153e64b22256313230c148f41cd8/docs/qa/world-fusion-master-acceptance.md); combined evidence history [here](https://github.com/ValentinGanchevA1/general/blob/4dbeb0017be6925349826dc0ff482c4f29befb79/docs/qa/many-worlds-integration-offline-20261201.md). This supplements rather than replaces those requirements.

### Evidence and exit

For each case: ID | PASS/FAIL/BLOCKED/NOT RUN | UTC timestamp | exact app/backend SHA | artifact ID/digest | device/OS | synthetic fixture label | expected/observed | redacted evidence link | tester | issue/retest SHA. Include negative evidence/provider failure classification. Privacy, authorization, isolation or production-targeting defect is a stop condition. Retest impacted cases on changed revisions; no evidence transfer without review.

Exit: all applicable rows and existing acceptance requirements PASS on approved candidate, independent staging/real-provider review, iOS evidence, coverage reconciliation disposition and explicit owner approval. Source PRs remain separate, draft and unmerged; #1199 never merges. Baseline release remains independent. No deploy, remote SQL, credentials, feature enablement or release permission granted by this document.
