# NEXUS Release First — Phase II.4: blocker resolution design

**2026-12-07 · REVIEW ONLY · STG-05 BLOCKED · PRODUCTION NO-GO**

Owner authorization covers source audit, offline analysis, proposal and documentation on #1263 only. No merge, close, deploy, remote SQL, credentials, migration edits/renames, rebase, runtime source changes or release-gate bypass. This is not provisioning or execution authority.

## 1. Exact-head and ref correction

Phase II.3 documentation head `1a738cbec80f77cfb8869af8fd50a2ca8da70c0f`: 15 successful, 2 skipped (public-docs, Supabase Preview), no failed/pending checks, Sonar 0 findings/hotspots. [Checks](https://github.com/ValentinGanchevA1/general/pull/1263/checks). C2 #1228 `6d0ac08a333c5794ccc251da12edec190a434cc9`, integration #1243 `4981fb18d435c7032d15e01efcfe0814ce5078f2`, master `866b15ea736e6472f620be82ec02c174ad745e8a` unchanged.

The raw PR #1228 API still reports base `d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b`, mergeable=false/dirty. However BOTH paginated branch inventory and direct Git ref endpoint resolve refs/heads/qa/stg-04j-c-integrated-candidate to `e8f9d62b6071492750bb133099382e231500c099`. Closed, unmerged historical #1225 also reports this head. Compare current target...C2 reports diverged, ahead 213, behind 45, merge base `d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b`. This reconciles the apparent ancestor/dirty discrepancy at the API-evidence level; prior ancestry traversal remains valid for the historical base only. It does not establish local mergeability or prove API cache behavior.

Three complete non-truncated Git trees at historical base, live target and C2: 219 changed paths; 115 C2-only, 42 target-only, 28 same-final, 34 both-differ. The target side changed 104 paths, with 62 overlapping C2. These are structural differences, not confirmed conflicts. Reconcile all 34 different paths and preserve 42 target-only paths, including Android release workflow, Terms client/bootstrap, Dating service, credential sweep/recipient privacy tests and legal release evidence; compare again against current master and #1243 to avoid double application. No retarget/rebase. Local independent Git access/simulation remains unverified. [Compare](https://github.com/ValentinGanchevA1/general/compare/e8f9d62b6071492750bb133099382e231500c099...6d0ac08a333c5794ccc251da12edec190a434cc9).

## 2. Migration execution provenance and source number check

| Evidence | Observation | Limit |
| --- | --- | --- |
| [#1261 production archive](https://github.com/ValentinGanchevA1/general/blob/efedbb227c8666f8f63c23661850b4aab4a89c69/docs/qa/NEXUS_G88_PRODUCTION_RECONCILIATION_EVIDENCE_2026-12-06.json) | 85 ledger names; 71 master matches, 14 ledger-only, 0079 missing; zero 0080/0081 names; historical 0077_adult_only_rc1_visibility.sql | 2026-12-06 reconstructed filename inventory, no executed SQL checksums, Render target binding false, backup/restore unverified |
| [#1224 bootstrap package](https://github.com/ValentinGanchevA1/general/blob/a8af100117cc4360ce46d6fcc3bab5fe95141c76/docs/qa/NEXUS_STG_04J_BOOTSTRAP_APPROVAL_PACKAGE.md) | Historical 71 tracked staging migrations; outbox 0077 absent at observation | Predates both 0080 candidates; no current managed ledger or DDL verification; archived ZIP not independently unpacked |
| [C2.5 read-only runbook](https://github.com/ValentinGanchevA1/general/blob/6d0ac08a333c5794ccc251da12edec190a434cc9/docs/ops/NEXUS_C2_5_READ_ONLY_ATTESTATION.md) | Historical staging/Redis operator declaration, worker configuration unknown, managed attestation not accepted | No runtime target or executed bytes proof |
| C2/INF-10 CI evidence | Each 0080 accepted in separate disposable rehearsal; see Phase II.2/II.3 | Not persistent-environment execution evidence |
| Git path history | 0080_function_search_path_hardening.sql introduced d934754f074db09a33fc037d9670b131391405fd (2026-12-05), blob 6178ccf19d13de02a550f73569f47afbd1b43115; 0080_account_deletion_capability.sql introduced 861a3b51fa46bb01acb23664c3c98fddadde2dfd (2026-12-06), blob 3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0 | Git provenance only |

Additional historical precursor: test/staging-provider-acl-hardening and test/staging-runtime-gap-audit contain 0078_pin_application_function_search_paths.sql (provider branch blob 137489e7b967605fc21269b53b1d35dae93da6cf). Its five ALTER FUNCTION statements set pg_catalog,public,pg_temp. INF-08E 0080 instead replaces function bodies with qualified dependencies and pg_catalog,pg_temp. Do not equate these source files, infer execution, add an alias or replay the old candidate. Historical 0077 production drift remains separate.

Branch-list enumeration returned 335 repository branches (100+100+100+35, next page empty). Scope selected by dependency/release relevance: every 25 open PR head including frozen/held branches, master, current target, prior reported base, and 37 additional staging/security/QA/recovery/release refs. All 65 selected immutable directory inventories succeeded; no filename begins 0081_, and no 0082–0089 filename was returned. Only C2 and #1243 contain 0080. This is a scoped source-number availability check, NOT a global reservation or exhaustive scan of all 335 branch trees, tags, unpushed work, or other persistent databases. Recheck all relevant refs and migrations immediately before a separately approved allocation.

**MIG-0080 remains BLOCKED.** The source namespace permits considering 0081, but managed execution provenance remains UNKNOWN. Require owner-provided sanitized existing evidence of all relevant persistent target identities, timestamped ledger names, DDL/function postconditions and recovery records; no credentials, raw connection strings or application rows. If insufficient, seek separate explicit read-only metadata approval; this phase forbids remote SQL. Do not conclude never applied from archival absence alone.

Decision table (proposal only):
- Neither 0080 applied to any relevant persistent environment, proven: retain earlier INF-08E 0080; consider unique 0081 for byte-identical C2 SQL, after recheck and separate approval.
- Only INF-08E applied: retain its exact filename/bytes; consider 0081 C2 with approved forward order.
- Only C2 applied: retain its exact filename/bytes; consider 0081 INF-08E with approved forward order.
- Both applied to different environments or provenance uncertain: STOP; environment-specific reconciliation design, no blind rename, tracker alias, stamping or replay.
- No migration name, manifest digest, role activation or remote execution approved here.

## 3. SEC-ACL-01: exact relation contract comparison

Sources: [C2 disposable gate 2.3D](https://github.com/ValentinGanchevA1/general/blob/6d0ac08a333c5794ccc251da12edec190a434cc9/apps/backend/scripts/qa-gate-2-3d-http.cjs#L15-L36), [INF-09C](https://github.com/ValentinGanchevA1/general/blob/4981fb18d435c7032d15e01efcfe0814ce5078f2/apps/backend/scripts/qa-inf-09c-privileged.cjs#L7-L15), [C2 worker metadata SQL](https://github.com/ValentinGanchevA1/general/blob/6d0ac08a333c5794ccc251da12edec190a434cc9/apps/backend/src/config/staging-runtime-attestation-workers.ts#L64-L106), [atomic function](https://github.com/ValentinGanchevA1/general/blob/6d0ac08a333c5794ccc251da12edec190a434cc9/apps/backend/migrations/0080_account_deletion_capability.sql).

The seven explicit relation contracts match by table, operation and column list. Counts: 14 SELECT columns, 5 UPDATE columns, 4 INSERT columns, 2 table-level DELETE grants = 25 positive grant entries. These are explicit reviewed source grants, not an effective-privilege inventory or proof of minimality in all deployed schemas.

| Relation | SELECT columns | UPDATE columns | INSERT columns | Table DELETE |
| --- | --- | --- | --- | --- |
| users | id, password_hash, auth_version, deleted_at | updated_at | none | yes |
| conversations | id, participant_ids, kind | last_message_at | none | yes |
| waves | conversation_id | conversation_id | none | no |
| user_id_verifications | reviewed_by | reviewed_by | none | no |
| analytics_external_deletion_requests | none | none | provider, kind, subject_hash | no |
| conversation_members | conversation_id, user_id, role, joined_at, left_at | role | none | no |
| account_cleanup_outbox | none | none | user_id | no |

INF-09C assigns these to nexus_staging_deletion_worker LOGIN. C2 assigns the same set to nexus_account_deletion_owner NOLOGIN; deletion login has no direct relation/column/sequence grants. Do not union them. Preserve C2 owner boundary and INF-09C separate moderation/analytics contracts. UPDATE columns on users/conversations are needed by row-locking operations in reviewed rehearsal; revalidate actual dependency/trigger/cascade contract on unified schema, not infer unnecessary rights.

### Target policy (proposal, not deployed ACL)

| Principal | Allowed | Denied / invariant |
| --- | --- | --- |
| nexus_staging_deletion_worker | LOGIN; CONNECT approved DB; schema USAGE as required (C2 fixture public/extensions); EXECUTE only public.delete_account_atomic(uuid,text,integer) among public application routines | All direct relation/column/sequence privileges, unrelated routine EXECUTE, role membership in either direction, ownership/escalation, schema CREATE, grant options |
| nexus_account_deletion_owner | NOLOGIN; owns atomic function; seven relation contracts above, public/extensions USAGE | No LOGIN, admin flags, memberships either direction, public/extensions CREATE after transient disposable ownership setup, unrelated privileges or grant options |
| nexus_staging_cleanup_worker | LOGIN; CONNECT approved DB; public USAGE; EXECUTE only claim_account_cleanup(), finish_account_cleanup(uuid,uuid,boolean), reap_account_cleanup() | No direct queue/user access, atomic deletion, role escalation or unrelated routine access |
| API runtime/login | Independently reviewed normal application ACL including INF final overlay | Atomic deletion and cleanup execution, direct destructive deletion, schema/tracker ownership, escalation; do not broaden runtime |
| PUBLIC/anon/authenticated/service_role | Existing separately reviewed non-deletion policies only | No atomic or cleanup capability EXECUTE through direct/inherited/default grants |
| Moderation and analytics QA logins | Preserve distinct INF-09C contracts | No cross-role access, deletion capability or unrelated grants |
| Migrator | Migration ownership and separate reviewed maintenance duties | No app runtime identity; no automatic deletion capability activation; unactivated atomic function must fail |

Cleanup source [recovery rehearsal](https://github.com/ValentinGanchevA1/general/blob/6d0ac08a333c5794ccc251da12edec190a434cc9/apps/backend/scripts/qa-account-cleanup-recovery.cjs) grants exactly three cleanup routines; dedicated cleanup routine ownership is not established (historical migrator ownership). Do not silently change it. C2 strict worker SQL checks public schema relation/routine privileges, role attributes, TLS session and search_path; it is not a full owner ACL, extension schema, default ACL or deployed API exposure attestation.

### Required additional acceptance

- Full effective ACL matrix: expand table/column/sequence/routine privilege combinations across approved schemas, ownership, incoming/outgoing memberships, PUBLIC and inherited/default privileges, grant options and schema CREATE. In particular evaluate PUBLIC EXECUTE on INF-10 functions and other public/extension routines; do not blanket revoke legitimate runtime or extension rights. Assert actual worker TLS and role on each pool checkout, reconnect and drift. Test exact routine signatures/search_path and dependencies, reject untrusted CREATE in trusted schemas.
- Preserve INF runtime overlay 371→342/29 revocations on historical contract with normalized before/after/rollback/reapply evidence and separate moderation/analytics controls. Recompute new contract explicitly if schema changes; do not hardcode old counts as new acceptance.
- C2 function checks locked password_hash/auth_version snapshot and owner identity. It does NOT itself consume independent user deletion-consent proof. Application challenge validation is outside the SQL function. A compromised worker with allowed EXECUTE remains a separate threat-model issue; null password hashes for passwordless accounts and authorization/credential replay require negative tests and explicit trust-boundary sign-off. Do not claim least privilege proves user intent. Any forward capability redesign requires separate approval; do not edit the existing SQL bytes.
- Maintain direct denial tests, wrong identity/credentials/epoch and unavailable storage, atomic rollback after cascades, live-account cleanup denial, linked waves, both lock orders, independent sessions, durable recovery and no partial user deletion. Do not perform destructive tests on managed systems.

## 4. Integration implementation specification (not approved to execute)

| Stage | Files / work package | Required acceptance / stop condition |
| --- | --- | --- |
| BR-01 evidence | Pin C2, current target, master, #1243 and actual Git objects; independently run local read-only ancestry and merge-tree comparison when access available | Explain refs; review 34 target both-differ, 42 target-only and Phase II.3 files; no remote refs changed |
| BR-02 provenance | Verify archival/persistent-target evidence, recheck source prefixes, owner decision on naming | Unknown provenance => STOP. Preserve all common and original historical migration bytes and names where applied |
| BR-03 candidate | New isolated master-based validation-only candidate, separately authorized; preserve C2 and INF source/test semantics and live target release guards | No blanket ours/theirs; hunk disposition incl six previous API gaps; no merge/rebase of original branches |
| BR-04 migrations | After explicit numbering approval only: review exact 75-file manifest and forward order, qa-gate-2-3c-manifest.json/runtime, qa-staging-outbox-upgrade.cjs, staging-role-rehearsal.yml, archive tests | Common historical 71/72/73/74 evidence immutable, no production history repair, prefix guard intact, fresh/upgrade/rollback/replay and INF-10 identity/trigger invariants |
| BR-05 ACL | Disposable-only gate 2.3D, qa-inf-09c-privileged.cjs, qa-c2-final-acl-overlay.cjs, worker/cleanup tests and attestation matrix | Replace old direct worker expectation with function-only denial/allow contract; retain NOLOGIN owner and exact separate roles; no role provisioning remotely |
| BR-06 runtime | Reconcile canonical generation/epoch, Auth/Terms/Age/Dating, Redis/Discovery/location and mobile/session handling according to II.3 | All P0 privacy and authorization regressions pass; no nonessential expansion |
| BR-07 offline tests | Execute OFF-01..17 from II.3 on exact isolated candidate, additionally BR-04/05 negative cases above | Full evidence, no skipped required acceptance, Sonar findings individually dispositioned and LCOV import verified |
| BR-08 managed gate | Separate authorization and recovery plan, identity/ACL/TLS/Redis read-only attestation, real provider and physical-device acceptance | STG-05 remains NO-GO until approved; no deployment or release inferred from disposable tests |

[Phase II.3](./NEXUS_RELEASE_FIRST_PHASE_II_3_SEMANTIC_PREFLIGHT_2026-12-07.md) remains the file-level plan and offline test matrix. No tests were run on a unified candidate during II.4.

## 5. Updated dispositions

INT-02: API ref discrepancy identified/corroborated; current target diverged; local merge simulation OPEN. INT-03: add live-target structural matrix; full hunk sign-off OPEN. MIG-01: existing source integrity remains pinned. MIG-02: 0081 source candidate available within inspected scope, persistent execution provenance UNKNOWN, BLOCKED. SEC-ACL-01: design prepared, exact seven relation contracts match, combined privilege tests NOT RUN, BLOCKED. SEC-CAP-01: compromised-worker/user-intent threat model OPEN. SEC-SESSION-01 / SEC-PRIVACY-01: OPEN. SEC-02 individual Sonar / SEC-03 LCOV import: OPEN. Managed identity, worker TLS/ACL, Redis, backup/restore, real-provider and physical device evidence: UNVERIFIED/OPEN. STG-05 BLOCKED; production NO-GO; MANY WORLDS FROZEN.

Next decision is evidence/provenance, not another feature or blind integration. An offline-only local Git review can proceed independently if available and separately approved; persistent target proof must precede any migration renumbering. No runtime source, branch, migration or provider changes in II.4; only this documentation commit in #1263. New exact-head CI required.

## Appendix — inspected migration source refs (65)

Every row records a successful immutable Contents API listing of apps/backend/migrations, SQL filename count, and any 0080–0089 names. No 0081 in the inspected set.

| Ref | SHA | SQL count | 008x filenames |
| --- | --- | ---: | --- |
| #1263 | `1a738cbec80f77cfb8869af8fd50a2ca8da70c0f` | 72 | none |
| #1262 | `09e93388e03eb8a2b938682951e6256ac87aefa3` | 72 | none |
| #1261 | `efedbb227c8666f8f63c23661850b4aab4a89c69` | 72 | none |
| #1260 | `fb150a438ae1918950e3c5bd16dee2621c754883` | 72 | none |
| #1259 | `0ae1ef3ba3fbdc863a71e978a6744fe1761b795e` | 72 | none |
| #1258 | `2e77cc27b53fd261030043e0fd8695701101cc72` | 72 | none |
| #1243 | `4981fb18d435c7032d15e01efcfe0814ce5078f2` | 74 | 0080_function_search_path_hardening.sql |
| #1228 | `6d0ac08a333c5794ccc251da12edec190a434cc9` | 74 | 0080_account_deletion_capability.sql |
| #1224 | `a8af100117cc4360ce46d6fcc3bab5fe95141c76` | 71 | none |
| #1199 | `4dbeb0017be6925349826dc0ff482c4f29befb79` | 72 | none |
| #1198 | `306521968e5e153e64b22256313230c148f41cd8` | 72 | none |
| #1136 | `b40492cd7dd74fbc1bf4ef0bcbae0824412c9bff` | 72 | none |
| #1124 | `9a248118bdf6dbfa7592bc53e44d799b5ccfcf04` | 49 | none |
| #1116 | `0a6d2785e2312d2757bcd3e59c98e0e7261ef156` | 72 | none |
| #1110 | `d3f5496013f442cb6f1096ac2dbf7323ed9fa7a8` | 71 | none |
| #1109 | `350b0e88ef41782c589bb270b78d04f78c8ec03e` | 71 | none |
| #1093 | `13ed215f44eb1208714ed7e58e15cf7abb12beb8` | 73 | none |
| #1074 | `b15a49ab938a42c4b35961007deb53d459c1407a` | 71 | none |
| #1073 | `e9fc46a1e6a182d52f6f56974a6ff06c02df907f` | 71 | none |
| #1060 | `bd61c685264266057d5d8f6034a2dedf0afdcd9b` | 69 | none |
| #1059 | `e8edc9361726135d7b823032be5d26b58253edcf` | 68 | none |
| #1058 | `36497bd1463036d50c1ff84fb1f3e6f867983045` | 68 | none |
| #1057 | `50448494d14c52c1c2cf2510ed1ea8077d8eaed4` | 68 | none |
| #1055 | `1e503f929b7d5f5268b505546bad7f8939c7f215` | 72 | none |
| #1048 | `67d7bf08caef767520e9b8e21d23ca9d37ac3cae` | 72 | none |
| master | `866b15ea736e6472f620be82ec02c174ad745e8a` | 72 | none |
| PR-reported historical target | `d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b` | 71 | none |
| qa/stg-04j-c-integrated-candidate | `e8f9d62b6071492750bb133099382e231500c099` | 72 | none |
| qa/gate-2-3c-disposable-runtime-acl | `090cc988bd15518335edd2f21d0e1e9266768e09` | 71 | none |
| qa/gate-2-4-consolidated-staging | `977da3a10b4ab2170254bb786b7b3e0de761f862` | 71 | none |
| qa/gate-2-4a1-security-hardening | `d0265f32d5ba73786a4003dbb09c6f6b9ae9be82` | 71 | none |
| qa/gate-2-4a2-final-authorization | `64135e777929a55e9ebf65d2772560ff1a93f17c` | 71 | none |
| qa/gate-2-4a4-provider-parity | `350c9cc247baa8eb7034c5da56bd0640d6cf230b` | 71 | none |
| qa/nexus-final-security-consolidation | `91abbe6bb0744b9d23b4ddabc4621bc9d55ab319` | 71 | none |
| qa/staging-deletion-outbox-rehearsal-20261202 | `25bb77733182a5209a7bbd609c1abe8a7f831ea7` | 71 | none |
| qa/staging-deletion-worker-capabilities-20261202 | `8fab8b9166a85ef0a8a7989361d941bf5c6d3d3a` | 71 | none |
| qa/staging-independent-logins-20261202 | `35719cc5dccebad787745765555b4bb65471c720` | 71 | none |
| qa/staging-role-rehearsal-20261202 | `3028653b90381a72319f3cfbf640849c7c7a93dd` | 71 | none |
| qa/staging-runtime-privilege-extension-20261202 | `5117ad9a8e9e14df7ba9512be92d0d250068f025` | 71 | none |
| qa/staging-runtime-privilege-matrix-20261202 | `dd505e1633c3ded91ccdcac498aedf8aca544684` | 71 | none |
| qa/stg-04j-c2-location-ci-42fe6b50 | `20137889febbd72b00d0e356782765dd1336fa6b` | 72 | none |
| feat/staging-fresh-bootstrap-readonly-20261202 | `0d2064c71005a089c5d8afd4272fde6ef08c0b36` | 71 | none |
| feat/staging-security-phase-ii-20261202 | `7745a5eb3b7e103a444801f55bcd572c4d15f4cc` | 71 | none |
| chore/staging-v8-readonly-preflight | `c7c2a3f834a88c0ada8ef50aaa3c325b73214245` | 70 | none |
| ops/g88-private-backup-staging-gate-20261111 | `d02d2f019dff8a9c12c1ef5cfd494c2c24d70779` | 70 | none |
| ops/staging-upstash-redis-setup | `c5287403c7f9cd739d910ebc98352464ff030564` | 70 | none |
| test/staging-provider-acl-hardening | `5fe2006f29481556f07ff05221f5a913b49de4ef` | 72 | none |
| test/staging-runtime-acl-expansion | `53467398f08d62c06a201c3850fa93111549403d` | 71 | none |
| test/staging-runtime-gap-audit | `9747242bd38e04134c0595d1d827ad9b4f42a726` | 72 | none |
| fix/p0-fail-closed-migration-history-20261110 | `08f9bc8ee6d6b1504fbc3147b31563c312bbe594` | 70 | none |
| fix/p0-migration-history-master-reconciled-20261110 | `968928cce3b5b4636b9c29d274cdc52030146427` | 70 | none |
| security/nexus-v16-preview-isolation | `3f048f2450e3679667d4a321d43bae805fa6bd2c` | 71 | none |
| fix/master-quality-gate-recovery-20261205 | `b071414dfc34dd3fd1f6a69cee885af17754c28f` | 72 | none |
| fix/master-quality-gate-recovery-phase-vi-20261205 | `2404c85e79bedefac1967cdeb1ff1001f93c733a` | 72 | none |
| fix/phase-vii-master-reliability-2026-12-05 | `9cb33e401b518c613e80f8ff78ac737af2d4230f` | 72 | none |
| release/nexus-1.0.1-internal-rc2-refresh | `89aae58a3dad7ac32df41e2c42177c4239a6f009` | 70 | none |
| release/nexus-1.0.1-internal-rc2 | `9073fb951a92869415b7c05b3e98533d0a924118` | 70 | none |
| release/nexus-1.0.1-rc2-current-master-20261126 | `8f082c618fe49ee956fd63c52f133a0ae7295281` | 71 | none |
| release/nexus-1.0.1-rc2-v13-prep | `7b971c9d32d8d10a6895da8202540e68885367dc` | 70 | none |
| release/nexus-age-bootstrap-rebased-20261125 | `36172f3ad3b6375831eed2350dba5122a49faa67` | 70 | none |
| release/nexus-dating-off-rc1-20261125 | `a93023348a9cf4da7e748b307b9220a84a048d58` | 72 | none |
| chore/nexus-staging-apk-safety-20261110 | `faa4f31d9d8e7d8259cca1e5da957753ac14fba2` | 70 | none |
| docs/nexus-play-release-gate-20261203 | `2b2ac0c3f03d1b065f19cbdd20700d6b018fc712` | 72 | none |
| fix/phase-vi-doc-audit-security-2026-12-05 | `5e0e7346e3a093b6395ebc230b1a8088de3343d8` | 72 | none |
| qa/sonar-master-new-code-audit-20261203 | `acbd6515f9dd5f3442f16ff2b25b51b0513301db` | 72 | none |
