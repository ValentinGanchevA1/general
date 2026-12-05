# NEXUS Phase VII — Android signing isolation

Status: #1255 merged; credential-free PR and integrated master builds passed on 2026-12-05. Production signing and publishing remain HOLD; STG-05 remains BLOCKED and production NO-GO. This follow-up is validation-only until independently approved.

## Evidence

- #1255 head `19ca6cda`: [credential-free Android job](https://github.com/ValentinGanchevA1/general/actions/runs/47543554650/job/145747000138), artifact 15942484543, package `com.g88.qa`.
- Integrated master `dbc3820b`: [credential-free Android job](https://github.com/ValentinGanchevA1/general/actions/runs/47546060539/job/145754824917), artifact 15944202955. Both jobs report the same repository debug certificate fingerprint. CI verification is not independent binary inspection or release authorization.
- #1247/#1248 integrated without overwriting the six canonical signing files. Reconcile the older #1243 branch-specific skip rather than restoring it.

## Policy

- Automatic master/Claude push and pull request Android Build compile release-mode JS with QA identity `com.g88.qa`, reserved invalid API hostname, placeholder Google configuration and repository debug certificate. No provider or signing secret expression. Artifacts are CI-only, never Play or public sideload releases.
- Signed APK and AAB are separate manual master workflows. Require `sign_release=true`, repository variable `NEXUS_ANDROID_SIGNING_ENABLED=true` and protected `android-release-signing` environment. No push or tag signing. Signing jobs have contents:read only, separate Gradle cache namespaces, checkout credentials not persisted, and signing-material cleanup.
- SIGN-01: owner supplies independently verified Play **upload** certificate SHA-256 as lowercase 64 hex in `NEXUS_ANDROID_UPLOAD_CERT_SHA256` in signing and Play publication environments. It is not the Play App Signing certificate. Missing, malformed, wrong or QA debug fingerprint fails closed. AAB verifier consumes all non-signature payload entries and requires one verified signer per entry matching the approved fingerprint, rejects unsigned additions, tampering, duplicate entries and missing signed base manifest. APK compares signer with both upload keystore and approved fingerprint, rejects debug certificate.
- SIGN-02: separate jobs require explicit publication input plus `NEXUS_ANDROID_PUBLISHING_ENABLED=true`, successful signing dependency and protected environment. GitHub publication alone receives contents:write (`android-github-publishing`). Play publication receives only contents:read and Play service account credential (`android-play-publishing`); signing job does not reference it. Download exact same-run artifact by ID and verify signed artifact SHA-256 before publication. Play job reverifies signer and runs production legal gate before upload. Build-only remains default. Missing Play credential fails publication rather than reporting success.
- SIGN-03: this document records integrated CI evidence and separate operational gates.

## Owner-controlled activation (not performed)

1. Keep both enablement variables unset or false. Configure all three environments with required reviewers, prevent self-review where supported, master-only restrictions and no administrative bypass where supported. YAML names alone do not prove protection. Verify branch/ruleset protection for master and sensitive workflow changes.
2. Scope upload-key/password and signing provider credentials to signing environment. Scope PLAY_SERVICE_ACCOUNT_JSON only to Play publication environment; remove unrestricted repository copies after reviewing other consumers. Confirm no signing credentials in publishing environments. Do not copy secret values into evidence.
3. Independently verify expected upload fingerprint from Play Console and configure protected environment variables. Do not substitute observed QA/debug or Play App Signing certificate. Confirm upload certificate SHA-256 before enabling either workflow. No signed dispatch authorized by this draft.
4. Only after owner approval enable signing for a build-only release. Keep publication disabled until separate review. Check artifact certificate, package, SHA-256, versionCode and exact source SHA. Publication remains independently opt-in and protected.
5. Existing manual provider canary / Worlds QA / privacy E2E workflows have distinct scope and must preserve isolation.

## Regression and acceptance

CI runs workflow policy tests and real disposable JDK-generated JAR signing fixtures, including unsigned, wrong fingerprint, multi-signer, tampered payload and unsigned additions. No release credential or network provider is required. Final signed AAB execution and settings verification remain owner-controlled gates. Verify actual binary archive independently and record artifact evidence; passing offline checks do not authorize deployment or publication.

## Follow-up exact-head review

Initial #1258 head `fbb303c55719583be52a444b022b90da4ea2c6ad`: 17 successful checks, two skipped (public-docs and Supabase Preview), SonarCloud QG PASS with zero new issues/hotspots; [focused CI](https://github.com/ValentinGanchevA1/general/actions/runs/47563991652/job/145811481310) 12/12 passed, [Backend](https://github.com/ValentinGanchevA1/general/actions/runs/47563991652/job/145811481501) 1057 passed / 31 skipped, [Mobile](https://github.com/ValentinGanchevA1/general/actions/runs/47563991652/job/145811481053) 787/787 passed. This evidence is for the initial head only.

Independent source review identified that the pinned [download-artifact implementation](https://github.com/actions/download-artifact/blob/37930b1c2abaa49bbe596cd826c3c89aef350131/src/download-artifact.ts) falls back to all-artifact download for empty IDs and uses parseInt for supplied IDs. Both publishing jobs now require one canonical positive decimal ID (at most 15 digits, below the JavaScript safe integer limit), a lowercase SHA-256 digest and an absent destination before download; downloaded payload must be a non-symlink file and match the digest. The policy suite executes both actual workflow Bash guards against missing, malformed, multiple and oversized IDs, missing/wrong hashes, pre-existing destination, tampered files and symlinks. A PR-only two-job regression uses inert expected and decoy artifacts to prove real same-run ID selection and SHA-256 rejection of changed bytes. No production environment or release credential is used. New-head evidence must be verified before acceptance.

The Java verifier's scope is JAR payload signature and pinned leaf identity, not complete Android bundle semantics. A real AAB structure/compatibility rehearsal and independently approved upload fingerprint remain separate gates. The PR SonarCloud report shows 0.0% new-code coverage; do not infer Java scanner coverage or line/branch coverage from a passing gate.

## Real Gradle-produced QA AAB compatibility rehearsal

Owner-authorized PR-only rehearsal added after `e0c6e502` (18 PASS / 2 skipped). It uses the existing QA application ID flag and release-mode `bundleRelease` with `API_HOST=android-ci.invalid`, placeholder provider config and fresh disposable signing key. The existing Gradle QA debug signing configuration is unchanged; only the ephemeral runner's repository debug keystore is replaced for the build and restored before artifact upload. The public debug alias/password are not production credentials. No private key is uploaded.

The producer verifies all signed AAB payload entries using the same `VerifyAabSigner.java` as production signing, rejects a wrong pin, checks Bundletool 1.18.2 against the official GitHub release asset SHA-256, runs bundletool validate and manifest dump, and checks QA package/version, cleartext policy, QA deep links, broad media permissions, base DEX, BundleConfig, embedded JS hostname and universal ABI set. Metadata records exact source and event SHA, run, pin, file and JS digests. A separate consumer downloads by exact ID with SHA-256 and metadata checks, re-verifies signature and archive content, and excludes a decoy artifact. No device install, API call, publication, production environment or production credential. A completed real Gradle and consumer result is required; starting the workflow is not acceptance.
