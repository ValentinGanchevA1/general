# NEXUS STG-04J — Bootstrap Approval Package

**2026-12-03 EET | Review only | Remote bootstrap NO-GO.** This package is evidence and proposed acceptance criteria, not permission to execute SQL, activate logins, merge, or deploy. It supplements the existing fresh bootstrap gate.

**Current C3 hold.** NEXUS-STAGING has 71 tracked migrations in the candidate order. Only `0077_account_cleanup_outbox.sql` is absent from the tracker. See the existing-staging reconciliation below. STG-05 remains blocked.

## 1. Pinned evidence snapshot

- master: `c7e0d161f83b931ab573d4eb9832081cc180f447`.
- #1214: `5c238c2c20a62457ab8e3f4812838b8bbf168376`, draft, unmerged, mergeable at this observation; 4 ahead / 1 behind master. Six workflows passed, Sonar Quality Gate passed (one new issue, zero measured new-code coverage). Disposable run [46964408188](https://github.com/ValentinGanchevA1/general/actions/runs/46964408188), job 143761149846: 71 migrations, location lifecycle, DM insert trigger, analytics trigger rollback, discovery routine, eight denied operations and API role grant denial. Scoped STG-04I accepted; not complete runtime privilege approval.
- #1217: `cbb683d64a9f5bd13f2dd116febb187d9733fa77`, draft, unmerged, mergeable at observation, 9 ahead / 1 behind master; stacked on draft #1215 (`090cc988bd15518335edd2f21d0e1e9266768e09`). [Run 46982298811](https://github.com/ValentinGanchevA1/general/actions/runs/46982298811), job 143826437139: 71 migrations, 2 Jest suites / 4 tests passed, HTTP/Socket.IO marker true. Only one workflow observed at this head; Sonar Quality Gate failed (29% duplication, limit 3%). Do not sign off.
- Bidirectional GitHub Compare shows no migration file changes. Master-only changes: Android release workflow, Render build regression workflow, bcrypt runtime probe, Render build script and test. Both PR stacks modify qa-staging-role-rehearsal.cjs; individual mergeability does not establish integration compatibility. Recheck on final candidate; no merge performed.

## 2. Migration identity evidence

