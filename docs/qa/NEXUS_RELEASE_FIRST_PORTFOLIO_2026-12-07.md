# NEXUS — Release First: PR portfolio consolidation, Phase I

**Decision date:** 2026-12-07 (Europe/Sofia)  
**Status:** owner-approved portfolio organization; documentation draft pending review.  
**Release status:** STG-05 BLOCKED; production NO-GO; MANY WORLDS expansion DEFERRED.

## 1. Release First directive

The objective is the first stable, secure, reliable and publicly available NEXUS product. Security, privacy, reliability, data integrity, core user experience and Google Play release readiness take precedence over feature expansion. No release gate may be bypassed to accelerate publication.

Limit ongoing implementation work to three primary PRs. Finish or explicitly pause one before promoting another. Evidence review and documentation do not consume an implementation slot; dependencies may be promoted only by an explicit reprioritization. A label records work priority, not technical acceptance, merge permission, or deployment authorization.

## 2. Phase I inventory and applied labels

The GitHub open-PR inventory was checked before changes and queried again after labeling. All 24 original PRs remained open; 23 remained Draft, and #1259 remained non-Draft. No existing labels were removed. The following classification was approved by the owner.

| Portfolio status | Count | PRs | Required action |
| --- | ---: | --- | --- |
| ACTIVE | 3 | #1228, #1261, #1258 | Work on release blockers only |
| HOLD | 8 | #1243, #1224, #1260, #1116, #1093, #1060, #1055, #1136 | Preserve; activate only when a specific dependency requires it |
| FROZEN | 9 | #1048, #1198, #1199, #1262, #1124, #1074, #1073, #1110, #1109 | Preserve; no expansion |
| CLOSE CANDIDATE | 3 | #1057, #1058, #1059 | Keep open; validate replacement and seek separate close approval |
| MERGE CANDIDATE | 1 | #1259 | Documentation review only; separate merge approval required |

The initial inventory does not include this new documentation PR.

### Active queue and next acceptance steps

