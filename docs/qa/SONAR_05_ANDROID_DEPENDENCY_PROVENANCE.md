# SONAR-05 — Android dependency trust bootstrap

Status: PARTIAL / NOT RELEASE ACCEPTED. The Gradle 8.13 wrapper distribution is pinned to the official binary ZIP SHA-256. The wrapper JAR must match the official 8.13 checksum. Source: https://gradle.org/release-checksums/ (8.13).

The credential-free PR workflow resolves dependencies in a fresh Gradle home and produces a **candidate**, not a trusted verification baseline. Do not copy candidate metadata into gradle/verification-metadata.xml merely to satisfy Sonar rule text:S8569. Gradle bootstrap trusts observed downloads; independently review artifact origin/checksum/signatures against trusted publisher sources, including Gradle plugins, POM/module metadata and Android variants. See https://docs.gradle.org/current/userguide/dependency_verification.html.

Acceptance before merge/release:
- Verify wrapper and frozen pnpm install; review candidate coverage of buildscript, included builds and debug/release compile/runtime configurations.
- Independently review and commit complete verification metadata, strict verification enabled; do not use lenient/off, broad trusted-artifact exceptions or unreviewed checksum refresh.
- Inventory dynamic selectors (including inactive JSC fallback); pin actual approved resolved versions or enable locking for applicable configurations and commit reviewed lock state. Do not invent a version.
- Run clean secret-free Android build and negative verification fixture (tampered artifact rejected), compare dependency resolution before/after; then separate owner-approved release build/sign-off.
- No live app, Firebase/Maps calls, signing secrets, remote SQL, publishing or production deploy in this bootstrap.

Existing signed/sideload build is skipped specifically on the SONAR-05 PR branch to avoid release credentials during trust bootstrap. Other branches retain their existing policy. Remove or reconcile the temporary branch exclusion as part of final review.