Compared GitHub Contents API directory inventories at all four full refs above (including historical master `b5dbe1c0890aba2eda72804a7855aec65c8ec091`): all 71 entries match by filename, Git blob SHA and byte size. This is committed Git object identity evidence, not independent per-file SHA-256 recomputation. Historical run [46947497060](https://github.com/ValentinGanchevA1/general/actions/runs/46947497060) has unexpired manifest artifact 15642201844 and security-review artifact 15642881067. Archive contents were not independently read in this audit. Aggregate SHA-256 remains UNVERIFIED; do not substitute a Git SHA-1 or historical digest.

Before authorization run the existing offline manifest helper at the final full commit on trusted Linux/WSL or CI; retain JSON, compare all blob IDs, sizes, per-file SHA-256 and ordered aggregate against disposable rehearsal checkout. Repeat on any changed candidate. No remote DB connection is required. Historical production tracker of 85 names is not a staging baseline.

### Verified Git blob inventory (all four refs)

| Filename | Git blob SHA | Bytes |
|---|---|---:|
| 0001_initial.sql | 3b5abf7240c8065fb79f60962f4b7b32a76375a3 | 10826 |
| 0002_profile_fields.sql | b4ce6240fda4bfd65434153c42bea1404b870c60 | 170 |
| 0003_refresh_tokens.sql | 99798212baa5800b93ae546a56a00583de8cebcd | 748 |
| 0004_oauth.sql | be2d95d037242d4c0b1e745722e22b528b6f66e6 | 375 |
| 0005_h3_not_null_backfill.sql | a77249d1ccee402db6a52330c2a43bdddb47ce57 | 3760 |
| 0006_user_goals.sql | ea1b7ec39f4bcb1c7a432acacda1cfd65c65a2b4 | 253 |
| 0007_alerts.sql | 7aa8f4e57ac7f20eb6235a5a2d3474c6f1596978 | 1311 |
| 0008_geofences.sql | 24456d6a7d4fcdefd24f7f6ddf7ed0c54f50c21c | 1307 |
| 0009_apple_oauth.sql | b42d208f77bc629bdd988f95639251574b14ba1c | 268 |
| 0010_gamification.sql | c43a00e8640b3bde50b6b3eedfda93b6e5312f61 | 1812 |
| 0011_challenges.sql | d8dfb58c513427fb56aefb127d6c2f21659dd7c5 | 1187 |
| 0012_profile_expansion.sql | b98fa461232119f1facafa99efea326fa2a9311d | 2059 |
| 0013_phone_unique.sql | 704032629d92de780fb6e189bbd9892564071d4a | 489 |
| 0014_stripe_subscription.sql | 2b9f9412a756e7e2c043ca685722168643976175 | 729 |
| 0015_achievements.sql | 139bd1e7f559a7354adec0db837b563a7ba42977 | 2092 |
| 0016_drop_vip_tier.sql | 6f210ed6d04ebacedeb2a530710a19f19c252fd7 | 605 |
| 0017_message_requests.sql | 727cb596332c305da92b86bddb9aa3bc0f8a8734 | 1154 |
| 0018_gifts.sql | 0a8e986d758fa04f7cfcb5efbeda00fc3daab4aa | 2748 |
| 0019_drop_apple_oauth.sql | 4839502f0ca6c8145b176f4d920f89c694bced94 | 451 |
| 0020_id_verification.sql | 8f768a885c27f630fdb128a7a0ba8898804e38c3 | 885 |
| 0021_discovery_verified_badge.sql | 1214a646b26973a0d0eb75e73c48228e2e8a937b | 1775 |
| 0022_events.sql | 4a1ebb946fbca648a7a9d6206afb862b3b232cfe | 4364 |
| 0023_slugify.sql | 3e05baf6bf71b3eb185bf3734ce707fb437a2cc0 | 1299 |
| 0024_trading.sql | 1dafe19e2db7dc40ff731f9f2f321d99a816b5f7 | 2375 |
| 0025_notification_prefs.sql | 02048998e59b62d7422cae4b73b1012783941442 | 939 |
| 0026_blocks.sql | d29c9028c555f7b38a0cfd490524926bb92d62c3 | 913 |
| 0027_id_verification_review.sql | 85052abad1e1abebc247baa51773edfeb028d890 | 327 |
| 0028_id_verification_rekognition.sql | 41b654a32daca0890b284722736a6f641f8a8e2c | 608 |
| 0029_stories.sql | 9fd42755e19d8d5848160ee23829dbf6263fa947 | 3617 |
| 0030_chat_location_share.sql | c81452e3dc0ef65e6dd2833b4e1c888c02577ccf | 2447 |
| 0031_profile_origin.sql | a1c209e649caf06dfa6159a662c71bf09ba4cfa7 | 867 |
| 0032_friends.sql | 85cde6f76b5b72699052f7253fadeab67f845ad6 | 1968 |
| 0033_friends_see_online_status.sql | 1072238cb77b408146df55380632bfa9d3658793 | 410 |
| 0034_id_verification_pending_unique_and_reviewer.sql | 0645fd6e7641fd4727f71c40302558481d90e2da | 1904 |
| 0035_conversation_reads.sql | bf3b1b028778f3b54e24a5a1ba824395e4f011ee | 464 |
| 0036_listing_mode.sql | 120dabece7af38ce93d3c366bd4cf8292dc31319 | 2310 |
| 0037_profile_cover.sql | 7007e434223e8f1ddd7b7870e507bada9e9fe72f | 298 |
| 0038_conversation_kind_members.sql | d6b3cd1836a5aac1eba8f5df10de651b49c37df9 | 1575 |
| 0039_user_strikes.sql | ee066f41158e2c380a2bcbb15a7b82f9a8b8f8ec | 989 |
| 0040_trade_offer_counter.sql | 1c03d5498cc5dc26d3f1aeb4129d5ed25f8bae66 | 478 |
| 0041_listing_seller_meta.sql | 5410c27ef7c38240a6bba8a8bd760e9dfbea2511 | 2141 |
| 0042_event_host_meta.sql | bdba2b50a86d3d3f5fe121612df9c438812ae38d | 2199 |
| 0043_friend_suggestion_dismissals.sql | e5833c28e3331064c4b66a249837ddcf6828e4e1 | 895 |
| 0044_listing_expires_bump.sql | d94d04d45ffd1b21ed3edfec8266ba023916d475 | 2780 |
| 0045_profile_identity.sql | c7600be8cf4d2b7b8264c7bb6ac332be01d1c8d8 | 1553 |
| 0046_dating_preferences.sql | 769afccc1c1a7cd3fec440fce5a85bf66ef34cc5 | 777 |
| 0047_dating_likes.sql | 02e2c140b95387b85961046b57bcd3e466505b6b | 2401 |
| 0048_email_phone_verified_at.sql | 7a36601cfd1f8cc476475f87fbd326874ad5175b | 815 |
| 0049_personal_activity_notifications.sql | fc1444167ec78fce3c6dbf5d4fb6a8f4470c2b1a | 1362 |
| 0050_product_analytics.sql | 5ebc4859d33a03ca11fa1c63bf9ce9797bac86f5 | 1813 |
| 0051_password_reset.sql | 49821845675e240a7b4704d423dc956cbd1999cf | 1068 |
| 0052_event_reviews.sql | 07b61d5cf19421381354fda51c5c9450f6fe89da | 3329 |
| 0053_profile_occupation.sql | 99b1b669895ac7811f7f9fb468eeefa4218291b1 | 646 |
| 0054_social_link_provider_identity.sql | 42c7c84e79ddfe991ebbc7d260c29951c75ea5bd | 602 |
| 0055_pulse_check_ins.sql | f0881715e85329e2e5184638e2a65b8e12eaa260 | 989 |
| 0056_event_join_pulse_share.sql | c78e9a31135705834cf28a8742000795a12aac25 | 904 |
| 0057_pulse_place_trends.sql | 63768d91cc90c1a2d72f34649beff84ae6a8c833 | 971 |
| 0058_pulse_place_identity.sql | 4c43145b1afc5501a2006f6ba5d0588fda87f307 | 2326 |
| 0059_nexa_places_catalog.sql | 183f7723b4ee82a07e3112a70a8da3905e6e288f | 2636 |
| 0060_nexa_place_saves.sql | eb830aca1b99a34a1b7634b2a304ff2a776eda59 | 702 |
| 0061_nexa_place_check_ins.sql | f85d55dfa1e42b1ad739cfd15e84b2e4e959faf9 | 762 |
| 0062_posthog_deletion_queue.sql | f094ca033680ec799b099741e5bf2be409398ee4 | 2484 |
| 0063_marketplace_kind.sql | 72550a062a7b2479b6627e43d6420cdd4fb4766f | 3947 |
| 0064_password_reset_rate_limits.sql | 548b1091b86fb4bbd2d45ece079c02f4bb3cafe2 | 974 |
| 0065_notification_frequency_caps.sql | d9bf9b6e01054404e8b9fc3e701ac077e7654b98 | 1032 |
| 0066_dm_conversation_membership_sync.sql | dab8268a650ff954ef2442c203e63b39683dace0 | 2393 |
| 0067_group_conversation_legacy_participant_isolation.sql | 54c78aa4f7ba6acc419fc7738ef893e618700812 | 759 |
| 0068_group_conversation_creation_key.sql | 42c49102ea6ccbdbef167cbf5d7740e555740d04 | 521 |
| 0070_content_abuse_reports.sql | 0731fed0b919f432311313751609fdd58d299dc8 | 998 |
| 0071_coarsen_story_geography.sql | 2f50f75633cce4cd8dc295a369db576ffc0708e5 | 578 |
| 0076_child_safety_report_reason.sql | e6618f99d54e5f15e5af7f63f112448c3a7a2b5d | 899 |

## 3. ACL and deletion review

| Boundary | Evidence | Required closure |
|---|---|---|
| Migration owner/runtime | independent restricted disposable logins; 71 migrations | verify actual provider TLS, identity, ownership, effective role inheritance and defaults; no postgres runtime |
| Location | SQL start/update/stop/expiry and denial | endpoint authorization, timeout/block/closed-conversation and cross-user tests |
| DM | insert membership synchronization | update participants, stale member removal/rejoin, preserve metadata |
| Analytics deletion trigger | insert/rollback under temporary column SELECT | prove trigger and committed queue under final ACL without temporary SELECT; test duplicate/conflict and retry boundaries; do not broaden runtime grants to make tests pass |
| Discovery | slugify denied before grant, allowed after; view query executes | assert actual synthetic result and viewer isolation |
| Gate 2.3C | 61-relation upper-bound candidate, eight narrowed relations per source doc | full source-to-column mapping, effective table/column/sequence/function/type/default grants, admin split |
| Gate 2.3D | deletion FK ordering and restricted separate DB pool, actual HTTP/socket fixture tests | Sonar and full CI; verify fail-closed worker config, cross-target rejection, concurrency, group ownership and remaining FKs; same-process DB role is not process isolation |
| External cleanup | synthetic outbox protocol only; cleanup follows commit in #1217 | durable external cleanup, crash/retry/idempotency and separate worker design; no provider credentials in CI |
| API roles | disposable denial | actual Supabase Data API/exposed schema, PUBLIC EXECUTE, role inheritance, managed schema and extension ACL review |

No fixture GRANTs are authorized for a remote provider. Do not copy test ACLs blindly. Do not treat successful HTTP/Socket.IO fixtures as full domain/device acceptance.

## 4. Target and recovery gates (historical observations, not refreshed live)

Supabase NEXUS-STAGING project `dvpgvchvackudnjyosag`; previous read-only inventory found zero application relations, auth users, storage buckets/objects and no tracker; pgcrypto/PostGIS present, citext not listed. Data API disabled by operator attestation only; exposed schemas unknown; previously observed default ACL exposure risk. Recheck actual staging only using read-only preflight with verified TLS, including other schemas, role inventory, defaults and effective permissions. Preflight intentionally exits 2 and never authorizes execution.

Render staging API `nexus-staging-api-mp3g.onrender.com`; later historical inspection showed not suspended and auto-deploy off, superseding older suspended observation in gate doc. Current live configuration not independently checked in this audit. Dedicated Upstash Redis configured by operator, endpoint isolation/TLS not independently verified. Require staging-only Redis, DB, JWT secret, CORS, provider sandbox/no side effects; never use production Redis or credentials.

Recovery: require verified restorable empty baseline or disposable replacement strategy; rehearse failure after a committed migration, preserve applied filename set and logs; stop on mismatch or failure, no blind rerun, no tracker stamping, no production restore. Decide and approve recovery before execution.

## 5. Approval checklist

- [x] STG-04I scoped acceptance and four-ref Git blob inventory.
- [ ] Resolve #1217 Sonar duplication and full CI; review #1215 dependency and combined rehearsal conflicts.
- [ ] Close ACL and deletion gaps above; classify remaining Sonar finding on #1214.
- [ ] Pin integrated final candidate and independently recompute exact SHA-256 manifest; rerun disposable tests on same checkout.
- [ ] Verify actual staging provider isolation, TLS, empty inventory, effective ACL and Data API settings; review exact staged change set.
- [ ] Verify separate Redis/Render configuration and recovery rehearsal.
- [ ] Obtain explicit owner approval for exact target, roles, change set, source SHA, manifest, recovery and execution window.

**Decision: STG-04J-A audit evidence prepared; STG-04J approval remains blocked. STG-05 remote bootstrap NO-GO.** No remote SQL writes, merge, deployment, provider changes or credentials in this package. This PR is documentation only; it does not modify either implementation stack.

## STG-04J-B evidence update — 2026-12-03

- #1214 head a6c9724: disposable run [47050649083](https://github.com/ValentinGanchevA1/general/actions/runs/47050649083), job 144061424560, SUCCESS; log explicitly reports analyticsDeletionWithoutSelect and dmMembershipUpdateRejoin true. Sonar Quality Gate passed at that observation. These are scoped SQL tests, not provider authorization.
- Discovery fixture head 3a3da51: run [47050848172](https://github.com/ValentinGanchevA1/general/actions/runs/47050848172), job 144062100772, FAILED: event fixture omitted mandatory location_h3_r4. Corrected fixture supplies resolutions 4–10 with h3-js. New #1214 head 5c2c9c4c1b1f28668ec4b1daeb72455e26f7f778 awaits fresh CI. Viewer-specific authorization remains open.
- #1217 shared Socket.IO helper refactor head 32ef27e9: [47050557966](https://github.com/ValentinGanchevA1/general/actions/runs/47050557966), job 144061127105 SUCCESS; 2 suites, 4 tests, 71 migrations, HTTP/socket marker true. Fresh Sonar result unavailable; do not treat duplication as closed. Existing realtime test suite needs separate execution evidence.
- Combined rehearsal prepared on #1217 (no branch merge): copied identical ACL regression helper, executes baseline ACL checks before Gate 2.3C applies its narrower manifest, then Gate 2.3D. Final current head 4ca7be7037aeea4bececbfc4c09e8e61ce48380f. Independent Python SHA-256 recomputation compares committed Git blobs, filenames, sizes, per-file hashes, commit and ordered aggregate to Node manifest on same checkout; CI step added, successful output not yet observed. This is not integrated master acceptance. No digest asserted yet.
- No remote SQL, merges, deployment, provider changes. STG-04J-B remains pending final fresh CI and Sonar. Remote bootstrap NO-GO.

## STG-04J-B validation update — 2026-12-03

- #1214 head 5c2c9c4: six of seven workflows passed; Sonar Quality Gate PASS (2 new issues, 0 hotspots, 0% new duplication and measured coverage). Disposable run [47051175794](https://github.com/ValentinGanchevA1/general/actions/runs/47051175794), job 144063194496, FAILED. #1217 head 4ca7be7: Sonar Quality Gate PASS, duplication reduced from 29% to 0%, 8 new issues, 0 hotspots, 0% measured coverage. Combined run [47051186235](https://github.com/ValentinGanchevA1/general/actions/runs/47051186235), job 144063227038, FAILED after independent manifest step succeeded.
- **Verified independent manifest**: actual CI JSON reports independentManifestVerified=true, checkout 2cfcdc13918353570c44698da0333f027c395965, migrationCount=71, manifestSha256=b9e946810c86b0ae9809b09732d8a5079904f405ff58ef7f24a9f6ab3f16c5a1. This supersedes the earlier unverified digest status for that checkout only; recompute on final candidate. Node/Python matched file metadata and per-file hashes. No remote authorization.
- Source review of migration 0023 shows slugify truncates to 30 characters. The fixture used a longer title while expected slug did not truncate. This is the identified likely assertion failure (CI redacts assertion details; no direct assertion stack). #1214 correction commit 53467398f08d62c06a201c3850fa93111549403d uses a 29-character title. #1217 had independently advanced to c5ab5f23b22d3f0effdbd5095678d8c60d060168 with a 27-character title; left intact. Both preserve unique synthetic IDs and no migration/ACL changes. Retests [47051566397](https://github.com/ValentinGanchevA1/general/actions/runs/47051566397) and [47051462350](https://github.com/ValentinGanchevA1/general/actions/runs/47051462350) in progress at observation. #1217 latest Sonar comment PASS; #1214 fresh analysis pending. Helpers now differ in title generation; do not claim identical blobs.
- STG-04J-B remains VALIDATION PENDING; earlier confirmed analytics/DM markers remain historical evidence. Review remaining Sonar findings and full CI including original realtime suite before approval. No merges, deployments, remote SQL writes or provider changes performed. Remote bootstrap NO-GO.

## STG-04J-B final scoped acceptance — 2026-12-03

This section supersedes earlier pending retest status; historical failures retained for traceability. **ACCEPTED for disposable regression scope only.**

- #1214 head 53467398f08d62c06a201c3850fa93111549403d: all seven observed workflows SUCCESS (47051566362, 47051566608, 47051566492, 47051566397, 47051566378, 47051566335, 47051566389). [Rehearsal job 144064516879](https://github.com/ValentinGanchevA1/general/actions/runs/47051566397/job/144064516879) reports analyticsDeletionWithoutSelect=true, dmMembershipUpdateRejoin=true, discoverySyntheticFixture=true, migrationCount=71. Latest Sonar comment PASS, updated 06:39:35Z, two new issues, zero hotspots and duplication.
- #1217 head c5ab5f23b22d3f0effdbd5095678d8c60d060168: sole observed workflow [47051462350, job 144064159550](https://github.com/ValentinGanchevA1/general/actions/runs/47051462350/job/144064159550) SUCCESS. Same three ACL markers true, 61 relation ACL checks, 71 migrations, two Jest suites/four tests passed, httpSocketTestsPassed=true. Latest Sonar comment PASS, updated 06:38:18Z, eight new issues, zero hotspots and duplication. Both Sonar comments report 0% measured new-code coverage. Original realtime suite separate execution and full master-target CI are not established for this stacked head.
- Independent manifest verification succeeded again on actual CI checkout 4a1c7d2f20987105217967c0e7e648169d563fc2: independentManifestVerified=true, migrationCount=71, manifestSha256=b9e946810c86b0ae9809b09732d8a5079904f405ff58ef7f24a9f6ab3f16c5a1. Digest matches prior independent execution. Pin and recompute on eventual integrated candidate.
- Both implementation PRs remain draft/unmerged; no remote SQL, deployments, provider changes or merge. This is not full provider ACL, durable external deletion, or release approval.

## STG-04J-C — final approval preparation (OPEN / NO-GO)

Current master observed c7e0d161f83b931ab573d4eb9832081cc180f447. The accepted disposable heads above are evidence references, not an integrated release candidate. Target remains NEXUS-STAGING project dvpgvchvackudnjyosag only. No live provider state refreshed in this step.

| Gate | Required evidence | Status |
|---|---|---|
| C1 candidate integration | Review #1215/#1217 stack and #1214 overlap; select exact final SHA, complete master-target CI including original realtime suite, recompute manifest and combined rehearsal | OPEN |
| C2 security findings | Classify remaining 2/8 Sonar findings; review final runtime column ACL, admin/worker boundaries, duplicate helper differences, provider routine/default/type grants, viewer and location authorization; document deletion durability/concurrency limitations and resolve blockers | OPEN |
| C3 read-only provider preflight | Exact staging ref and verified TLS, empty inventory, role identity/ownership, effective ACL and Data API disabled evidence; verify extensions and managed schema boundaries | OPEN |
| C4 service isolation | Independently attest staging-only DB/Redis TLS, distinct JWT, CORS and sandbox/no external side effects; auto-deploy remains off | OPEN |
| C5 recovery | Disposable partial-migration failure rehearsal; restorable empty baseline or replacement plan, preserve tracker/logs, no blind rerun or production restore | OPEN |
| C6 owner decision | Review exact ordered staging-only change set, roles, final SHA/digest, recovery, execution window and explicit authorization | NOT GRANTED |

Proposed approval record (not authorization): target ref; exact integrated source SHA; manifest SHA-256; evidence links; reviewed role/ACL change-set reference; provider preflight timestamp; recovery evidence and stop conditions; owner decision/date. All fields except historical target and digest evidence remain pending final review. No executable remote change set is approved or added here.

**Current decision: STG-04J-B scoped ACCEPTED; STG-04J-C PREPARED / OPEN; STG-05 NO-GO.** No remote action is authorized by green CI or this document. The earlier checklist remains open for integrated and provider acceptance, not for the now-completed scoped regressions.

## STG-04J-C1/C2 integration and ACL audit — 2026-12-03

- Pinned master c7e0d161f83b931ab573d4eb9832081cc180f447; #1214 53467398f08d62c06a201c3850fa93111549403d; #1215 090cc988bd15518335edd2f21d0e1e9266768e09; #1217 advanced to dc6c1251145a5344434c6e3ddd811f6fd23bfdd8. All remain draft/unmerged. #1217 includes #1215 and #1214 regression behavior; helper differs in unique title generation. Five master-only files do not overlap 17 stack paths. Selected latest stack helper, no duplicate harness. Latest stack run [47052143278](https://github.com/ValentinGanchevA1/general/actions/runs/47052143278), job 144066460112 PASS: independent manifest on checkout d2b3c0b5034f13079a125c189e49b1a55339a612 same 71-file digest, 61 relations, 1482 column checks, discovery true, 2 suites/4 tests, HTTP/socket true.
- Created isolated [draft #1225](https://github.com/ValentinGanchevA1/general/pull/1225), branch qa/stg-04j-c-integrated-candidate, single-parent commit bba0ae4474ca83505683ec2e95aebb719253a742 on pinned master. Copied 17 stack paths by Git blob identity except workflow, which adds explicit original realtime socket integration Jest step. No merge commit or existing branch change. Candidate and master migration directory inventories match all 71 names/blob IDs/sizes. Fresh master-target workflows observed running/queued: disposable 47052624636, CodeQL 47052622826, CI 47052622780, Semgrep 47052622698, ESLint 47052622696, AWS IAM 47052622755, Render build regression 47052622681. Candidate mergeable at follow-up observation; not authorization. Recompute digest and confirm actual logs, original realtime step, all checks/Sonar before C1 acceptance.
- Sonar: #1214 latest PR comment PASS with 2 new issues; #1215 PASS zero new issues; #1217 latest comment PASS with 8 new issues but predates dc6c1251. No unresolved inline review threads returned for #1214/#1217; #1215 has resolved/outdated weak-hash thread (Git blob SHA-1 identity, independent SHA-256 also used). Individual 2/8 issue descriptions/severities unavailable from returned GitHub review threads; not classified or accepted. Require Sonar issue export/dashboard evidence and fresh candidate gate; zero hotspots/duplication not complete security proof.
- ACL source audit: manifest has 61 relations, 169 candidate relation-operation entries, 8 column override relations. Catalog assertions compare effective table and column privileges, reject elevated table operations and API role table/column access, check four invoker triggers have no direct runtime EXECUTE, analytics sequence USAGE only. General runtime users/conversations DELETE and queue SELECT/UPDATE held. Broad baseline SELECT/INSERT/UPDATE remains on sensitive users, refresh_tokens, verification, reports; full source-to-column and admin split not proven. applyManifest revokes table ACLs then grants candidate permissions; existing independent column ACLs must be audited (table REVOKE is not blanket column REVOKE). Prior 1482 checks show fixture state matched manifest, not provider state. Baseline regression runs before narrower manifest; only selected post-narrowing domain and HTTP paths exercised. Provider default/routine/type ACL and role inheritance, cross-user discovery/location authorization remain open.
- Deletion worker source uses distinct same-target pool, runtime fallback unless ACCOUNT_DELETION_REQUIRE_WORKER=true, role identity/non-admin/no memberships verified on connect. Grants narrow credential/locking/wave/reviewer columns plus DELETE users/conversations and queue INSERT. Same process, broad row reach, cached connection, external cleanup after commit; require durable cleanup, concurrency/group ownership and full FK review, provider TLS/role boundary, fail-closed staging config. No remote grants proposed as final.

**C1 candidate CREATED / CI PENDING; C2 source review PARTIAL / individual findings and full effective ACL OPEN. STG-05 NO-GO.** No merge, deployment, remote SQL or provider configuration changes.

## STG-04J-C1 integrated retest — 2026-12-03

- #1225 head bba0ae4474ca83505683ec2e95aebb719253a742: all seven observed Actions workflows SUCCESS (47052624636, 47052622681, 47052622755, 47052622698, 47052622696, 47052622826, 47052622780). [Job 144068065562](https://github.com/ValentinGanchevA1/general/actions/runs/47052624636/job/144068065562) confirms 71 migrations, 61 relations, 1482 column checks, analyticsDeletionWithoutSelect=true, dmMembershipUpdateRejoin=true, discoverySyntheticFixture=true, httpSocketTestsPassed=true, two focused suites/four tests and original realtime socket suite one suite/five tests. Independent manifest on checkout 0c79e46dfd53906dafdcc20adc0411ef7aaa4801 matched SHA-256 b9e946810c86b0ae9809b09732d8a5079904f405ff58ef7f24a9f6ab3f16c5a1.
- Sonar Quality Gate FAILED at bba0ae44: security D and reliability D (A required). Confirmed inline security finding AaI6qFfKX9wCsbQ6aym2: SHA-1 in Gate 2.3C byte check. Replaced with exact worktree ordered aggregate SHA-256 pinned to independently verified digest (82d44ef8); explicit ASCII comparators in CJS and TS test sort sites (d21e5266). Reliability issue detail was not exposed; comparator changes are proactive, not confirmed finding resolution. Git blob IDs retained as historical inventory, independent workflow still compares committed bytes. No Sonar config weakening.
- Latest candidate head observed d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b; fresh workflows: Semgrep CE SAST 47053768600 in_progress; Staging Role Disposable Rehearsal 47053768694 in_progress; Render Build Supply Chain Regression 47053768540 in_progress; Validate AWS IAM policies in CloudFormation templates using Policy Validator 47053768702 in_progress; CodeQL Advanced 47053768660 in_progress; ESLint 47053768656 in_progress; CI 47053768647 in_progress. Latest Sonar comment must be correlated to new analysis before acceptance. C1 remains OPEN until fresh complete CI and Quality Gate PASS. C2/provider/recovery gates remain open. No merge, deployment, remote SQL or provider changes.

## STG-04J-C1 final acceptance / C2 security review — 2026-12-03

**C1 ACCEPTED for pinned integration candidate d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b (draft #1225).** Master remains c7e0d161f83b931ab573d4eb9832081cc180f447. All seven observed workflows succeeded: 47053768540, 47053768702, 47053768600, 47053768656, 47053768694, 47053768660, 47053768647. [Combined job 144071930097](https://github.com/ValentinGanchevA1/general/actions/runs/47053768694/job/144071930097) confirms 71 migrations, 61 relations, 1482 column checks, analyticsDeletionWithoutSelect, dmMembershipUpdateRejoin, discoverySyntheticFixture, httpSocketTestsPassed all true; 2 suites/4 tests plus original realtime suite 1 suite/5 tests passed. Independent SHA-256 on actual checkout 1ed00fe6483707b3fb42b6a0f444041f0fd835a2 matched b9e946810c86b0ae9809b09732d8a5079904f405ff58ef7f24a9f6ab3f16c5a1. Latest Sonar comment 06:56:14Z PASS, 11 new issues, 0 accepted, 0 hotspots, 0% new duplication and measured coverage. SHA-1 finding thread resolved/outdated by bot. No other inline threads returned; individual remaining issue details unavailable, do not classify by guess.

### C2 final security acceptance review (OPEN)

| Control | Source evidence / gap | Required closure |
|---|---|---|
| C2.1 static findings | Quality Gate passed; 11 issue details not retrieved | obtain issue export, severity/rule/path, fix or documented risk decision |
| C2.2 least privilege | 61 relation manifest, 8 column overrides, 1482 assertions; users, refresh_tokens, user_id_verifications, content_abuse_reports retain broad table S/I/U | map actual queries to columns, separate privileged moderation/auth operations as needed, verify denied sensitive writes and reads |
| C2.3 deletion boundary | separate same-target pool, role checks and narrow column grants but DELETE users/conversations has broad row reach; legacy fallback when REQUIRE_WORKER absent | require fail-closed staging setting, negative worker ACL tests and concurrency/group ownership review; no production credential exposure |
| C2.4 external cleanup | users.service.ts catches S3 and presence errors after DB commit; no durable media retry | durable idempotent cleanup and crash/retry proof or explicit approved staging-only isolation from real data/providers |
| C2.5 TLS / target | postgres-ssl.ts requires verified TLS for production/Supabase, removes SSL URL overrides and rejects unsafe modes; actual provider not verified | independent read-only TLS/target evidence and effective provider ACL in C3 |
| C2.6 realtime/discovery | original realtime suite passes, synthetic discovery and HTTP fixture pass, Gate 2.3D uses SOCKET_IO_REDIS_ADAPTER=false | viewer/block/timeout authorization coverage and multi-node Redis revocation evidence on final candidate; no claim of provider/device parity |

Additional source observation: account deletion transaction deletes conversations by participant_ids without explicit kind predicate; group semantics must be checked against normalized membership and ownership before approval. Passwordless account deletion does not require bcrypt password proof; review recent-auth policy for OAuth accounts. These are review risks, not proven exploit findings. No source change made in this C2 review; pin accepted C1 candidate until deliberate remediation decision. Any subsequent code change invalidates exact-head sign-off and requires fresh CI. C2 remains OPEN; C3–C6 pending; STG-05 NO-GO. No merge, deployment, remote SQL writes or provider configuration changes.

## C2 implementation slice 1 — 2026-12-03

Created [draft #1228](https://github.com/ValentinGanchevA1/general/pull/1228), stacked on accepted #1225 d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b. Head 3e6aca7bfd9a9f67c322cb62841ceb1c63ff796d. Changes: explicit DM predicate in account deletion, lock active group conversations and select deterministic surviving owner (existing owner, admin, member, join time, UUID), promote before user cascade; fixture worker gains SELECT kind and narrow membership SELECT/UPDATE(role); real HTTP fixture checks surviving group, successor and deleted membership. No migration changes. CI not yet verified; concurrent membership changes, no-survivor groups, group message cascade and worker negative ACL still require tests. This is not full least-privilege hardening and additional fixture grants are not remote authorization. Durable external cleanup, sensitive runtime column narrowing, passwordless recent-auth, multi-node Redis and individual Sonar issue classification remain open. No merge, deployment, remote SQL or provider changes. C2 OPEN / STG-05 NO-GO.

## C2 durable cleanup implementation and evidence — 2026-12-03

- Group deletion slice #1228 head 3e6aca7b: both observed workflows 47054848978 and 47054849074 passed; Sonar PASS zero new issues. Scoped group ownership transfer fixture accepted, concurrency/no-survivor cases open.
- Migration 0077 adds persistent account_cleanup_outbox, atomic enqueue in deleteAccountTransaction, fenced claim/finish/reap functions, 8 attempts and delayed initial execution. Original 71-file digest retained; new 72-file digest independently verified on checkout 9d33b373a5968697017e5dee31d2a26e429771ef: 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a. [Job 144081834291](https://github.com/ValentinGanchevA1/general/actions/runs/47056724141/job/144081834291) confirms 1503 column checks and 9 focused tests, all three observed workflows passed at c03c085d. New aggregate observed, not yet independently pinned as a constant; original digest and new Git blob pinned.
- Runner integration head 3cc988c1e8ac21922780ffff9769d1c70cca9dec: all three observed workflows 47057403284, 47057403339, 47057403202 succeeded. Opt-in scheduler, separate same-target pool, role checks and S3/Redis callback implemented. No provider credentials or activation. This run does not establish operational scheduler execution with real cleanup services.
- Application queue recovery test added 40a97d0c, harness integration f609c4574cc786465781811fa677b52081c85d18. Dedicated disposable worker EXECUTE grants, direct ACL denials, enqueue rollback/dedup, competing claims, simulated expired lease, stale token, retry delay and exhausted lease reap. Fresh execution pending. Rollback test is queue-only, not complete account transaction fault injection. Existing immediate best-effort cleanup remains; review duplicate side effects, late uploads, versioned storage, worker enablement, process isolation and retention. Full CI/Sonar on final candidate pending. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider changes.

## C2 application outbox recovery acceptance and transaction retest — 2026-12-03

- #1228 f609c4574cc786465781811fa677b52081c85d18: all three observed workflows PASS (47058279453, 47058279348, 47058279452). Sonar latest comment 07:23:49Z PASS, four new issues not individually classified, zero hotspots, zero measured coverage and duplication. [Job 144087080174](https://github.com/ValentinGanchevA1/general/actions/runs/47058279453/job/144087080174) confirms applicationOutboxRecovery, exclusiveClaims, staleTokenDenied, retryDelay, exhaustedCrashReaped, enqueueRollbackAndDedup, cleanupRoleDirectAccessDenied all true; 62 relations, 1503 column checks, 3 focused suites/9 tests, HTTP/socket pass. Actual checkout b92caf28a44ade1e2051e4b24d61b6f87dafa5f6 independently verified 72-file SHA-256 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a.
- Pinned full aggregate in CJS worktree verification and Python independent CI verification (f9a6c40b, daeb6052); original 71-file digest remains pinned. No migration bytes changed.
- Disposable full transaction fault injection added (528fa0c4, f38ad880, cffd18ab50d67fdbb11dac9ef4cc52913a08e7d2): fixture AFTER DELETE trigger raises for synthetic user display name, after enqueue; actual authenticated HTTP deletion expected 500, user/DM/group owner/admin/reviewer/analytics preserved, no media call, token remains usable, then normal retry expected 204. Owner verifies no surviving user has cleanup job and exactly one queued job remains; this final-state check alone does not distinguish an erroneous job inserted during the failed attempt for the same subsequently deleted user. Require direct intermediate queue observation before claiming complete atomic rollback proof. New head CI pending. No production fault switch or migration change.
- Queue protocol acceptance is scoped to prior successful head; scheduler real-service execution, S3/Redis provider parity, intermediate queue rollback evidence, remaining sensitive ACL, recent-auth, multi-node Redis and Sonar issue classification remain open. No merge, deployment, remote SQL or provider changes. C2 OPEN / STG-05 NO-GO.

## C2 intermediate rollback and sensitive ACL slice — 2026-12-03

- #1228 cffd18ab50d67fdbb11dac9ef4cc52913a08e7d2: Sonar latest comment 07:47:29Z PASS (5 new issues, 0 hotspots/duplication, 0% measured coverage); Render build 47060661633 and offline audit 47060661644 PASS; [rehearsal 47060661705, job 144095031020](https://github.com/ValentinGanchevA1/general/actions/runs/47060661705/job/144095031020) FAIL at fixture trigger creation SQLSTATE 42601, single-dollar delimiter. Earlier steps independently confirmed pinned 72-file SHA-256 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a on checkout 0e8f0d77b0a1f01dbe2d1abad1a1cc476a7de34e and all seven application outbox protocol markers true. No full transaction acceptance on this head.
- Fix b148921c and test c2cf0aa2: named dollar quoting and disposable independent observer role with SELECT(user_id,status) only, identity and zero-row check between HTTP failure and retry, negative observer UPDATE and runtime SELECT. Fresh execution required; intermediateQueueRollbackVerified marker is emitted only after child test succeeds. No remote observer grant.
- Sensitive ACL first slice b382c8cc and c40a086d: reviewed refresh_tokens schema (0003, 0051), AuthService issue/rotate/revoke/logout and PasswordResetService revoke query. Candidate runtime SELECT id,user_id,token_hash,family,expires_at,revoked_at,auth_version; INSERT user_id,token_hash,family,expires_at,auth_version; UPDATE revoked_at only. Deny created_at read, token_hash/auth_version update and explicit id insert. Manifest reset now explicitly revokes independent column ACLs on enumerated fixture relations before grants. Catalog assertions and four negative probes pending fresh CI. Users, user_id_verifications, content_abuse_reports, admin split and complete auth path coverage remain open. No provider ACL change.
- Latest candidate c40a086d34faea25964ce2afd71f6a1a3bd70b5e. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider configuration changes.

## C2 rollback acceptance and sensitive ACL expansion — 2026-12-03

- #1228 c40a086d34faea25964ce2afd71f6a1a3bd70b5e: all three observed workflows PASS (47061386495, 47061386477, 47061386473); latest Sonar comment 07:52:13Z PASS, five new issues not individually classified, zero hotspots and duplication, zero measured coverage. [Job 144097470285](https://github.com/ValentinGanchevA1/general/actions/runs/47061386495/job/144097470285) explicitly confirms intermediate queue rollback before retry, accountTransactionRollbackVerified, intermediateQueueRollbackVerified, committedCleanupJobVerified, seven application outbox markers, HTTP/socket pass, 1503 column checks, 20 negative checks including four refresh_tokens denials, 3 suites/9 tests. Pinned 72-file SHA-256 verified on checkout d5a7ad8870fd84e664ce31c4765157f166b503ea, digest 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a. Full transaction rollback scoped acceptance at this head; operational scheduler/provider execution not proven.
- Sensitive ACL expansion commits a1a571d5, 4b592c4a, ebf094e4, 74aba3bd: reviewed IdVerificationService, ContentReportsService, AuthService, PasswordResetService, UsersService profile setters, PresenceService, VerificationService, SubscriptionsService, StoriesService and relevant schema. Narrowed verification/report SELECT/INSERT/UPDATE and users INSERT/UPDATE. Users SELECT remains broad; verification fixture retains reviewed_by INSERT for existing HTTP test, not a production least-privilege conclusion. Twelve additional negative probes (32 total) pending execution. Shared runtime still performs privileged moderation/auth writes; admin identity split and full query coverage remain open. No SQL migration bytes changed. No provider ACL grants executed.
- Candidate head 74aba3bd3ec75332d8095bd5a73063319cac2ec4 requires fresh CI and Sonar. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider configuration changes.

## C2 sensitive ACL retest and passwordless recent-auth candidate — 2026-12-03

- #1228 74aba3bd3ec75332d8095bd5a73063319cac2ec4: offline audit 47073455954 and Render build 47073456150 PASS; [rehearsal 47073455963 job 144138477703](https://github.com/ValentinGanchevA1/general/actions/runs/47073455963/job/144138477703) FAIL at Gate 2.3C: reviewer_id does not exist, expected 42501 but actual undefined column. Independent 72-file manifest PASS on checkout 5a1458bb19876e0f23f455854f0193780fc183ba, digest 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a. Neither 32 negative probes nor subsequent rollback/outbox markers completed on that head. Prior c40a086d evidence remains historical. Latest returned Sonar comment predates tested head; fresh gate unverified.
- Fix 2fb3c7bc substitutes existing restricted updated_at column, no permission widening. Retest required.
- Recent-auth implementation e11f5d55, da24fbc0, 27297c86, 49438d32, 2a9e680f: only verified Google provider auth_time within 300 seconds is propagated into signed access token; no iat fallback, no fresh auth_time on refresh, legacy/missing/stale/future/malformed claim fails closed at passwordless deletion service. Existing password verification and transaction credential epoch recheck remain. Policy intentionally denies deletion when Google does not supply auth_time; actual provider/client reauthentication compatibility is NOT established. Before release, provide supported step-up flow (e.g. verified email challenge or provider fresh authentication) and UX, test actual provider without weakening policy; do not lock users out of account deletion. No migration or provider changes.
- Tests aca4ad0a, f88ddfad, b640ec71, d99a842a: service negative/positive tests, exact time boundaries, JWT iat distinction, explicit Jest step. Fresh CI pending; no claim of provider integration or full refresh regression. Candidate latest committed head d99a842a82b287391216ac3d033ec625a7fdefd4 (PR API temporarily still reports b640ec71); observed earlier candidate runs 47074318658 PASS, 47074318791 and 47074318681 running. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider configuration changes.

## STG-04J-C2 deletion challenge and two-node revocation evidence — 2026-12-03

Candidate [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) at `bcf9578c21f2b85a4b44dda47ef834beef57da09`, stacked on `d21e5266f3b691d4fc31ddc167c6c16ff36e2f6b`. The pull-request workflow tested checkout `8450aedfcb2f5152f8a64234807573965b0b9602`.

| Acceptance evidence | Result |
| --- | --- |
| Disposable email challenge | PASS per the rehearsal job. Real HTTP rejected unverified email, missing proof and malformed codes. A verified passwordless fixture deleted through the restricted worker and the replay returned 401. The in-memory mailer captured challenge codes and simulated delivery failure. |
| Redis expiry and thresholds | PASS. Verified 300-second challenge expiry, 60-second cooldown, five issuances per hour and five wrong-code attempts. Redis expired only fixture keys to exercise the boundaries without waiting. |
| Credential binding and consumption | PASS. Another account, a different challenge ID and an obsolete credential epoch were rejected. Two independent Redis connections produced exactly one successful consumption, and a subsequent replay failed. |
| Shared TypeScript contract | PASS. Shared deletion request fields and the challenge response type match the NestJS endpoints. The shared build and Web Preview CI passed. |
| Multi-node Redis and Socket.IO | PASS for block revocation. Two loopback NestJS nodes used the production Redis adapter with disposable Redis. The second node received an authorized location update before the block. The block evicted its peer, denied rejoin and prevented the next location update. The authorization data was fixture-controlled. |
| Rollback, outbox and least privilege | PASS for the exercised paths. Full transaction rollback, intermediate outbox rollback, two committed deletion jobs and durable cleanup recovery were verified. The job reports 32 negative SQL checks and 1,503 column privilege checks. |
| Migration integrity | PASS. The job independently recomputed the 72-file SHA-256 manifest at the tested checkout as `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a`. |
| SonarCloud | Quality Gate PASS on the refreshed PR analysis. Six new issues, zero security hotspots. Individual rule, severity and disposition are open because the issue details were unavailable. |

- Four exact-head workflow runs passed. [Disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47097397674/job/144221901048) recorded 81 Jest passes across six suites. [Render build regression](https://github.com/ValentinGanchevA1/general/actions/runs/47097397555), [offline isolation audit](https://github.com/ValentinGanchevA1/general/actions/runs/47097397559), [Web Preview CI](https://github.com/ValentinGanchevA1/general/actions/runs/47097397680), [SonarCloud report](https://github.com/ValentinGanchevA1/general/pull/1228#issuecomment-7376932015).
- Open for overall sign-off. Classify the six SonarCloud issues, complete the remaining C2 security acceptance items and obtain the C3–C6 target, provider and recovery evidence listed above. The two-node result covers block revocation with healthy disposable Redis. Provider parity and distributed failure modes remain open.

**Decision. STG-04J-C2 has scoped disposable verification. Overall approval remains open and STG-05 remains blocked.**

## STG-04J-C2 source-to-column runtime ACL review — 2026-12-03

[Run 47061386495](https://github.com/ValentinGanchevA1/general/actions/runs/47061386495/job/144097470285) passed for #1228 at `c40a086d34faea25964ce2afd71f6a1a3bd70b5e`. [The exact-head SonarCloud Quality Gate](https://github.com/ValentinGanchevA1/general/runs/144097860029) passed with five annotations. Four flag repeated literals in migration 0077 and one flags a Jest length assertion. The migration remains pinned to the reviewed SHA-256 manifest. The job logged `accountTransactionRollbackVerified` and `intermediateQueueRollbackVerified` as true. The runtime received SQLSTATE 42501 for reading `refresh_tokens.created_at`, updating `token_hash` or `auth_version`, and inserting an explicit `id`.

| Relation | Reviewed source and disposable ACL |
| --- | --- |
| `users` | `AuthService` and `PasswordResetService` use explicit credential, verification and epoch columns. `UsersService`, `PresenceService` and discovery use the profile, visibility and location columns. Dynamic discovery SQL reads the H3 resolution selected for each query, including the resolutions written by presence. ID verification, subscriptions and stories use their respective status, customer lookup and suspension columns. The disposable ACL now grants explicit SELECT columns, denies reading the write-only `stripe_subscription_id`, and retains its UPDATE for `SubscriptionsService`. Existing denials for identity and deletion-field writes remain covered. |
| `user_id_verifications` | `IdVerificationService` inserts submission evidence and recognition results, reads status and admin detail projections, and updates the review decision fields. The deletion fixture sets `reviewed_by` with the existing UPDATE privilege. Runtime INSERT on `reviewed_by` is denied, along with evidence mutation and reads of `updated_at`. |
| `content_abuse_reports` | `ContentReportsService` inserts the reporter, target and reason and can promote the reason on conflict. Queue reads and moderation decisions use explicit status and review columns. The rehearsal exercises submission, promotion, queue lookup and review through the service. Negative checks cover review-note reads, target and reporter rewrites, and inserting a moderation status. |

The shared runtime identity still serves authentication and moderation queries. A separate moderation role, full endpoint coverage for verification, and provider effective ACL evidence remain open. The report rehearsal calls the service directly to test its SQL with the restricted runtime role. The verification fixture exercises the restricted grant and reviewer-removal path using synthetic evidence.

The ACL changes landed in `ce374cba`. [Run 47099236188](https://github.com/ValentinGanchevA1/general/actions/runs/47099236188) passed its database rehearsal and failed in the separate Redis subscriber-loss test during shutdown. Commit `bce87b91` restores the disposable subscriber before teardown. Its [full rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47099361559) passed. Follow-up `15c1a95a27a96cec25c85dc4149f045f6df2bebc` also asserts restored Redis fanout and continued revocation.

[Final rehearsal 47099488897](https://github.com/ValentinGanchevA1/general/actions/runs/47099488897/job/144229170332) passed for `15c1a95a` with 1,503 column checks, 34 negative SQL checks and 82 Jest tests across six suites. Both rollback markers and all seven application outbox markers passed. The job independently recomputed the 72-file SHA-256 manifest on checkout `3aa87a3d677aafb2948be944e29b8bc6d4b6ce59` as `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a`. Offline isolation, build regression and Web Preview CI passed at the same head.

[The exact-head SonarCloud Quality Gate](https://github.com/ValentinGanchevA1/general/runs/144229730279) passed with six annotations. They flag four repeated-literal findings in migration 0077, a Jest length assertion and cognitive complexity in `UsersService`. Their disposition remains open for C2 sign-off.

The [subscriber-loss test](https://github.com/ValentinGanchevA1/general/actions/runs/47099488897/job/144229170332) confirmed that a missed cluster eviction leaves stale room membership until rejoin. The second node withheld the protected location update while a local fixture packet confirmed the peer was still reachable. Rejoin denied the peer and pruned the stale membership. After the subscription recovered, the first node could query the peer socket again and confirmed it remained outside the conversation room.

**Earlier shutdown failure.** The [first fault-injection run](https://github.com/ValentinGanchevA1/general/actions/runs/47098963432/job/144227344646) showed `Connection is closed` during adapter unsubscribe calls when the subscriber was forcibly disconnected. The passing test restores the disposable connection before teardown. The subsequent outage-shutdown regression is recorded below.

The [separate SonarCloud code-scanning check](https://github.com/ValentinGanchevA1/general/runs/144229735531) reported zero new code-scanning alerts on `15c1a95a`. The six Code Analysis annotations concern maintainability. Any edit to migration 0077 for the repeated literals would require a new pinned manifest and replay. The Jest assertion and `UsersService` complexity remain open for disposition.

**Decision. STG-05 remains blocked. STG-04J-C2 has scoped disposable verification. Overall approval and C3–C6 remain open.**

## STG-04J-C2 ID verification HTTP and Redis shutdown — 2026-12-03

Commit `667968e9` adds a disposable HTTP test using the real ID verification controller, service and restricted PostgreSQL runtime. It checks unauthenticated status denial, eligible start, submission of three synthetic payloads, the persisted pending state, and repeat-submission rejection before any new uploads. S3 and Rekognition are in-process fixtures. The existing column denial probes continue to cover evidence mutation and explicit reviewer attribution on insert.

The Redis outage test closes a NestJS node with an active socket while both dedicated Redis clients remain disconnected. It also checks that the node does not mark the user offline when cluster presence is unknown. [Run 47102596907](https://github.com/ValentinGanchevA1/general/actions/runs/47102596907/job/144239923675) failed to compile because ioredis expects variadic unsubscribe channel arguments. Commit `b3144bd6` passes the channels through the typed API.

[Run 47102866465](https://github.com/ValentinGanchevA1/general/actions/runs/47102866465/job/144240871844) passed at `b3144bd6169abbeac981c9f3e0b8523f56b000b3`, including the ID verification HTTP scenario and the Redis shutdown regression. The job reports 84 tests across six suites, 1,503 column checks and 34 negative SQL checks. Both rollback markers and all seven outbox markers passed. The 72-file manifest independently reproduced SHA-256 `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a` on checkout `dff7dadb7ce78ba8c9f197f221f7dfbf1d05c9d6`. Offline isolation, build regression and Web Preview CI passed at the same head. [SonarCloud Quality Gate](https://github.com/ValentinGanchevA1/general/runs/144241651374) passed with six annotations, and the [code-scanning check](https://github.com/ValentinGanchevA1/general/runs/144241661005) reported zero new alerts.

**Decision.** The disposable applicant HTTP flow and shutdown with disconnected Redis adapter clients are verified. Admin moderation HTTP coverage, the moderation role split, provider ACL evidence and C3–C6 remain open. STG-05 remains blocked.

## STG-04J-C2 shutdown with unavailable Redis — 2026-12-03

[#1228](https://github.com/ValentinGanchevA1/general/pull/1228) at `b3144bd6169abbeac981c9f3e0b8523f56b000b3`. The [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47102866465/job/144240871844) tested checkout `dff7dadb7ce78ba8c9f197f221f7dfbf1d05c9d6`.

- **Shutdown regression passed.** With a live WebSocket and both dedicated ioredis connections terminated, the real NestJS application completed `app.close()` while Redis remained unavailable to the node. During shutdown the adapter releases its clients without issuing unsubscribe or quit commands. A failed cluster lookup does not mark the user globally offline. Presence expires by TTL when the cluster cannot establish whether other sessions exist.
- **Healthy delivery and revocation also passed.** Both the existing cross-node eviction and missed-eviction recovery scenarios passed with the same adapter. The test exercises the application shutdown path using loopback services. Provider behavior and process-level signal timing remain outside this evidence.
- **CI passed on this head.** All four workflows passed, with 84 Jest tests, 34 denied SQL probes and 1,503 column privilege checks. Full transaction rollback, durable outbox recovery and the independent 72-migration manifest passed. The candidate also contains `667968e9`, which exercises synthetic ID verification through HTTP with the restricted runtime and stubbed provider calls. [Web Preview CI](https://github.com/ValentinGanchevA1/general/actions/runs/47102866703), [offline isolation audit](https://github.com/ValentinGanchevA1/general/actions/runs/47102866351), [Render build regression](https://github.com/ValentinGanchevA1/general/actions/runs/47102866464).
- **SonarCloud Quality Gate passed.** Six findings and zero security hotspots. Disposition of the findings and C3–C6 evidence remain open. [Code Analysis check](https://github.com/ValentinGanchevA1/general/runs/144241651374)

**Decision. The Redis outage shutdown case has scoped disposable verification. Overall approval remains open and STG-05 remains blocked.**

## STG-04J-C2 guarded HTTP moderation — 2026-12-03

Commit `0156bee87f49ca7f6ddafe5e87e542b81ea5de5e` exercises both moderation controllers through the real JWT and admin guards with disposable accounts and the restricted PostgreSQL runtime.

- ID verification checks 401 without a JWT and 403 for a non-admin on the queue, detail and decision routes. The fixture admin lists the pending submission, reads synthetic verification media metadata, approves it, repeats the same decision successfully and receives 409 for a contradictory decision. The test checks the reviewer attribution and the applicant's updated status. Media URL generation remains an in-process fixture.
- Content reports are submitted and promoted through the public HTTP route. A non-admin receives 403 on queue and decision requests. The fixture admin sees the promoted report and records its review.
- Both controllers still share the default database identity. ID submission and review both write `users.id_verification_status`, and report submission uses `ON CONFLICT` to update `reason` on open reports. A role split must preserve those user paths while moving the admin evidence reads and decision writes behind a distinct identity. The HTTP guard evidence does not establish that database separation.

[Initial run 47103521372](https://github.com/ValentinGanchevA1/general/actions/runs/47103521372/job/144243165142) found an application defect on the first successful admin decision. TypeORM returned an UPDATE result tuple, while the service read the result as an array of rows. The HTTP response omitted the verification ID, and the zero-row path could misread a replay as a fresh decision. Commit `3c378368` keeps the conditional update atomic and selects the returned ID from a CTE so the service receives the expected rows.

[Final rehearsal 47103840328](https://github.com/ValentinGanchevA1/general/actions/runs/47103840328/job/144244252337) passed at `3c3783687fb7198a8ca73f0d9dca9c022872c59b`. Both guarded HTTP scenarios passed within the 84-test run. The job reports 1,503 column checks and 34 negative SQL checks. Both rollback markers and all seven outbox markers passed. The independent 72-file manifest reproduced SHA-256 `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a` on checkout `5e41016fe4166ddd122a55513a02d552caf56790`. Offline isolation, build regression and Web Preview CI passed at the same head. [SonarCloud Quality Gate](https://github.com/ValentinGanchevA1/general/runs/144244794376) passed with six annotations. The [code-scanning check](https://github.com/ValentinGanchevA1/general/runs/144244801804) reported zero new alerts.

**Decision.** The listed moderation HTTP flows have scoped disposable verification. The database role split, provider ACL evidence and C3–C6 remain open. STG-05 remains blocked.

## STG-04J-C2 process SIGTERM and moderation-role rehearsal — 2026-12-03

[#1228](https://github.com/ValentinGanchevA1/general/pull/1228) at `e5f3036cc2793ecefb44cc1137feec6de5f8736a`. The [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47106097028/job/144252209942) tested checkout `9bb4730866a5ae716ab708fc112e38b3b769e194`.

- **OS-level SIGTERM passed.** The test started an isolated Node process with the production Socket.IO Redis adapter and a live WebSocket. After both Redis connections ended, the parent sent SIGTERM. The NestJS shutdown hook confirmed the listener and socket were closed before the child exited with SIGTERM. The first sandboxed-child attempts timed out, so the passing fixture runs outside Jest's process sandbox. The existing gateway revocation and `app.close()` tests also passed.
- **Disposable moderation-role separation passed.** A separate `nexus_qa_moderation` login handled guarded moderation HTTP reads and decisions. The new fixture asserted 13 cross-role denials with SQLSTATE 42501. Public content report submission retains SELECT on the columns the upsert needs. The fixture injects the moderation connection and does not attest a deployed role or effective provider grants.
- **All four workflows passed.** The rehearsal recorded 86 Jest passes, 34 baseline denied SQL probes and 1,503 column privilege checks. Full transaction rollback, durable outbox recovery and the independent 72-migration SHA-256 manifest passed. [Web Preview CI](https://github.com/ValentinGanchevA1/general/actions/runs/47106096962), [Render build regression](https://github.com/ValentinGanchevA1/general/actions/runs/47106096971), [offline isolation audit](https://github.com/ValentinGanchevA1/general/actions/runs/47106096836).
- **SonarCloud Quality Gate passed** with seven new issues and zero security hotspots. GitHub code scanning reported zero new SonarCloud alerts. Disposition of the quality findings remains open. [Code Analysis check](https://github.com/ValentinGanchevA1/general/runs/144253015392) · [Code scanning](https://github.com/ValentinGanchevA1/general/runs/144253023562)

**Decision. SIGTERM and moderation-role separation have scoped disposable verification. Managed Redis behavior, effective provider grants and C3–C6 remain open. STG-05 remains blocked.**

## STG-04J-C2 Sonar remediation and C3 provider inventory — 2026-12-03

### C2 exact-head regression

[#1228](https://github.com/ValentinGanchevA1/general/pull/1228) at `88c83870850d7253c00928beae09a6d87cc5a2a6` extracts the account deletion credential checks from the transaction flow and uses a Jest length matcher for the tracker regression. The existing password, recent-auth, verified-email challenge and worker guards retain their order.

- All four workflows passed. The [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47107824197/job/144258227110) reported 86 Jest passes, 34 baseline denied SQL probes and 1,503 column privilege checks. Full transaction rollback, durable outbox recovery, Redis revocation and OS-level SIGTERM passed. The 72-file manifest remained `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a` on checkout `bbe7112d537c87f8a243f0a3800eee75eac8d380`.
- [SonarCloud Code Analysis](https://github.com/ValentinGanchevA1/general/runs/144258717039) passed with five new findings, down from seven, and zero security hotspots. [Code scanning](https://github.com/ValentinGanchevA1/general/runs/144258723125) recorded zero new alerts. The prior review classified four findings as repeated SQL literals in the pinned migration. Their disposition and the fifth finding remain open.

### C3 provider inventory and bootstrap hold

Read-only Supabase catalog calls, using the exact [NEXUS-STAGING project](https://supabase.com/dashboard/project/dvpgvchvackudnjyosag), returned `ACTIVE_HEALTHY` in `eu-west-1`. Two connected accounts agreed on the `public` inventory. No SQL statements, deployment or provider settings changes were made.

| Check | Current observation |
| --- | --- |
| Application schema | 60 base tables in `public`, including `users`, `conversations` and the repository tracker. The empty bootstrap prerequisite fails. |
| Repository migration tracker | `public.schema_migrations` exists. Catalog metadata shows 71 rows. Filenames, order and checksums were not read from the database, so parity with the repository remains open. |
| Supabase migration list | The provider migration-list call returned zero records. This is separate from the repository tracker; it does not establish an empty database or unapplied application migrations. |
| Cleanup outbox | `public.account_cleanup_outbox` was absent from the returned table inventory. The inventory alone does not establish the deployment history or authorize applying migration 0077. |
| Extensions | `pgcrypto` 1.3, `citext` 1.6 and `postgis` 3.3.7 are installed in `extensions`. |
| Effective roles, direct database TLS and Data API exposure | Open. Project/catalog access does not attest role grants, the runtime's TLS connection or the configured Data API exposure. |

**Decision. STG-05 remains blocked.** Reconcile the existing staging tracker and catalog with the pinned manifest before deciding the next migration path. The current staging database is outside the fresh-bootstrap prerequisite. C4–C6 and the provider ACL evidence remain open.

## STG-04J-C3 existing staging migration reconciliation — 2026-12-03

Read-only provider queries against [NEXUS-STAGING](https://supabase.com/dashboard/project/dvpgvchvackudnjyosag) reconciled the live `public.schema_migrations` tracker against the ordered Git inventory from [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) at `88c83870850d7253c00928beae09a6d87cc5a2a6`. The [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47107824197/job/144258227110) pinned the 72-file manifest to SHA-256 `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a`.

| Evidence | Observation |
| --- | --- |
| Tracked names and order | 71 distinct names, no unexpected or duplicate entries. Ordered by `applied_at`, every name matches the first 71 files in the manifest. The timestamps are distinct. The range is `0001_initial.sql` to `0076_child_safety_report_reason.sql`. |
| Pending manifest entry | Only [`0077_account_cleanup_outbox.sql`](https://github.com/ValentinGanchevA1/general/blob/88c83870850d7253c00928beae09a6d87cc5a2a6/apps/backend/migrations/0077_account_cleanup_outbox.sql) is absent from the tracker. `public.account_cleanup_outbox` and `public.claim_account_cleanup()` are also absent. The candidate file is 3193 bytes, Git blob `a9163f2746ada5664663c5a6939e4d1efd53031f`, SHA-256 `87a3cbe09e30a64bab3bd85e1eb8d4bb02beb2cae9d8058e8c2d8e95b00f4b02`. |
| Tracker scope | The tracker stores `filename` and `applied_at`. Historical file bytes and exact post-migration schema parity are unverified. |
| Ownership and baseline | PostgreSQL 17.12. All 62 non-extension relations in `public`, including 60 base tables, are owned by `nexus_staging_migrator`. The catalog query counted zero Supabase Auth users, Storage buckets and objects, and published `public` tables in `supabase_realtime`. |
| Staging identities | `nexus_staging_migrator` has LOGIN. `nexus_staging_runtime` has NOLOGIN and one direct login-role membership. Neither has elevated role flags or schema USAGE in `auth` or `storage`. The planned deletion and cleanup worker roles are absent. The disposable-only moderation identity is also absent. |
| Effective grant summary | The runtime role has read grants on at least one column of 37 application tables and some write grant on 27. `anon`, `authenticated` and `service_role` had zero such table grants and zero EXECUTE grants on current non-extension `public` SECURITY DEFINER routines. The migrator's global function default ACL contains zero PUBLIC or API-role grant entries. These are aggregate ACL observations. |
| Remaining checks | Verify the actual runtime login and role mapping over the application connection with verified TLS, review the final per-object ACL and worker identities, and attest the provider Data API settings and recovery path. |

**Decision. STG-05 remains blocked.** The observed tracker supports review of an existing-staging upgrade with `0077` as the sole pending manifest entry. Fresh bootstrap is out of scope for this target. No migration, grant, role activation, configuration change or deployment was performed.

## STG-04J-C5 disposable upgrade and rollback at migration 0077 — 2026-12-03

[#1228](https://github.com/ValentinGanchevA1/general/pull/1228) at `dcc92935fb66a48e4b7bed84829a6587414cdc42`. The [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47111276342/job/144270388719) tested checkout `33abe5edd78910cc9aaf497fe7bc1b9feb6e0cf5` and independently verified the same 72-file SHA-256 manifest `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a`.

| C5 evidence | Verified on disposable PostgreSQL |
| --- | --- |
| Existing-schema baseline | The normal migration runner committed the same 71 filenames observed in staging, then stopped before `0077`. The rehearsal inserted a synthetic account. |
| Failure before COMMIT | The harness forced a PostgreSQL error after the outbox table, two indexes, three routines and tracker row were present in the transaction. The runner rolled back all six DDL objects and the new tracker row. All 71 previous tracker timestamps and the synthetic account were preserved. |
| Retry and repeat run | A clean retry appended only `0077` and retained the previous tracker rows and account. A second run left the 72-row tracker and account unchanged. The existing account deletion transaction and outbox recovery checks passed again. |
| Exact-head CI | Four workflows passed, with 86 Jest passes, 34 baseline denied SQL probes and 1,503 column privilege checks. [SonarCloud](https://github.com/ValentinGanchevA1/general/runs/144271074400) passed with five findings and zero security hotspots. |

The verified rollback is the migration runner's rollback before COMMIT. Recovery after COMMIT on the managed target, provider backup and restore, actual login and role mapping over verified TLS, and the final provider ACL review remain open. The rehearsal ran only on the GitHub-hosted disposable database.

**Decision. The existing-schema upgrade and pre-commit rollback have scoped disposable verification. Overall approval remains open and STG-05 remains blocked.**

## STG-04J-C2 disposable moderation database identity — 2026-12-03

The Gate 2.3D harness creates an independent loopback login, `nexus_qa_moderation`, and injects its data source for ID verification review and content report queue and decision queries. Public submission and status queries continue to use `nexus_staging_runtime`. The app retains the default data source when a second source is absent. This change supplies a separate source only in the disposable harness.

The moderator receives explicit column permissions for reading verification evidence and reports and writing review decisions, plus the user verification fields and the story soft-delete fields used by the admin paths. The runtime drops verification evidence reads, decision writes and the write to `users.id_verified_at`. Auth and applicant queries still share some user fields such as `verification_level` and `id_verification_status`. Neither role can assume the other role. The moderator has no access to password hashes, refresh-token hashes, direct user deletion or report creation. The HTTP guards continue to check authenticated admin membership before a moderation query.

[Initial rehearsal 47104754571](https://github.com/ValentinGanchevA1/general/actions/runs/47104754571/job/144247463552) found that revoking SELECT on the report conflict-key columns denied the public report upsert. Commit `1bc9546f` retains SELECT on `reporter_id`, `target_type` and `target_id` alongside the existing reason and status reads. Review timestamp reads and decision writes remain denied to the runtime. Commit `0f171425` retains the exact verification ID assertion on the first approval and on replay.

[Combined run 47105237318](https://github.com/ValentinGanchevA1/general/actions/runs/47105237318/job/144249187332) passed the restricted PostgreSQL and HTTP phase, including both moderation flows and 13 cross-role denial probes. The separate process-level Redis shutdown fixture timed out awaiting the signal outcome. Commit `783f1729` registers Nest shutdown hooks on the real process inside the isolated Jest child.

[Run 47105725552](https://github.com/ValentinGanchevA1/general/actions/runs/47105725552/job/144250894000) still timed out in the process-signal fixture. Follow-up `e5f3036cc` moves the signal target outside Jest into a standalone NestJS process using the production Redis adapter. It checks shutdown of the listening server and connected socket after both Redis clients are disconnected.

[Run 47106097028](https://github.com/ValentinGanchevA1/general/actions/runs/47106097028/job/144252209942) passed both the database identity split and the standalone SIGTERM check. The checks passed again at `dcc92935fb66a48e4b7bed84829a6587414cdc42` in [run 47111276342](https://github.com/ValentinGanchevA1/general/actions/runs/47111276342/job/144270388719). That run passed 86 Jest tests, 1,503 column checks, 34 baseline denial checks and 13 additional cross-role denial probes. The rollback markers and pinned 72-file manifest also passed. [SonarCloud Quality Gate](https://github.com/ValentinGanchevA1/general/runs/144271074400) passed with five annotations. The [code-scanning check](https://github.com/ValentinGanchevA1/general/runs/144271087904) reported zero new alerts.

**Decision.** The moderation role split is verified on the disposable database. Managed staging has no dedicated moderation connection configured by this change. Runtime login mapping, effective provider grants and recovery after commit remain open. STG-05 remains blocked.

## STG-04J-C5 disposable recovery after commit — 2026-12-03

The rehearsal takes a custom-format PostgreSQL dump of the populated 71-migration baseline before applying `0077`. After the source database commits `0077`, it restores the baseline archive into a second database on the same isolated PostgreSQL service. The restricted migrator verifies all 71 tracker rows and timestamps, the synthetic account and the absence of the six outbox objects. The normal migration runner then reapplies `0077` on the restored database. The harness verifies the account and tracker history again, checks for all six outbox objects, and checks that the original database retained its committed state. The archive stays in CI process memory and the recovery database is discarded at the end of the rehearsal.

This demonstrates logical restore and replay on disposable PostgreSQL. It uses roles already present in the disposable cluster. Managed backup and restore, cross-cluster role provisioning, staging cutover, post-backup writes and provider-specific recovery timing remain open. No managed staging operation is authorized. STG-05 remains blocked.

[Initial run 47133762086](https://github.com/ValentinGanchevA1/general/actions/runs/47133762086/job/144350174222) emitted `postCommitRestoreAndReplayVerified=true`. The [exact-head code-scanning check](https://github.com/ValentinGanchevA1/general/runs/144351362021) flagged command lookup via PATH. Commit `0974b9298` pins the Ubuntu CI runner command to `/usr/bin/docker`.

[Final run 47134583081](https://github.com/ValentinGanchevA1/general/actions/runs/47134583081/job/144353079553) passed at `0974b92984de6e047e5db02d19de68176147d0a7`. The rehearsal confirmed `postCommitRestoreAndReplayVerified=true`, both application rollback markers and 86 Jest passes. The 72-file manifest independently reproduced SHA-256 `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a` on checkout `67200dbec00ec85828cf8672667f3acf4275ae4e`. Offline isolation, build regression and Web Preview CI passed at the same head. [Exact-head SonarCloud code scanning](https://github.com/ValentinGanchevA1/general/runs/144352865217) returned zero new alerts.

### Managed NEXUS-STAGING recovery evidence

The operator-provided Supabase Dashboard screenshot confirms that Scheduled backups are unavailable on the current Free plan. No managed recovery point was identified. The screenshot covers Scheduled backups only.

The exact [NEXUS-STAGING project](https://supabase.com/dashboard/project/dvpgvchvackudnjyosag) was healthy and its organization was on Supabase Free when checked on 2026-12-03. Supabase recommends logical exports for Free projects. The provider's database backup guidance excludes Storage object bodies and documents credential handling for custom roles. The disposable restore uses roles already present in the same PostgreSQL cluster. [Supabase backup guidance](https://supabase.com/docs/guides/platform/backups)

1. Record a verified TLS connection to the exact staging ref and a secure logical export with its timestamp, SHA-256, and schema and role scope. Confirm the snapshot has the expected 71 tracker rows and record aggregate Storage and Auth inventory separately.
2. Restore the export into an isolated recovery target before shifting application traffic. Verify tracker rows and timestamps, representative data parity, required extensions, ownership, effective grants and fresh role authentication. Record elapsed recovery time for comparison with the agreed recovery window.
3. Review how to reconcile changes and external cleanup jobs created after the snapshot. Verify the worker and routing state before traffic or cleanup resumes. Any managed restore, migration or routing action requires a separate owner decision.

**Decision. The disposable post-commit restore and replay passed. Managed staging recovery evidence remains open. STG-05 remains blocked.**

A fresh read-only check on 2026-12-03 matched all 71 tracked filenames in application order to the baseline of #1228 at `0974b929`. Migration `0077` and the cleanup outbox table are absent. Counts for application users, Auth users, Storage buckets and Storage objects were all zero at the time of the query. These counts establish a baseline for comparing a future export and restore. The connected Supabase tool can query the catalog and tracker but does not expose a logical dump operation. A secure staging PostgreSQL connection or an existing authorized archive is still required. STG-05 remains blocked.

## STG-04J-C3 runtime login mapping and TLS checkpoint — 2026-12-03

Read-only PostgreSQL catalog checks against the exact [NEXUS-STAGING project](https://supabase.com/dashboard/project/dvpgvchvackudnjyosag) found that `nexus_staging_runtime` has `NOLOGIN`. Its direct login-role membership is `postgres`, with `ADMIN OPTION` enabled and both `INHERIT` and `SET` disabled. Across the catalog, zero non-superuser login roles can inherit the runtime role's privileges or reach it via `SET ROLE`, including indirect memberships. There were zero other client sessions under that direct member during the sample. This sample establishes the catalog gap. It does not attest the application's connection. [PostgreSQL role privilege semantics](https://www.postgresql.org/docs/17/functions-info.html)

[Application wiring at the candidate](https://github.com/ValentinGanchevA1/general/blob/0974b92984de6e047e5db02d19de68176147d0a7/apps/backend/src/app.module.ts) opens TypeORM from `DATABASE_URL`. Its [PostgreSQL resolver](https://github.com/ValentinGanchevA1/general/blob/0974b92984de6e047e5db02d19de68176147d0a7/apps/backend/src/config/postgres-ssl.ts) enforces certificate verification for managed Supabase and supports `DATABASE_SSL_CA_PEM`. The TypeORM factory has no role-switch step. A reviewed runtime login and its effective role must be verified before wiring the runtime connection. The project identity here comes from the authenticated Supabase management connection. That connection does not establish application TLS or logical archive provenance.

For a trusted terminal or approved staging runner, use the exact project's direct or session pooler connection with certificate and hostname verification (`sslmode=verify-full` in libpq). Use a private password prompt or approved secret store. With the actual connection identity, record only the sanitized output of this read-only checkpoint. Run it separately for the archive source and for the application's runtime connection.

```sql
SELECT current_database() AS database_name,
       session_user::text AS login_role,
       current_user::text AS effective_role,
       ssl AS tls,
       version AS tls_version
FROM pg_catalog.pg_stat_ssl
WHERE pid = pg_backend_pid();
```

Record the project reference and client verification mode alongside the result. The server TLS flag establishes encryption. Certificate and hostname verification come from the client configuration. [Supabase SSL setup](https://supabase.com/docs/guides/database/psql)

**Decision. STG-05 remains blocked.** A verified archive-source connection or authorized archive is still required. Runtime login mapping, effective role verification and managed restore remain open. No role, credential, service or database changes were performed.

## STG-04J-C3 effective staging runtime grants compared with the rehearsal — 2026-12-03

Read-only PostgreSQL catalog queries against [NEXUS-STAGING](https://supabase.com/dashboard/project/dvpgvchvackudnjyosag) compared effective `nexus_staging_runtime` grants against the [Gate 2.3C disposable manifest](https://github.com/ValentinGanchevA1/general/blob/0974b92984de6e047e5db02d19de68176147d0a7/apps/backend/scripts/qa-gate-2-3c-manifest.json) and its [catalog assertions](https://github.com/ValentinGanchevA1/general/blob/0974b92984de6e047e5db02d19de68176147d0a7/apps/backend/scripts/qa-gate-2-3c-runtime.cjs). This is a comparison with the Gate 2.3C candidate. The later Gate 2.3D moderation-role split still needs a separate review for managed staging.

| Check | Result |
| --- | --- |
| Object coverage | 61 existing public tables and views matched the manifest by name. The sole absent relation was `account_cleanup_outbox`. 35 of the 61 present relations differed in at least one effective table or column grant. |
| Table and column differences | 62 expected table privileges were absent and 9 table privileges exceeded the candidate. Across 1,482 SELECT, INSERT and UPDATE column checks, 470 candidate permissions were absent and 80 exceeded the candidate. Table grants can explain multiple column differences, so the two totals overlap. |
| Broader live access | `users`, `refresh_tokens` and `user_id_verifications` each currently grant relation-wide SELECT, INSERT and UPDATE. The candidate uses column grants. Examples of broader live access are SELECT on `users.stripe_subscription_id`, UPDATE on `refresh_tokens.token_hash` and INSERT on `user_id_verifications.reviewed_by`. |
| Missing runtime access | Candidate operations are absent on `password_reset_requests`, `password_reset_rate_limits` and `stories`, among other relations. The runtime has no USAGE on the `extensions` schema or `public.analytics_events_id_seq`. EXECUTE on `public.g88_slugify(text)` is present. |
| Deletion and cleanup | Both dedicated worker roles and the outbox remain absent. Review their grants and enablement separately from general runtime access. |

**Review order.** First compose the exact staging-only role and grant diff from the rehearsed phase, with the moderation policy explicitly selected. Then validate a dedicated non-admin login, effective role and host-verified TLS against the actual application connection. Before write authorization, require verified archive provenance and an isolated restore of the 71-migration baseline. Leave the cleanup worker inactive until its EXECUTE-only grants, application configuration and recovery path are verified.

This workspace has neither a protected PostgreSQL connection for a logical export nor an authorized staging archive. The management connector can inspect the live catalogs. The currently approved evidence covers read-only inspection. No roles, grants, secrets, migration rows or provider services were changed. **STG-05 remains blocked.**

### Staging grant changes for review

**Proposed runtime login model.** Keep `nexus_staging_runtime` as a `NOLOGIN` privilege role. Use a dedicated restricted staging-only login with inherited access to that role and only that role as its application privilege source. Grant membership with inheritance enabled and SET and ADMIN disabled. Verify the login over the real application's host-verified TLS connection. Both `session_user` and `current_user` should be the dedicated login. Verify effective membership with `pg_has_role(session_user, 'nexus_staging_runtime', 'USAGE')` and rerun the denied operation checks with that connection. Select the login name and credential handling before authorizing any role change.

The table below identifies the differences to review against Gate 2.3C. Column counts include effects of table-wide grants. The manifest contains the intended column lists. Apply no changes based on the table before the moderation policy and recovery evidence are resolved.

| Relation | Missing table privileges | Broader table privileges | Missing column permissions | Broader column permissions |
| --- | --- | --- | ---: | ---: |
| `alerts` | `INSERT` | — | 11 | 0 |
| `analytics_external_deletion_requests` | — | — | 3 | 0 |
| `challenge_progress` | `SELECT`, `INSERT`, `UPDATE` | — | 18 | 0 |
| `chat_location_sessions` | `SELECT` | — | 25 | 0 |
| `content_abuse_reports` | — | — | 17 | 0 |
| `dating_likes` | `SELECT`, `INSERT`, `DELETE` | — | 8 | 0 |
| `dating_matches` | `SELECT`, `INSERT`, `UPDATE` | — | 15 | 0 |
| `dating_passes` | `DELETE` | — | 4 | 0 |
| `event_attendance_confirmations` | `SELECT` | — | 7 | 0 |
| `event_review_reports` | `SELECT` | — | 8 | 0 |
| `event_reviews` | `SELECT` | — | 19 | 0 |
| `friend_suggestion_dismissals` | `SELECT`, `INSERT`, `UPDATE` | — | 12 | 0 |
| `geofences` | `INSERT`, `UPDATE` | — | 16 | 0 |
| `gift_catalog` | `SELECT` | — | 6 | 0 |
| `gifts` | `INSERT`, `UPDATE` | — | 16 | 0 |
| `nexa_place_external_refs` | `SELECT`, `INSERT` | — | 11 | 0 |
| `nexa_place_saves` | `SELECT`, `INSERT`, `DELETE` | — | 6 | 0 |
| `nexa_places` | `SELECT`, `INSERT`, `UPDATE` | — | 24 | 0 |
| `password_reset_rate_limits` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | — | 15 | 0 |
| `password_reset_requests` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | — | 33 | 0 |
| `personal_activity_notifications` | `SELECT`, `INSERT` | — | 16 | 0 |
| `pulse_check_ins` | — | — | 11 | 0 |
| `pulse_place_trends` | `INSERT`, `UPDATE` | — | 24 | 0 |
| `refresh_tokens` | — | `SELECT`, `INSERT`, `UPDATE` | 0 | 11 |
| `social_links` | `INSERT`, `UPDATE`, `DELETE` | — | 16 | 0 |
| `stories` | `SELECT`, `INSERT`, `UPDATE` | — | 60 | 0 |
| `story_reactions` | `SELECT`, `INSERT`, `UPDATE` | — | 12 | 0 |
| `story_views` | `SELECT`, `INSERT` | — | 6 | 0 |
| `user_achievements` | `INSERT` | — | 4 | 0 |
| `user_gamification` | `INSERT`, `UPDATE` | — | 16 | 0 |
| `user_id_verifications` | — | `SELECT`, `INSERT`, `UPDATE` | 0 | 22 |
| `user_strikes` | `INSERT` | — | 5 | 0 |
| `users` | — | `SELECT`, `INSERT`, `UPDATE` | 0 | 47 |
| `waves` | `INSERT`, `UPDATE` | — | 14 | 0 |
| `xp_events` | `SELECT`, `INSERT` | — | 12 | 0 |

Add the missing extension-schema and analytics-sequence USAGE to the review. Stage the `0077` upgrade, worker grant setup, and worker enablement as distinct checkpoints. The isolated CI rehearsal established dependency ordering and recovery. The managed target still requires the protected export and restore proof before write authorization.

## STG-04J-C5 protected staging logical archive capture — 2026-12-03

[#1228](https://github.com/ValentinGanchevA1/general/pull/1228) at `224c7f4ecad1bf398c0762d69990c9ddfa14dee4` contains the [operator archive helper](https://github.com/ValentinGanchevA1/general/blob/224c7f4ecad1bf398c0762d69990c9ddfa14dee4/apps/backend/scripts/staging-logical-archive.cjs). All four workflows passed. The [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47145808320/job/144393378956) passed all four archive guard tests, 86 Jest tests, and restore and replay after 0077. The guard tests exercised the independently pinned 72-file manifest and the mocked read-only source checks. The disposable backup replay uses its own CI harness.

For an approved WSL or Linux runner with backend dependencies installed, PostgreSQL 17 client tools and a private output directory, inject the exact staging credential through the approved secret store as `NEXUS_STAGING_DATABASE_URL`. Supply the downloaded Supabase server CA by absolute path in `NEXUS_STAGING_TLS_CA_FILE`. The staging URL uses port 5432, database `postgres`, and the project's direct or session pooler identity. Enter connection material privately. [Supabase SSL setup](https://supabase.com/docs/guides/database/psql)

Run from the root of the candidate checkout. Set `NEXUS_PRIVATE_EVIDENCE_DIR` to an existing absolute private directory outside the repository.

```bash
node apps/backend/scripts/staging-migration-manifest.cjs 224c7f4ecad1bf398c0762d69990c9ddfa14dee4 \
  > "$NEXUS_PRIVATE_EVIDENCE_DIR/staging-manifest.json" &&
node apps/backend/scripts/staging-logical-archive.cjs \
  "$NEXUS_PRIVATE_EVIDENCE_DIR/staging-manifest.json" "$NEXUS_PRIVATE_EVIDENCE_DIR"
```

The helper verifies the pinned manifest, host and certificate, login and effective role, the 71 tracker names in order and the absence of the outbox. The archive uses the same exported PostgreSQL snapshot as the catalog and tracker checks. It writes one custom-format `public` archive and an evidence JSON with SHA-256, tracker and aggregate Auth and Storage counts. The archive scope is application schema and data. Role provisioning and provider-managed schemas and objects remain separate recovery inputs. Keep the archive and detailed evidence in the approved private location. Record the digest and isolated restore result in this package.

**Decision. The archive procedure is ready for an approved runner.** The current environment does not have the protected PostgreSQL connection or an authorized archive. Managed capture and restore, application runtime login and host-verified TLS, and owner execution approval remain open. STG-05 remains blocked.


## STG-04J-C2 priority gate reconciliation — 2026-12-03

Candidate [#1228](https://github.com/ValentinGanchevA1/general/pull/1228) head `224c7f4ecad1bf398c0762d69990c9ddfa14dee4`; CI merge checkout `f1a902fe54accf210ba9f74dd2397e94bf6e76d5`. This is a scoped evidence update, not execution approval.

| Priority | Disposition | Evidence / remaining acceptance |
| --- | --- | --- |
| P0 sensitive runtime column ACL | PASS, disposable scope | Source-to-column review above; latest rehearsal reports 1,503 column checks and 34 negative SQL checks. Managed effective ACL, dedicated login and moderation/cleanup role provisioning are not approved or verified. |
| P0 full transaction rollback | PASS, disposable scope | Latest job explicitly reports accountTransactionRollbackVerified, intermediateQueueRollbackVerified, committedCleanupJobVerified and all seven outbox recovery markers. Upgrade rollback and post-commit restore/replay passed independently. |
| P1 passwordless recent authentication | PASS, disposable challenge scope | Earlier detailed challenge evidence includes expiry, cooldown, issuance/attempt limits, account and epoch binding, concurrent single consumption, replay rejection and delivery failure. Latest regression passed; actual provider delivery and mobile step-up UX still need acceptance. |
| P1 multi-node Redis session revocation | OPEN | Two-node block eviction, missed eviction with denied rejoin, location recipient filtering and shutdown with Redis offline passed. These tests are not credential-epoch/session revocation tests. |
| Final gate | OPEN / NO-GO | Four workflows passed; 86 Jest tests in six suites; Sonar PR report passed with six new findings and zero hotspots. Latest individual finding disposition and credential-epoch WebSocket acceptance remain open. |

### P1 source review: WebSocket credential epoch

At the pinned head, [HTTP JwtStrategy](https://github.com/ValentinGanchevA1/general/blob/224c7f4ecad1bf398c0762d69990c9ddfa14dee4/apps/backend/src/modules/auth/jwt.strategy.ts) calls the shared `parseAccessTokenEpoch` and `assertCurrentAccessTokenEpoch` helpers. In contrast, [WsJwtGuard](https://github.com/ValentinGanchevA1/general/blob/224c7f4ecad1bf398c0762d69990c9ddfa14dee4/apps/backend/src/realtime/ws-jwt.guard.ts) verifies signature and adult eligibility but does not check the epoch. [RealtimeGateway](https://github.com/ValentinGanchevA1/general/blob/224c7f4ecad1bf398c0762d69990c9ddfa14dee4/apps/backend/src/realtime/realtime.gateway.ts) similarly checks signature on connection and its periodic sweep checks adult eligibility only when that gate is enabled. The [two-node test](https://github.com/ValentinGanchevA1/general/blob/224c7f4ecad1bf398c0762d69990c9ddfa14dee4/apps/backend/src/realtime/realtime.gateway.socket-integration.spec.ts) exercises block/room revocation with fixture-controlled authorization, not session epoch changes. This is a source-confirmed missing check, not an observed exploitation or a completed runtime failure reproduction.

Required follow-up on an isolated implementation branch: reuse shared epoch validation at handshake and inbound authorization; retain verified per-socket epoch and expiry; provide bounded, fail-closed eviction of idle sockets independently of the age gate, including Redis invalidation failure and recovery. Confirm policy for single-session logout versus account-wide password reset/deletion. Exercise old-token reconnect and inbound denial, idle outbound delivery after revocation, unaffected current-epoch sessions, database failure, missed Redis invalidation and recovery across two nodes. Do not equate room eviction with session revocation. No remote writes or changes to the immutable 72-file migration manifest are authorized.

### Current evidence links

- [Disposable role rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47145808320/job/144393378956), [offline isolation](https://github.com/ValentinGanchevA1/general/actions/runs/47145808083), [Render supply-chain regression](https://github.com/ValentinGanchevA1/general/actions/runs/47145807983), [Web Preview CI](https://github.com/ValentinGanchevA1/general/actions/runs/47145808437).
- [Latest Sonar PR report](https://github.com/ValentinGanchevA1/general/pull/1228#issuecomment-7384193875) at 16:03:50Z: Quality Gate PASS, six new findings, zero hotspots. Individual findings not independently classified at this head.
- Independent 72-file manifest: SHA-256 `20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a`.
- [Alternative consolidated candidate #1231](https://github.com/ValentinGanchevA1/general/pull/1231) has a separate failed Sonar gate (security B, reliability D). Do not combine its acceptance with #1228.

**Decision: C2 overall OPEN; STG-05 NO-GO.** No merge, deployment, provider role activation, migration execution, secrets or remote SQL changes. C3–C6 and managed target acceptance remain separate gates.

## C2 evidence supersession — 2026-12-03

Last fully passing candidate: `c2a164622373fb58a63262f248437898c8953d5e`, [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47153103653/job/144419680093). Four workflows passed; 118 Jest tests, 1,503 column checks, 34 negative SQL checks, account and intermediate queue rollback and committed cleanup recovery. The realtime namespace now checks credential epoch before handshake ACK and inbound events, and performs bounded idle eviction independent of the age gate. Two Redis-adapter nodes exercised stale reconnect, inbound denial, missed signal fallback, renewed/unaffected sockets and database failure. The two-node test uses a shared mocked database map; restricted PostgreSQL epoch change is separately tested.

Subsequent candidate `b0856960610ce3fea20c6b7cefaa9f6cfb610428` adds post-commit password reset/deletion revocation hints with database revalidation; 3/4 workflows passed. [Rehearsal failed](https://github.com/ValentinGanchevA1/general/actions/runs/47154758880/job/144425614917) on TS2322 in realtime-emitter.service.ts before the restricted HTTP/socket suite could run. Corrected shared inter-server event typing in [1a8cd707](https://github.com/ValentinGanchevA1/general/commit/1a8cd7077fc5cbe8126993af0cb636b3e35f964a); [new rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47155871004) pending at capture. Do not promote historical PASS to this head.

[Latest Sonar PR report](https://github.com/ValentinGanchevA1/general/pull/1228#issuecomment-7385487704): PASS, six new findings, zero hotspots, zero reported new-code coverage; exact analysis SHA and individual dispositions not established. DeepScan success on b085696.

Remaining: verify corrected head and post-commit hint tests; audit separate /admin namespace epoch/expiry and idle eviction; verify client refresh/reconnect behavior after server disconnect. Ordinary logout semantics unchanged. Provider/mobile recent-auth acceptance, managed staging ACL/login/TLS, protected archive/restore and C3–C6 remain open. No merge, deployment, provider activation or remote SQL writes authorized. C2 OPEN; STG-05 NO-GO.

## C2 admin namespace hardening — 2026-12-03

The corrected realtime emitter candidate `1a8cd7077fc5cbe8126993af0cb636b3e35f964a` passed all four workflows. [Disposable job](https://github.com/ValentinGanchevA1/general/actions/runs/47155871004/job/144429599829): 142 Jest tests across 12 suites (13+11+118), 1,503 column checks, 34 negative SQL checks, account and intermediate queue rollback, committed cleanup recovery and migration restore/replay verified. Password reset and notifier regressions passed. This supersedes the earlier TS2322 failure.

New [admin hardening candidate](https://github.com/ValentinGanchevA1/general/commit/451d43f03b3760ff3fc604e722cbc3f3b96ef82d) installs pre-ACK JWT expiry/allowlist/epoch verification, post-commit Redis hint and local bounded sweep (10s interval, 2s watchdog), revalidation of administrator membership, fail-closed database handling, lifecycle cleanup, and targeted unit regressions included in disposable CI. No migration changes. New candidate CI and real admin multi-node wire acceptance are not yet established. Periodic eviction is bounded, not instant; client refresh/reconnect behavior remains open. Sonar finding classification, provider/mobile and managed staging evidence remain open. C2 OPEN; STG-05 NO-GO. No merge, deploy, remote SQL or provider changes authorized.

## C2 admin cluster and client reconnect — 2026-12-03

Verified candidate `451d43f03b3760ff3fc604e722cbc3f3b96ef82d`: all four workflows PASS; [disposable rehearsal job](https://github.com/ValentinGanchevA1/general/actions/runs/47160623607/job/144446741439) records 159 Jest tests in 13 suites (13+11+135), including 17 admin unit cases, 1,503 column checks, 34 negative SQL checks, account and intermediate queue rollback, committed cleanup and migration restore/replay. This is the latest fully verified baseline at capture.

New [candidate 3002c59](https://github.com/ValentinGanchevA1/general/commit/3002c59e6f59124c73fdfb6122ad57539102930f) adds real two-node NestJS/Socket.IO Redis integration with signed JWTs, stale reconnect denial, preserved renewed/unaffected sessions, cross-node event delivery, dropped Redis subscriber and explicit DB sweep fallback. Database epoch state is fixture-controlled, not a managed PostgreSQL cluster. Admin frontend now shares HTTP single-flight refresh, reacts to auth changes and reconnects with fresh credentials; in-flight refresh does not restore an old logged-out session. New candidate CI and browser/client acceptance are pending; no claim of automatic periodic fallback timing from the explicit sweep test. No migration changes or remote execution authorization. C2 OPEN; STG-05 NO-GO.

## C2 CI regression and Sonar disposition — 2026-12-03

Candidate 3002c59 failed disposable CI at TS2345 in the new admin integration test; existing restricted HTTP (13) and realtime wire (11) cases passed. [Failed job](https://github.com/ValentinGanchevA1/general/actions/runs/47161923243/job/144451481227). Latest fully passing baseline remains 451d43f (159 Jest, 4/4 workflows).

[Candidate ac4041e](https://github.com/ValentinGanchevA1/general/commit/ac4041e02c75f209eb761910ee918dc9f5f6b80e) explicitly types the fixture epoch map and replaces the manual sweep with an automatic timed fallback assertion (12.5s test budget). New CI pending. Admin browser reconnect regression tests remain open.

Owner-supplied Sonar PR issue inventory: 11 maintainability findings (4 High duplicated literals in 0077; 7 Low: four globalThis hook findings, one API-client globalThis, one empty fixture class, one String.raw escape). Candidate addresses seven Low findings in source; Sonar reanalysis pending. Preserve the pinned 0077 blob and 72-file manifest: four SQL findings require separate documented disposition, not suppression or silent rewrite. Three analysis warnings and zero reported new-code coverage require review. [Sonar PR report](https://github.com/ValentinGanchevA1/general/pull/1228#issuecomment-7386475372) PASS, zero hotspots. The supplied inventory does not establish an independent security audit. C2 OPEN; STG-05 NO-GO. No merge/deploy/remote SQL authorization.

## C2 exact-head acceptance — 2026-12-03

Candidate `b38695fcfae1c33862f3c35fe83f0de28c15963a`: all four workflows passed ([isolation](https://github.com/ValentinGanchevA1/general/actions/runs/47167688631), [build](https://github.com/ValentinGanchevA1/general/actions/runs/47167688736), [web](https://github.com/ValentinGanchevA1/general/actions/runs/47167688680), [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47167688683/job/144472177421)). Logs confirm pgpass escaping regression, 160/160 Jest (13+12+135 across 14 suites), including admin unit and real Socket.IO integration suites, 1,503 column checks, 34 negative SQL checks, transactional rollback, durable cleanup, disposable upgrade/restore/replay. Exact-head SonarCloud and SonarCloud Code Analysis checks succeeded; Socket Security checks succeeded; Supabase Preview skipped. Individual Sonar dispositions and coverage not independently verified. Admin gateway implementation inspected: JWT/expiry/allowlist/epoch handshake, Redis revocation hints, 10s sweep and 2s watchdog, fail-closed DB handling and lifecycle cleanup. Periodic revocation is not instantaneous; broadcast path does not independently revalidate each recipient. Browser reconnect, managed staging and provider/mobile acceptance remain open. No new code changes required to resolve the previously observed CI failures. C2 OPEN / STG-05 NO-GO. No merge, deployment, provider activation or remote SQL changes authorized.

## C2 recipient authorization and browser CI — 2026-12-03

Candidate `214b407fc58a36fa3ade9eeebc41d737bb7e660c` builds on verified b38695fc (160 Jest, 4/4 workflows). Commit 7c3236e adds the existing seven-case Chrome admin browser reconnect regression to Web Preview CI and admin path triggers. Current candidate replaces global admin room broadcast with per-node local delivery after fresh batched database epoch, expiry and allowlist validation, using a distinct Redis inter-server event. Fail closed on DB error, 2s watchdog, maximum eight concurrent delivery checks per node; overload disconnects local admin sockets. Unit regressions cover stale vs renewed, DB error, expired/non-room and late query completion; two-node wire test checks broadcast before revocation hint. No claim of passing new CI yet. This narrows but cannot eliminate the DB-check-to-network-send race; lost Redis events may require cache refresh/reconnect. Sonar PR report 7387289493: seven new findings, zero hotspots, zero new-code coverage; exact analysis SHA and individual issue inventory unverified. Preserve migration bytes; coverage import review remains open. Managed staging, provider/mobile and C3–C6 remain open. C2 OPEN / STG-05 NO-GO. No merge, deployment or remote SQL changes.

## C2 exact-head browser and recipient authorization acceptance — 2026-12-03

Verified `214b407fc58a36fa3ade9eeebc41d737bb7e660c`: 4/4 workflows PASS. [Browser job](https://github.com/ValentinGanchevA1/general/actions/runs/47199817437/job/144588015921) explicitly records seven of seven Chrome loopback scenarios PASS: server revocation/refresh/reconnect/cache invalidation, initial handshake recovery, logout and replacement-login races, failed refresh, repeated rejection without loop, cross-tab logout. [Disposable job](https://github.com/ValentinGanchevA1/general/actions/runs/47199817343/job/144588015523) records 163/163 Jest across 14 suites (13+12+138), including admin unit and real two-node Socket.IO wire suites, 1,503 column checks, 34 negatives, transactional rollback, durable cleanup, disposable migration restore/replay. No CI regression identified. Exact-head SonarCloud Code Analysis check 144588621128: Quality Gate PASS, seven new issues, zero accepted issues, zero hotspots, zero new-code duplication and 0.0% new-code coverage. Security code-scanning check reports no new alerts; dependency PR alert check skipped because no dependency changes. Individual Sonar annotations not accessible through connector (HTTP 400); public Sonar issue API unavailable. Repository .sonarcloud.properties declares automatic analysis, Jest config and inspected CI/rehearsal commands do not generate or import LCOV. Sonar documentation confirms automatic analysis cannot import coverage: https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/test-coverage/javascript-typescript-test-coverage . Recommended separate CI coverage artifact and controlled migration to CI-based Sonar analysis, not a simultaneous scanner run; provider setting/token not changed. No claim of 0% actual executed-code coverage or resolution of seven findings. Residual send race, Redis lost-update recovery, managed staging and provider/mobile acceptance remain open. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider changes.

## C2 independent LCOV pipeline — 2026-12-03

Candidate `cf32929538b008aa0385d649f949bd9595197947` adds independent security-coverage job to staging-role-rehearsal, with no external service credentials or DB services. Ten targeted security unit suites instrument nine named source files, generate lcov.info and coverage-summary.json, validate source allowlist, duplicate/incomplete records, DA/LF/LH counts and JSON totals, normalize SF paths to repository root, and record checkout SHA, PR head and LCOV SHA-256 in evidence.json. Validator has positive and negative Node tests. Upload uses existing pinned action, 14-day retention, missing files fail. [Coverage job](https://github.com/ValentinGanchevA1/general/actions/runs/47201225685/job/144593092405) is running at capture; no measured coverage or artifact acceptance claimed yet. Previous exact-head 214b407f baseline 4/4 workflows, 163 Jest and browser 7/7 remains historical evidence. Future Sonar CI-based analysis: download validated artifact for matching checkout, configure sonar.javascript.lcov.reportPaths=apps/backend/coverage/security/lcov.info, establish project-scoped token and trusted CI context, obtain explicit owner approval to disable automatic analysis before enabling scanner, verify import and distinguish targeted coverage from project-wide/new-code coverage. No scanner or Sonar provider settings changed. Seven prior findings remain unclassified. C2 OPEN / STG-05 NO-GO. No merge, deployment or remote SQL changes.

## C2 LCOV artifact acceptance — 2026-12-03

Exact head cf32929538b008aa0385d649f949bd9595197947: 4/4 workflows PASS; [coverage job](https://github.com/ValentinGanchevA1/general/actions/runs/47201225685/job/144593092405) 138/138 Jest, 10 suites, 2/2 validator tests. [Artifact 15773421249](https://github.com/ValentinGanchevA1/general/actions/runs/47201225685/artifacts/15773421249) downloaded and inspected; ZIP SHA256 matches API and upload log (4c1beadf69e10558756c746a82bbea150e0803b3ee23b5a1228bc2f8e8c1c3ed); LCOV SHA256 matches evidence.json (20b040675d275770a32d77f6c9f2ae5a68e2aeddb4b26be4e8ec550e6ebe0d9c). Three expected files present. Nine-file targeted unit baseline: lines 519/902 (57.54%), branches 214/447 (47.87%), functions 79/153 (51.63%), statements 575/1003 (57.33% by rounding; Jest displays 57.32%). Coverage gaps: realtime gateway 129/359 lines, 36/96 branches, 19/75 functions; users service 126/259, 94/247, 23/31; admin gateway 111/126, 44/59, 17/24; password reset 82/87, 15/20, 10/13. Other five files have 100% measured lines/functions; notifier has no instrumented branches. Prioritize realtime subject revalidation, room authorization and location privacy; users profile update and visibility protections; admin middleware callbacks, remote hints, overlap/overload and fanout failure; password-reset poll lifecycle and failure paths. These are unit gaps, not proof of vulnerability or absence of separate integration coverage.

New head 7dfdc1826c919c7c93c9ae9d5ea6f2af0a0e56ea changes checkout evidence to GITHUB_SHA. [Coverage job](https://github.com/ValentinGanchevA1/general/actions/runs/47201588622/job/144594418956) PASS, 138 Jest and 2 validator tests, same exact LCOV digest and 519/902 lines. [Artifact 15771163613](https://github.com/ValentinGanchevA1/general/actions/runs/47201588622/artifacts/15771163613) confirmed available by API; ZIP not separately inspected at capture. Three workflows PASS; disposable workflow still running at capture, so no complete latest-head acceptance yet. No LCOV regression observed. GITHUB_SHA is workflow checkout metadata, not independent git verification; keep PR head and checkout SHA distinct. Validator currently reconciles line totals only; branch/function totals read from downloaded Jest summary, not independently validated by CI. Sonar Automatic Analysis unchanged; individual findings and full-project coverage remain open. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider setting changes.

## C2 P0 coverage expansion — 2026-12-03

Verified prior head 7dfdc1826c919c7c93c9ae9d5ea6f2af0a0e56ea: 4/4 workflows PASS, targeted baseline 57.54% lines, 47.87% branches, 51.63% functions. New candidate `7cbf52c730932053aee2a2d02a95c580c3e97124` adds seven realtime unit regressions (subject hint stale/current and DB failure, conversation authorization and join race, event rollback failure, location start room denial, authorized DM recipient routing and failed authorization), eight profile privacy cases (blocked viewer, hidden fields, invalid/underage DOB, public visibility with null DOB, forced private visibility, atomic age predicate, invalid coordinates/distance). Extends LCOV validation to BRDA/BRF/BRH and FN/FNDA/FNF/FNH, per-file and aggregate JSON reconciliation, metric evidence and malformed-counter tests. Same nine-file instrumentation scope; no production implementation or migration changes. New CI pending at capture; measured improvement not yet established. Unit fixtures do not replace real integration or managed staging evidence. Sonar Automatic Analysis unchanged. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider setting changes.

## C2 P0 coverage expansion exact-head acceptance — 2026-12-03

Verified `7cbf52c730932053aee2a2d02a95c580c3e97124`: 4/4 workflows PASS, both rehearsal jobs PASS. [Coverage job](https://github.com/ValentinGanchevA1/general/actions/runs/47203007060/job/144599479892) reports 153/153 security unit tests, 10 suites, 3/3 validator tests. Nine-file unchanged scope: lines 633/902 (70.18%, +114, +12.64 percentage points), branches 261/447 (58.39%, +47, +10.52 pp), functions 89/153 (58.17%, +10, +6.54 pp). UsersService: lines 126→184/259, branches 94→123/247, functions 23→24/31. Realtime gateway: lines 129→185/359, branches 36→54/96, functions 19→28/75. Seven other files unchanged. LCOV V2 reconciles aggregate and per-file line/branch/function totals against Jest JSON; no validation or regression failures found. [Artifact 15773683135](https://github.com/ValentinGanchevA1/general/actions/runs/47203007060/artifacts/15773683135) confirmed available via API and CI upload log; archive digest 64d51659d80f84907638af717f5663620b83cb3252848a7e2a4cd915a3034b06; LCOV digest 2f61363dd1822b5726c602f4c2bc90eb333a1336045672f9b643e11e1b9218c7; checkout f4ab6fdbbcec701d653d6b7bbcee6945be254c1a. ZIP not independently unpacked in this iteration. [Disposable job](https://github.com/ValentinGanchevA1/general/actions/runs/47203007060/job/144599480315) confirms 178/178 Jest (13+12+153), 14 suites, browser 7/7, 1503 column checks, 34 negatives, rollback, durable cleanup, upgrade/restore/replay, unchanged 72-migration manifest SHA256 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a. Exact-head Sonar Quality Gate PASS, eight new issues (+1), zero hotspots and 0% reported new-code coverage; individual findings not classified, automatic analysis unchanged. Remaining targeted gaps: realtime 174 lines, users 75, admin 15, password reset 5; coverage is not a security guarantee. No code fix required for passing CI. Managed staging, provider/mobile, individual Sonar dispositions and C3–C6 remain open. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider setting changes.

## C2 security coverage expansion phase 2 — 2026-12-03

Candidate `15378bd937c5ae30cb646440680340c800dfb7d6` adds 16 targeted regression cases in four existing suites (expected 169 security unit tests): five realtime outbound event authorization and location-revocation cases, four UsersService privacy/visibility cases, three admin overload/Redis/shutdown cases, and four password-reset outbox lifecycle/configuration/failure cases. No production source or migration edits; same nine-file coverage scope and LCOV Validator V2. Prior verified baseline 7cbf52c7: 4/4 workflows, 153 security unit tests, 178 disposable Jest, browser 7/7, lines 70.18%, branches 58.39%, functions 58.17%. New CI and coverage delta pending; do not claim new test PASS or measured improvement until exact-head logs and artifact are available. Sonar Automatic Analysis unchanged. Managed staging/provider/mobile acceptance and C3–C6 remain open. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider setting changes.

## C2 phase 2 security coverage acceptance — 2026-12-03

Exact head `15378bd937c5ae30cb646440680340c800dfb7d6`: independent [coverage job](https://github.com/ValentinGanchevA1/general/actions/runs/47204352766/job/144606645165) PASS, 169/169 security unit tests, 10 suites, 3/3 validator tests. Same nine-file scope: lines 687/902 (76.16%, +54, +5.99 pp), branches 292/447 (65.32%, +31, +6.94 pp), functions 101/153 (66.01%, +12, +7.84 pp), deltas calculated from unrounded counts against Phase 1. UsersService lines 184→213/259, branches 123→147/247, functions 24/31 unchanged; realtime lines 185→203/359, branches 54→56/96, functions 28→37/75; admin lines 111→114/126, branches 44→47/59, functions 17/24 unchanged; password reset lines 82→86/87, branches 15→17/20, functions 10→13/13. Other five files unchanged. [Artifact 15772853765](https://github.com/ValentinGanchevA1/general/actions/runs/47204352766/artifacts/15772853765) confirmed via API and CI upload log, 7718 bytes, archive SHA256 4ea65626642f4650a3a862f9f7cddbd4b17ee0d2ba8dab5be4e713cbc7555744, LCOV SHA256 50e5e6294453454a8e9344d601f6fae608db8e49362492a975f9ee0788a17899, checkout d4da17d7f9d77851f617985b1a31f699b9edaf7e. ZIP not independently unpacked. Three of four workflows PASS; [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47204352766/job/144606640630) remains in progress at capture, no final full-CI acceptance claimed. Exact-head Sonar Quality Gate PASS, eight new issues, zero accepted issues/hotspots, 0% reported new-code coverage and duplication. Individual findings remain unclassified; Sonar Automatic Analysis unchanged. No observed unit/LCOV regression requiring code changes. Remaining uncovered target lines: realtime 156, users 46, admin 12, password reset 1. Coverage does not establish security completeness; mocked fanout failure does not establish network partition acceptance. Managed staging/provider/mobile acceptance and C3–C6 remain open. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider setting changes.

## C2 phase 3 presence and messaging privacy regression candidate — 2026-12-03

Final Phase 2 acceptance verified at 15378bd937c5ae30cb646440680340c800dfb7d6: 4/4 workflows PASS; [disposable rehearsal](https://github.com/ValentinGanchevA1/general/actions/runs/47204352766/job/144606640630) 194/194 Jest (13+12+169), 14 suites, browser 7/7, 1503 column checks, 34 negatives, rollback, committed cleanup and disposable restore/replay. Phase 2 LCOV baseline remains lines 687/902 (76.16%), branches 292/447 (65.32%), functions 101/153 (66.01%). New candidate `1f9e8f5ea2ab9e20ee288209e09ede57f9ba8d88` adds twelve realtime tests in existing suite: friend online opt-out, failed privacy lookup, authorized friend routing, approximate presence cell deltas and old-room cleanup, heartbeat failure, unauthorized chat send, fresh chat recipient routing, failed chat authorization, authorized offline recipient filtering, offline authorization/cluster lookup failure, multi-socket/unknown cluster disconnect, last-socket cleanup without unannounced friend presence. Expected 181 security unit tests; same nine source files and LCOV Validator V2. No production implementation edits. Tests use synthetic fixtures and do not establish end-to-end privacy under concurrent membership changes or network partitions. In particular existing offline presence announcement and authorization-to-delivery race require separate policy review; no claim of full privacy assurance. New CI and coverage delta pending at capture. Sonar Automatic Analysis unchanged. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or provider setting changes.

## C2 Phase 3 compile regression and offline presence privacy fix — 2026-12-03

Candidate 1f9e8f5ea2ab9e20ee288209e09ede57f9ba8d88: 3/4 workflows PASS; disposable and coverage jobs FAIL because three chat fixtures omitted required ChatSendDto.clientMessageId (TS2345). No valid Phase 3 coverage report. [Failure log](https://github.com/ValentinGanchevA1/general/actions/runs/47209569704/job/144623019143). Corrected candidate `1f2aca975d3a8a8da3b6ccfddaae74b5d05a9dee` supplies required DTO field in all three fixtures and applies friendsSeeOnlineStatus to both online and offline announcements, not only online. Added two tests for opt-out before disconnect and permitted offline delivery. Expected 183 security unit tests; exact-head CI and coverage pending. Privacy policy decision: suppress both status transitions on opt-out or lookup error; existing client cache may retain earlier presence until refresh/TTL, and authorization-to-delivery race remains. Phase 2 verified baseline 76.16% lines, 65.32% branches, 66.01% functions; production guard change may alter branch denominator, compare exact counts as well as percentages. No migration changes. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or Sonar Automatic Analysis changes.

## C2 Phase 3 exact-head privacy acceptance — 2026-12-03

Verified candidate `1f2aca975d3a8a8da3b6ccfddaae74b5d05a9dee`: [coverage job](https://github.com/ValentinGanchevA1/general/actions/runs/47210595233/job/144626620830) PASS, 183/183 security unit tests, 10 suites, 3/3 LCOV validator tests. TS2345 fixture regression resolved; offline privacy opt-out regression tests PASS. Nine-file scope: lines 752/902 (83.37%, +65, +7.21 pp), branches 307/445 (68.99%, +15 covered, denominator -2, +3.66 pp), functions 112/153 (73.20%, +11, +7.19 pp), compared to Phase 2. All gains in realtime gateway (203→268/359 lines, 56/96→71/94 branches, 37→48/75 functions); other eight files unchanged. [Artifact 15776919486](https://github.com/ValentinGanchevA1/general/actions/runs/47210595233/artifacts/15776919486) confirmed available via API and CI upload log, 7739 bytes, archive SHA256 11800071cd88f963a190d6d0dc862d702d85a5aba6e0c1d8afafd2c0fefe77c0, LCOV SHA256 f150c0ee93bb5be141ddbecb00a7ceb7cf5c6988896c31bbbf2984ca94118342, checkout 34a77eb7999bbb9e1d5be63e8f76990dbd27b648. ZIP not independently unpacked. [Disposable job](https://github.com/ValentinGanchevA1/general/actions/runs/47210595233/job/144626620406) PASS: 208/208 Jest (13+12+183), 14 suites, browser 7/7, 1503 column checks, 34 negatives, rollback, durable cleanup, restore/replay, unchanged 72-migration manifest SHA256 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a. 3/4 workflows PASS at capture; Render build still pending. Exact-head Sonar Quality Gate PASS, eight new issues, zero hotspots, zero reported coverage; individual findings unresolved.

Privacy cache audit: FriendsService REST returns online:null on opt-out; mobile friendsSlice accepts boolean WS updates and checked useSocket lifecycle does not invalidate presence on disconnect; web realtime forwards presence events to application handler. Additional fail-open finding: FriendsService.friendsSeeOnlineStatus returns rows[0]?.allowed !== false, permitting missing/deleted subject; proposed strict === true and regression tests (not implemented in this iteration). Proposed neutral privacy invalidation after committed preference change, never fake offline or include last-seen timestamp; clear presence to null, reconcile via authorized REST; protect against stale WS/HTTP responses using revision/generation and bound stale cache by reconnect, foreground and TTL. Requires mobile/web contract and race tests; no claim implemented or full privacy assurance. Remaining authorization-to-delivery race and managed staging/provider/mobile acceptance remain open. No further code fix needed for passing unit/LCOV/disposable jobs. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or Sonar Automatic Analysis changes.

## C2 exact-head acceptance refresh — 2026-12-04 EET

Verified #1228 head 3cabfbcfb33ad1ebbb073ac004f248710266eed6: four observed workflows PASS (47214459576, 47214459655, 47214459697, 47214459651). [Disposable job 144640163139](https://github.com/ValentinGanchevA1/general/actions/runs/47214459576/job/144640163139): 254/254 Jest across 17 suites (13 HTTP/stories, 12 sockets, 23 friends backend, 187 security unit, 19 mobile friends); 1503 column checks, 34 negative SQL checks, all seven application outbox markers and full/intermediate rollback and committed cleanup markers true. Independent 72-file manifest unchanged, checkout 3e1649d38151d98762a441f8707ca328d7478876, SHA256 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a. Upgrade rehearsal confirms 71-to-72 migration, DDL/tracker rollback, preservation of preexisting account, retry/rerun and post-commit restore/replay. All disposable only.

Source inspection at exact head confirms shared deletion API type and six email challenge scenarios (verified email HTTP deletion, expiry/cooldown/window, account/challenge/epoch mismatch, five invalid attempts, independent Redis concurrent consumption/replay, simulated delivery rejection) in passing HTTP suite. Friends privacy missing subject now fails closed; mobile presence generation invalidates stale REST responses and boolean WS hints; web PresenceRequestGate present. No claim of production provider/device acceptance or complete network-partition assurance.

[Coverage job 144640163363](https://github.com/ValentinGanchevA1/general/actions/runs/47214459576/job/144640163363): 187/187 security unit tests repeated separately, not added to distinct rehearsal total. Nine-file LCOV scope lines 753/903 (83.39%), branches 308/446 (69.06%), functions 112/153 (73.20%). Artifact 15778967034 upload confirmed, LCOV digest 8137d4a362e51954eafa55f69f028d6cf20e59565571ad7b90db689abd08e6a6; archive not independently unpacked. Latest Sonar comment 22:12:32Z PASS, nine new issues not classified, zero hotspots, zero reported coverage and duplication. Independent LCOV is not Sonar ingestion or whole-repository coverage.

Remaining: verify mobile account deletion step-up UI and real mail delivery, operational scheduler/provider isolation, durable rate-limit resilience, actual distributed deployment behavior, Sonar findings and C3-C6 operator/provider/recovery/approval gates. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL, real email or provider changes in this audit.

## Presence privacy cross-platform publisher — 2026-12-03

Verified prior head 3cabfbcfb33ad1ebbb073ac004f248710266eed6: 4/4 workflows PASS, existing mobile/web generation fences, neutral cache clearing and visibility reconciliation. New candidate `d9308367608867247419a110ab372af6f180ab51` adds typed friend:presence:invalidated event, injectable post-update notifier, UsersService successful UPDATE RETURNING guard, live unblocked friendship recipient selection independent of the presence preference, gateway delivery, mobile and web subscribers using existing cache fences, and two backend regression cases. No migration. New exact-head CI pending; no claim of passing new tests. Delivery is best effort via existing Socket.IO adapter, not durable or atomic across DB and transport. Legacy clients may ignore the new event. Foreground/TTL reconciliation mitigates missed hints; actual device and cross-node delivery acceptance remain open. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or Sonar Automatic Analysis changes.

## Presence privacy publisher acceptance and Redis wire candidate — 2026-12-03

Exact head d9308367608867247419a110ab372af6f180ab51: 4/4 workflows PASS, [coverage](https://github.com/ValentinGanchevA1/general/actions/runs/47215723395/job/144644593993) 189/189 unit tests, 10 suites, validator 3/3. Nine-file scope: lines 768/919 (83.57%), branches 315/453 (69.54%), functions 113/155 (72.90%); Phase 3 deltas +0.20/+0.55/-0.30 pp, denominators changed. Artifact 15778178382 available, archive SHA256 7c9935108238347c69134020ff46bdb8d0e6c84d8d27d16cb10164660b72464f; LCOV SHA256 342b06abb6de8f0c92d71172cda6a1d21b6ed72c394d4c2aa87c55c64b5d031d. ZIP not independently unpacked. [Disposable job](https://github.com/ValentinGanchevA1/general/actions/runs/47215723395/job/144644595003) PASS: backend 237/237 (13+12+23+189), mobile 19/19, browser 7/7, 1503 column checks, 34 negatives, rollback and durable cleanup verified. Parallel head 2e7a348490c6a644312ce679667a6b911a9e9d35 replaces UPDATE RETURNING driver tuple with CTE SELECT and requires matching live row, removes subject from invalidation event (zero payload), adds disposable DB post-commit and recipient tests, coalesces mobile refresh. Reconciled candidate `74d44066cfc3ad451d182074eeb27ff559eb6f78` adds real two-node Redis Socket.IO wire scenario for payload-free local/remote authorized delivery, revoked and unrelated recipient suppression, lookup failure. Database authorization is mocked in wire test; separate disposable PostgreSQL suite covers actual SQL. New head CI pending, no PASS claimed. No merge, deployment, remote SQL or Sonar Automatic Analysis changes. C2 OPEN / STG-05 NO-GO.

## Cross-platform presence privacy exact-head acceptance — 2026-12-03

Verified `74d44066cfc3ad451d182074eeb27ff559eb6f78`: 4/4 workflows PASS, both rehearsal jobs PASS. [Disposable job](https://github.com/ValentinGanchevA1/general/actions/runs/47216354303/job/144646785024) confirms 240/240 backend Jest (13 HTTP/SQL + 13 socket + 25 friends + 189 targeted unit), 16 suites, mobile friends 19/19, browser 7/7, 1503 column checks, 34 negatives, rollback/durable cleanup, migration restore/replay and unchanged 72-migration manifest SHA256 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a. Socket and friends PostgreSQL suites PASS with disposable flags enabled and zero skipped in reported totals; includes payload-free two-node Redis delivery, excluded/revoked recipient and lookup failure, live-row post-commit update and neutral invalidation eligibility. Individual integration test names not printed in CI summary. Mobile stale-response/account-switch cases explicitly PASS. [Web job](https://github.com/ValentinGanchevA1/general/actions/runs/47216354432/job/144646784496) PASS, presence cache contract 2/2 (late response fence, null invalidation), typecheck/build workflow green. [Coverage job](https://github.com/ValentinGanchevA1/general/actions/runs/47216354303/job/144646784325) 189/189 unit, 10 suites, validator 3/3; nine-file scope lines 769/920 (83.59%, +0.02 pp), branches 315/453 (69.54%, unchanged), functions 114/156 (73.08%, +0.17 pp from exact counts) versus d9308367. UsersService +1 covered and total line/function, other eight files unchanged. [Artifact 15778253982](https://github.com/ValentinGanchevA1/general/actions/runs/47216354303/artifacts/15778253982) available 7867 bytes, archive SHA256 c5dbb6eba165a12e7744ccece1338ea7d3f5c385262f6ba54e9e74c68f87d876, LCOV SHA256 9f9b1efee90d2694ef44775853c1ca102de1a1ece28beea6d203a91221a5b7fc, checkout 4623318ce609b36c4cb99df17c448013365004b6. ZIP not independently unpacked. Sonar Quality Gate PASS, 9 new issues, 0 accepted, 0 hotspots, 0% new-code coverage and duplication, individual issues unclassified; Socket Security checks PASS; Supabase Preview skipped. No regression requiring code changes found. Real Redis transport uses mocked recipient lookup, separate actual disposable PostgreSQL tests validate SQL; not a combined managed environment or physical device acceptance. Invalidation best effort, no guarantee under partition; legacy clients and residual authorization-to-delivery race remain. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or Sonar Automatic Analysis changes.

## Browser missed-hint acceptance — 2026-12-03

Exact head `ee4a3925d2504e33d94ba79ab9c0847c7fc5165b` 4/4 workflows PASS. [Browser CI](https://github.com/ValentinGanchevA1/general/actions/runs/47217696084/job/144651439913) explicitly confirms missed-hint reconciliation, stale boolean rejection and fresh REST authorization; web contract 2/2, admin browser 7/7. [Disposable CI](https://github.com/ValentinGanchevA1/general/actions/runs/47217696397/job/144651441286) backend 242/242 (13+15+25+189), mobile 19/19, 1503 column checks, 34 negatives. [Coverage](https://github.com/ValentinGanchevA1/general/actions/runs/47217696397/job/144651440815) 189/189 unit, validator 3/3, unchanged nine-file LCOV 769/920 lines, 315/453 branches, 114/156 functions (83.59/69.54/73.08%), SHA256 9f9b1efee90d2694ef44775853c1ca102de1a1ece28beea6d203a91221a5b7fc. Sonar gate PASS, [9 new findings](https://sonarcloud.io/project/issues?id=ValentinGanchevA1_general&pullRequest=1228&issueStatuses=OPEN,CONFIRMED&sinceLeakPeriod=true), 0 hotspots; individual rule IDs and locations unavailable via retrieved check summary, not classified or fixed. Socket Security PASS; Supabase Preview skipped. Browser models missed hint, not actual Redis partition; physical Android and managed staging evidence remain open. Distributed fencing design proposal only. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or Sonar settings changes.

## Sonar maintainability remediation and proposed migration exceptions — 2026-12-04

Owner-supplied Sonar listing for #1228 identifies nine maintainability findings: five High, four Low. Candidate `a3c87ab582dc834230d93900a08cd2839782054d` addresses the five editable-source findings (LCOV validator complexity 64 versus threshold 15; admin fixture globalThis; verification hook optional chaining and redundant typeof check; web interval globalThis), adds two validator regression tests, and preserves presence lease baseline 80e7d0c13bfc314906dec1528ae62802feda9f0b (4/4 CI PASS). New candidate CI/Sonar disposition pending; no claim that findings are closed.

Four proposed accepted exceptions, **not yet accepted in Sonar**: apps/backend/migrations/0077_account_cleanup_outbox.sql L5 duplicate literals 3, 3, 7 and 5 occurrences respectively (High maintainability, design; 4 minutes each). Preserve exact migration blob `a9163f2746ada5664663c5a6939e4d1efd53031f` to retain reviewed historical migration integrity and rollback/restore/replay evidence. No demonstrated security vulnerability in these four findings. Owner review/explicit disposition required; future functional changes should use a separately reviewed forward migration. Do not edit historical SQL or suppress the analyzer globally. Manifest baseline SHA256 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a; new candidate CI must independently confirm manifest. [Sonar findings](https://sonarcloud.io/project/issues?id=ValentinGanchevA1_general&pullRequest=1228&issueStatuses=OPEN,CONFIRMED&sinceLeakPeriod=true). C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or Sonar Automatic Analysis changes.

## Sonar source remediation exact-head acceptance — 2026-12-04

Verified candidate `a3c87ab582dc834230d93900a08cd2839782054d`: security coverage and disposable roles PASS, web/build/isolation PASS. [Validator job](https://github.com/ValentinGanchevA1/general/actions/runs/47219526615/job/144657779697) 5/5 validator tests, 189/189 security units, 10 suites; unchanged nine-file coverage 769/920 lines (83.59%), 315/453 branches (69.54%), 114/156 functions (73.08%). Identical normalized LCOV SHA256 9f9b1efee90d2694ef44775853c1ca102de1a1ece28beea6d203a91221a5b7fc; checkout 5e7b7de606dda85ad5b6e62cd5ed712aa3db390e. Artifact 15782025919 available, 7866 bytes, archive SHA256 b09ec4cebcbdabfbdb140cd35e56a034d563b8e05c6f9698bf6f33614ddbafaf; ZIP not independently unpacked. [Disposable job](https://github.com/ValentinGanchevA1/general/actions/runs/47219526615/job/144657779154) 242/242 backend (13+15+25+189), 21/21 mobile, admin browser 7/7, 1503 column checks, 34 negatives, rollback and committed cleanup, restore/replay PASS. Independent 72-migration manifest SHA256 unchanged: 20de67e99801d0e95091eb704555238d16ae5a10279d121cb36ed0a88a1d9f2a; migration 0077 blob a9163f2746ada5664663c5a6939e4d1efd53031f unchanged. Sonar check 144658633119 exact head completed, Quality Gate PASS but 9 new issues / 9 annotations, 0 accepted, 0 hotspots, 0% new-code coverage and duplication. Expected reduction to 4 NOT observed; annotation endpoint denied by connector, current identities unknown. Prior five source remediations are committed and tests green, not confirmed closed by Sonar. Four migration findings remain proposed exceptions only; no Sonar status changes. Request refreshed issue listing to distinguish surviving/new findings; do not modify migration or guess. C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or Sonar Automatic Analysis changes.

## Sonar remediation phase 2 — 2026-12-04

Owner-supplied refreshed Sonar listing (new analysis in progress at capture) reports 9 open/confirmed new-code findings and 30 minutes debt versus prior 81 minutes. Prior five source findings no longer appear in this listing; five replacement findings concern presence lease code. Four unchanged proposed migration exceptions: AaI6v8_vvTB4YQCEAPkm, AaI6v8_vvTB4YQCEAPkn, AaI6weuBHzQSomk-1kql, AaI6weuBHzQSomk-1kqm. No actual Sonar acceptance performed.

Candidate `91b72df5f0fee4a1292ad5167bb07a0adc7d4703` reconciled on df21e15b1fa3219aba4805218f75b3364d222349, addresses web cognitive complexity 17 (AaI-DTJ4Df-IYf8BYSeK) via applyConnectionsSnapshot extraction, mobile duplicate shared imports (AaI-DS-IDf-IYf8BYSeG), and three web globalThis findings (AaI-DTJ4Df-IYf8BYSeH, AaI-DTJ4Df-IYf8BYSeI, AaI-DTJ4Df-IYf8BYSeJ). Existing request-generation/account/lease checks retained; exact-head CI and Sonar closure pending. Migration 0077 blob `a9163f2746ada5664663c5a6939e4d1efd53031f` unchanged; no migration edits. [Current Sonar issues](https://sonarcloud.io/project/issues?id=ValentinGanchevA1_general&pullRequest=1228&issueStatuses=OPEN,CONFIRMED&sinceLeakPeriod=true). C2 OPEN / STG-05 NO-GO. No merge, deployment, remote SQL or Sonar Automatic Analysis changes.
