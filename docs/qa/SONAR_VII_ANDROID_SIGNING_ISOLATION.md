# NEXUS Phase VII — Android signing isolation

Status: validation-only draft. Production remains NO-GO; STG-05 remains BLOCKED.

## Policy

- Automatic master/Claude push and pull request Android Build, and its optional manual architecture selection, compile release-mode JS with **QA identity com.g88.qa**, a reserved invalid API hostname, placeholder Google configuration and the repository debug certificate. No provider or signing secret expression. APK is a CI artifact only, not a Play or public sideload release.
- Signed sideload APK and signed Play AAB are separate manual master workflows. Explicit `sign_release=true`, repository variable `NEXUS_ANDROID_SIGNING_ENABLED=true` and the `android-release-signing` environment are required. No push or tag signing. Explicit `publish_release=true` is additionally needed to publish a GitHub Release; existing `publish=true` opt-in remains required for Play upload.
- Separate Gradle cache namespaces, checkout credentials not persisted, release signing files removed after release job. The QA artifact verifies package, embedded JS and actual debug signer. APK release verifies the actual certificate against the upload keystore and rejects the debug certificate.

## Owner-controlled activation (not performed in this draft)

1. Keep the repository signing enablement variable unset or false. Create/configure `android-release-signing` with required reviewers, prevent self-review where supported, master-only deployment branch restrictions, and no administrative bypass where supported. GitHub may create a missing environment without protection, so a YAML environment name alone is not evidence of approval enforcement.
2. Move upload-key and password secrets out of repository scope into this protected environment. Move signing-specific provider and Play publishing credentials as appropriate, checking all existing consumers before removal. Do not copy secret values into evidence. Check repository rulesets / branch protection; protect master and workflow policy changes. If protection features are unavailable for the repository plan, keep signing disabled until an equivalent trusted release procedure exists.
3. Independently confirm environment protection and exact expected upload certificate fingerprint, then explicitly enable signing only after owner sign-off. Do not dispatch either signed workflow as part of this remediation. Disable signing again when not needed.
4. Existing manual provider canary / Worlds QA / privacy E2E workflows are distinct scopes, not part of this credential-free build; do not dispatch them during this audit. Preserve their QA credential isolation.

## Reconciliation

PR #1247/#1248 added an identical temporary branch-specific skip and #1243 added a different candidate skip. This patch makes automatic Android Build universally credential-free, so those temporary guards should be removed during subsequent reconciliation (not silently overwritten). Do not merge this draft alongside stale workflow content. Recheck all workflow events and exact-head evidence after integration. The former g88-sideload-apk automatic artifact becomes nexus-credential-free-qa-apk: QA package cannot be treated as a production upgrade. Production signed APK and AAB artifact names remain unchanged.

## Acceptance

Offline policy tests reject secret reintroduction, missing approval guards, tag/push signing and wrong QA identity. A successful credential-free Android Build must verify the actual package and debug certificate. Full CI, CodeQL and SonarCloud are required. Signed release execution and settings verification are deliberately not part of automated acceptance; report them as owner-controlled gates.

The credential-free Android job builds the pull request head directly and fails if the checked-out SHA differs from the event's expected source SHA. The downloadable artifact pairs the APK with `qa-apk-metadata.json`, which records the tested and event SHAs, run ID and attempt, package, Android Build Tools version, ABI list, certificate SHA-256, and the APK and embedded bundle sizes and SHA-256 hashes. Independently compare these values against the downloaded APK and the repository debug certificate.

Candidate reconciliation scope: offline workflow policy and certificate parser tests only. No signing dispatch, publishing, environment protection changes, secret relocation or owner enablement performed. Actual QA APK provenance requires a separate credential-free build; production remains NO-GO.