1. [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) — STG-04J-C2 Security Hardening. Prior review observed head `6d0ac08a333c5794ccc251da12edec190a434cc9`; earlier evidence was attached to `f1b0329f`. Refresh head and exact-head checks, reconcile against the actual target and master, preserve migration bytes, and prepare managed runtime attestation for separate authorization. A green prior head is not acceptance of a later head.
2. [#1261](https://github.com/ValentinGanchevA1/general/pull/1261) — production database reconciliation. Review current evidence and prepare PROD-R02/R03 identity, backup and isolated restore plan. The recorded 85 ledger entries / 72 master migrations / 71 matching names / 14 ledger-only names do not prove execution provenance. No remote SQL, ledger edits or backup execution are authorized.
3. [#1258](https://github.com/ValentinGanchevA1/general/pull/1258) — Android signing security. Reconcile current base, confirm exact-head credential-free signing verification and artifact handoff, and document separately authorized production signing and protected-environment prerequisites.

[#1259](https://github.com/ValentinGanchevA1/general/pull/1259) is a documentation merge candidate only. Photo StoryViewer evidence does not establish video playback or Play Store delivery. Keep physical Android QA and Play declarations / closed testing evidence outstanding until independently verified.

### Held dependencies

| PR | Re-entry condition |
| --- | --- |
| #1243 | Updated integration plan following #1228; validation-only until reviewed |
| #1224 | Synchronize current bootstrap and security evidence |
| #1260 | Scanner import acceptance where required; preserve existing CI monitoring |
| #1116 | Resolve overlap with C2 privilege attestation |
| #1093 | Reviewed visibility-default migration reconciliation |
| #1060 | Establish migration 0069 provenance and separately authorized repair |
| #1055 | Resolve #1060 and durable revocation acceptance |
| #1136 | Activate only if isolated Windows staging is needed for STG-05 |

### Frozen work and close candidates

- #1048 (Portal Entry), #1198 (World Fusion), #1124 (web preview): preserve existing implementation and evidence; no new feature expansion.
- #1199: combined Worlds validation-only PR; **DO NOT MERGE**.
- #1262: preserve Worlds acceptance evidence; offline results are not connected-device acceptance.
- #1074 (Personal Labels) and #1073 (iOS launch investigation): deferred unless necessary for a verified current release gate.
- #1110 and #1109: defer major dependency upgrades; reopen prioritization if an applicable vulnerability, mandatory compatibility change or verified release blocker requires action.
- #1057, #1058, #1059: historical stacked Fusion chain, replaced by #1198 as the intended successor. **Do not merge or close in Phase I.** Before requesting closure, compare the replacement against the original acceptance criteria, preserve useful changes and obtain explicit owner sign-off. Do not delete branches.

## 3. Label contract

Use one primary `portfolio:*` label per classified PR. Supporting labels can coexist.

| Label | Meaning |
| --- | --- |
| `portfolio:active` | One of the three active implementation priorities |
| `portfolio:hold` | Release-related dependency awaiting activation |
| `portfolio:frozen` | Work intentionally paused |
| `portfolio:close-candidate` | Candidate for later closure; not approval to close |
| `portfolio:merge-candidate` | Candidate for review; not approval to merge |
| `release:blocker` | Active release-blocking work |
| `focus:stg-05` | Staging readiness |
| `focus:security` | Security / privacy hardening |
| `focus:google-play` | Google Play release readiness |
| `status:frozen` | Explicit frozen state |
| `many-worlds:deferred` | Worlds work deferred |
| `post-release` | Planned after first stable release |
| `do-not-merge` | Explicit workflow prohibition; label alone is not branch protection |

Existing Draft state, branch protections, CI requirements, and more restrictive PR-specific instructions remain in force. Do not treat absence of a blocker label as release acceptance. Do not use labels to bypass existing gates.

## 4. Release acceptance and change control

- Security acceptance: exact-head regression evidence, unresolved critical risks addressed, migration integrity and independently reviewed runtime isolation.
- STG-05: explicit staging sign-off with target identity, effective permissions, runtime/provider evidence, recovery and rollback checks.
- Google Play: verified release artifact and signing chain, backend connectivity, physical-device QA, policy declarations and applicable testing / production-access requirements.
- Production: explicit owner sign-off on all applicable gates; no publication on the basis of CI alone.
- MANY WORLDS: expansion remains deferred until the first stable public release and owner review of stability, safety and real user feedback. No calendar deadline alone authorizes resumption.

## 5. Phase I audit record

Repository: [ValentinGanchevA1/general](https://github.com/ValentinGanchevA1/general).  
Master observed before documentation branch creation: `866b15ea736e6472f620be82ec02c174ad745e8a`.  
Verified counts after metadata writes: 3 ACTIVE, 8 HOLD, 9 FROZEN, 3 CLOSE CANDIDATE, 1 MERGE CANDIDATE; 24/24 classified, all open. Thirteen new label names were verified in the repository label list. Existing dependency labels were preserved.

Phase I authorizes labels and this isolated documentation draft only. No merge, close, deploy, remote SQL, credential access, migration edits, or release-gate bypass. This record is a portfolio snapshot, not an independent security audit or production acceptance. Refresh PR heads and check results before any future technical sign-off.


---

## 6. 2026-12-10 — Merge Batch A execution checkpoint

This additive record preserves the historical Phase I inventory above. Owner authorized sequential documentation-only synchronization and merge acceptance for #1259 and #1265, followed by synchronization and update of #1263. This does not authorize implementation, feature promotion, managed changes or release-gate closure.

- [#1259](https://github.com/ValentinGanchevA1/general/pull/1259) merged as `daac7d47430c87e3db584b68878a7744cae90f89` after exact-head `1c86817dc267de88cccbaac90d942cb4e58ef243` passed 15/17 checks (2 skipped), SonarCloud, CodeQL and DeepScan. Master push workflows subsequently passed 6/6.
- [#1265](https://github.com/ValentinGanchevA1/general/pull/1265) merged as `614406f34a48fd1720a98eae8d60e6cf2d39f725` after exact-head `3e46d57b64b9fa429ddd4bdd6ee113e6baddd051` passed 15/17 checks (2 skipped), SonarCloud, CodeQL and DeepScan. Draft was removed after acceptance. Post-merge master CI is not yet complete at this checkpoint.
- Direct open-PR inventory after #1265: 27 open, 26 drafts, one non-draft. Active implementation WIP remains #1228/#1261/#1258. #1267 (registration/onboarding) and #1268 (Android launcher icon) remain HOLD for device/runtime acceptance; #1264 remains HOLD for supply-chain review. #1263 is administrative documentation, outside implementation WIP.
- Both merged QA records are observational evidence only. See [release gate](NEXUS_PLAY_RELEASE_GATE_2026-12-03.md), [physical Android QA](NEXUS-ALPHA-PHYSICAL-ANDROID-QA-2026-12-08.md) and [current critical path](NEXUS_STABLE_GOOGLE_PLAY_RELEASE_PLAN_2026-12-09.md). The December 10 owner screenshot reports two of three closed-testing prerequisites complete; the 14-day continuous opt-in prerequisite remains incomplete, with start date and exact tester count unknown. Production access is not granted.

No other PR status changes, deployment, remote SQL, migration changes, branch deletion or gate bypass. STG-05 BLOCKED; production NO-GO; MANY WORLDS deferred. #1263 remains draft pending fresh exact-head CI and review.

## 7. 2026-12-18 — portfolio status delta

Phase I documentation [#1263](https://github.com/ValentinGanchevA1/general/pull/1263) merged into master as [`fb8bb2ad65154ad7e159ebc602f503c709138c34`](https://github.com/ValentinGanchevA1/general/commit/fb8bb2ad65154ad7e159ebc602f503c709138c34) on December 10. #1259 and #1265 are also merged documentation. [#1270](https://github.com/ValentinGanchevA1/general/pull/1270) now provides an isolated unified security candidate (draft/HOLD); [#1272](https://github.com/ValentinGanchevA1/general/pull/1272) is a supporting mobile correction (draft/HOLD), [#1271](https://github.com/ValentinGanchevA1/general/pull/1271) is a held dependency update with a failed Android QA build, and [#1273](https://github.com/ValentinGanchevA1/general/pull/1273) is a separate open distribution-documentation PR. See the [December 18 evidence reconciliation](NEXUS_STABLE_GOOGLE_PLAY_RELEASE_PLAN_2026-12-09.md#2026-12-18--github-release-evidence-reconciliation). The historical inventory and WIP decisions above are not silently reallocated; no new WIP promotion or release gate closure. STG-05 BLOCKED; production NO-GO; MANY WORLDS deferred; #1199 DO NOT MERGE.
