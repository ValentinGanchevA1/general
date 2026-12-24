# REM-02A — DRAFT/HOLD baseline inventory — 2026-12-11

NO MERGE / NO DEPLOY / DISPOSABLE ONLY. Not unified acceptance. STG-05 BLOCKED; production NO-GO; MANY WORLDS FROZEN.

C2: 6d0ac08a333c5794ccc251da12edec190a434cc9
INF (branch base): 4981fb18d435c7032d15e01efcfe0814ce5078f2
Observed master: fb8bb2ad65154ad7e159ebc602f503c709138c34
C2/INF merge base: d2e13b7a114ab4ff9ea2468cd045b12dcfaf5c44

C2/INF divergence: INF ahead 237, behind 79. Master advanced 28 commits from INF historical base; master reconciliation remains outstanding.

Migration manifests: 74 records each, 73 ordered identical entries. Actual 0077 and 0079 blobs match on both source refs. C2 0080_account_deletion_capability.sql blob 3e0aee2f98ad610355a4d3d4b259df1e2a6b37d0; INF 0080_function_search_path_hardening.sql blob 6178ccf19d13de02a550f73569f47afbd1b43115. HELD: numbering collision; no rename, no executable unified manifest, no migration changes. C2 SQL remains preserved at immutable source ref, not integrated. All common actual blobs require independent verification.

Inventory is a preliminary native compare inventory from common ancestor, not a complete merge tree or semantic resolution. CONFLICT/UNVERIFIED means overlapping changes requiring inspection, not confirmed textual conflict. Single-side entries do not imply acceptance. No source reconciliation applied. Counts: {"INF_ONLY (compare scope)":183,"CONFLICT/UNVERIFIED":62,"C2_ONLY (compare scope)":25}. Compare sizes C2 87, INF 245; completeness not established.

| Path | Preliminary classification | C2 | INF |
|---|---|---|---|
| .github/workflows/android-apk.yml | INF_ONLY (compare scope) | - | modified |
| .github/workflows/android-build.yml | INF_ONLY (compare scope) | - | modified |
| .github/workflows/android-dependency-provenance.yml | INF_ONLY (compare scope) | - | added |
| .github/workflows/android-release.yml | INF_ONLY (compare scope) | - | modified |
| .github/workflows/android-two-device-privacy-e2e.yml | INF_ONLY (compare scope) | - | modified |
| .github/workflows/ci.yml | INF_ONLY (compare scope) | - | modified |
| .github/workflows/codeql.yml | INF_ONLY (compare scope) | - | modified |
| .github/workflows/markdown-link-integrity.yml | INF_ONLY (compare scope) | - | added |
| .github/workflows/marketplace-concurrency.yml | INF_ONLY (compare scope) | - | modified |
| .github/workflows/public-docs-http-evidence.yml | INF_ONLY (compare scope) | - | added |
| .github/workflows/qa-log-redaction.yml | INF_ONLY (compare scope) | - | added |
| .github/workflows/safe-local-qa-seeder.yml | INF_ONLY (compare scope) | - | added |
| .github/workflows/sonar-lcov-evidence.yml | INF_ONLY (compare scope) | - | added |
| .github/workflows/sonar-vii-admin-verification.yml | INF_ONLY (compare scope) | - | added |
| .github/workflows/sonar-vii-numeric-regression.yml | INF_ONLY (compare scope) | - | added |
| .github/workflows/staging-role-rehearsal.yml | CONFLICT/UNVERIFIED | modified | modified |
| .github/workflows/synthetic-monitor.yml | INF_ONLY (compare scope) | - | modified |
| ARCHITECTURE.md | INF_ONLY (compare scope) | - | modified |
| PRODUCT.md | INF_ONLY (compare scope) | - | modified |
| README.md | INF_ONLY (compare scope) | - | modified |
| ROADMAP.md | INF_ONLY (compare scope) | - | modified |
| SPECIFICATION.md | INF_ONLY (compare scope) | - | modified |
| apps/admin/src/features/verification/components/VerificationDetailModal.tsx | INF_ONLY (compare scope) | - | modified |
| apps/admin/src/features/verification/components/VerificationTable.tsx | INF_ONLY (compare scope) | - | modified |
| apps/admin/src/features/verification/components/verificationDetailActions.ts | INF_ONLY (compare scope) | - | added |
| apps/backend/migrations/0080_account_deletion_capability.sql | C2_ONLY (compare scope) | added | - |
| apps/backend/migrations/0080_function_search_path_hardening.sql | INF_ONLY (compare scope) | - | added |
| apps/backend/package.json | INF_ONLY (compare scope) | - | modified |
| apps/backend/scripts/approve-id-verification.mjs | INF_ONLY (compare scope) | - | modified |
| apps/backend/scripts/gate-2-3e-provider-preflight.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/gate-2-3e-provider-preflight.test.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/inf-08-function-hardening.sql | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/inf-09b-managed-baseline.json | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/migration-reconciliation-report.test.cjs | INF_ONLY (compare scope) | - | modified |
| apps/backend/scripts/qa-account-cleanup-recovery.cjs | C2_ONLY (compare scope) | modified | - |
| apps/backend/scripts/qa-account-deletion-evidence.cjs | C2_ONLY (compare scope) | added | - |
| apps/backend/scripts/qa-account-deletion-evidence.test.cjs | C2_ONLY (compare scope) | added | - |
| apps/backend/scripts/qa-c2-final-acl-overlay.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/qa-c2-final-acl-overlay.json | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/qa-c2-final-acl-overlay.test.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/qa-empty-db-bootstrap.cjs | INF_ONLY (compare scope) | - | modified |
| apps/backend/scripts/qa-gate-2-3c-manifest.json | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/scripts/qa-gate-2-3c-runtime.cjs | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/scripts/qa-gate-2-3d-http.cjs | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/scripts/qa-inf-09b-acl.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/qa-inf-09c-privileged.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/qa-staging-outbox-upgrade.cjs | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/scripts/qa-staging-role-rehearsal.cjs | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/scripts/qa-staging-runtime-acl-expansion.cjs | INF_ONLY (compare scope) | - | modified |
| apps/backend/scripts/qa-staging-runtime-extension.cjs | C2_ONLY (compare scope) | modified | - |
| apps/backend/scripts/qa-staging-runtime-tls.sh | C2_ONLY (compare scope) | added | - |
| apps/backend/scripts/seed-ci-runner.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/seed.js | INF_ONLY (compare scope) | - | modified |
| apps/backend/scripts/seed.pg.test.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/seed.test.cjs | INF_ONLY (compare scope) | - | added |
| apps/backend/scripts/staging-logical-archive.test.cjs | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/scripts/staging-runtime-attestation-drivers.cjs | C2_ONLY (compare scope) | added | - |
| apps/backend/scripts/staging-runtime-attestation-tls.test.cjs | C2_ONLY (compare scope) | added | - |
| apps/backend/scripts/staging-runtime-attestation.cjs | C2_ONLY (compare scope) | added | - |
| apps/backend/src/app.module.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/common/privileged-db-connections.spec.ts | INF_ONLY (compare scope) | - | added |
| apps/backend/src/common/privileged-db-connections.ts | INF_ONLY (compare scope) | - | added |
| apps/backend/src/config/staging-runtime-attestation-workers.ts | C2_ONLY (compare scope) | added | - |
| apps/backend/src/config/staging-runtime-attestation.spec.ts | C2_ONLY (compare scope) | added | - |
| apps/backend/src/config/staging-runtime-attestation.ts | C2_ONLY (compare scope) | added | - |
| apps/backend/src/modules/alerts/alerts.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/alerts/alerts.module.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/analytics/posthog-privacy.service.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/analytics/posthog-privacy.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/auth/auth.controller.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/auth/auth.module.ts | C2_ONLY (compare scope) | modified | - |
| apps/backend/src/modules/auth/dto.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/auth/password-reset-mailer.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/auth/password-reset-mailer.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/auth/password-reset.service.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/auth/password-reset.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/auth/socket-epoch-sweep.spec.ts | CONFLICT/UNVERIFIED | added | added |
| apps/backend/src/modules/auth/socket-epoch-sweep.ts | CONFLICT/UNVERIFIED | added | added |
| apps/backend/src/modules/auth/ugc-terms-acceptance.guard.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/auth/ugc-terms-acceptance.service.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/auth/ugc-terms-acceptance.service.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/auth/ugc-terms.controller.spec.ts | CONFLICT/UNVERIFIED | added | added |
| apps/backend/src/modules/auth/ugc-terms.controller.ts | C2_ONLY (compare scope) | added | - |
| apps/backend/src/modules/chat/chat.module.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/chat/dm-conversation-membership.integration.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/chat/group-conversations.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/content-reports/content-reports.integration.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/content-reports/content-reports.service.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/content-reports/content-reports.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/dating/dating.service.spec.ts | INF_ONLY (compare scope) | - | added |
| apps/backend/src/modules/dating/dating.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/discovery/discovery-entity-resolver.service.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/discovery/discovery-entity-resolver.service.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/discovery/discovery-privacy.integration.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/discovery/discovery.full-schema-http.integration.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/discovery/discovery.service.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/discovery/discovery.service.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/events/event-reviews.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/events/event-reviews.integration.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/events/event-reviews.service.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/events/event-reviews.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/events/events.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/events/events.module.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/events/events.service.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/events/events.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/feed/feed.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/feed/feed.module.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/gifts/gifts.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/id-verification/gateways/id-verification.gateway.socket-integration.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/id-verification/id-verification.service.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/id-verification/id-verification.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/id-verification/trust-ops.service.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/listings/listings.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/listings/listings.module.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/listings/marketplace.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/stories/stories.controller.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/stories/stories.module.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/users/account-cleanup-processor.ts | C2_ONLY (compare scope) | modified | - |
| apps/backend/src/modules/users/account-cleanup-runner.ts | C2_ONLY (compare scope) | modified | - |
| apps/backend/src/modules/users/account-deletion-worker.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/users/deletion-challenge.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/users/users.module.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/users/users.occupation.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/users/users.public-privacy.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/users/users.service.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/modules/users/users.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/users/worker-pool-session.ts | C2_ONLY (compare scope) | added | - |
| apps/backend/src/modules/users/worker-runtime-pool.integration.spec.ts | C2_ONLY (compare scope) | added | - |
| apps/backend/src/modules/verification/verification.service.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/modules/verification/verification.service.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/qa-gate-2-3d.integration.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/discovery-realtime.publisher.concurrency.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/discovery-realtime.publisher.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/discovery-realtime.publisher.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/discovery-subscription.gateway.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/discovery-subscription.gateway.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/realtime-adult-revocation.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/realtime/realtime-credential-sweep.spec.ts | INF_ONLY (compare scope) | - | added |
| apps/backend/src/realtime/realtime-recipient-privacy.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/realtime/realtime-session-revocation.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/realtime.dto.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/realtime.gateway.chat.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/realtime/realtime.gateway.socket-integration.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/realtime.gateway.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/backend/src/realtime/realtime.location-revocation.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/realtime/realtime.redis-adapter.integration.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/backend/src/realtime/socket-session-epoch.spec.ts | CONFLICT/UNVERIFIED | added | added |
| apps/backend/src/realtime/socket-session-epoch.ts | CONFLICT/UNVERIFIED | added | added |
| apps/backend/src/realtime/ws-jwt.guard.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/mobile/android/gradle/wrapper/gradle-wrapper.jar | INF_ONLY (compare scope) | - | modified |
| apps/mobile/android/gradle/wrapper/gradle-wrapper.properties | INF_ONLY (compare scope) | - | modified |
| apps/mobile/android/gradlew | INF_ONLY (compare scope) | - | modified |
| apps/mobile/android/gradlew.bat | INF_ONLY (compare scope) | - | modified |
| apps/mobile/scripts/legal-publication-gate.mjs | INF_ONLY (compare scope) | - | modified |
| apps/mobile/scripts/legal-publication-gate.test.mjs | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/api/client.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/api/client.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/api/tokenStore.spec.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/api/tokenStore.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/components/map/MapFilterRow.tsx | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/constants/app.ts | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/features/auth/authSlice.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/features/auth/termsAcceptanceSlice.spec.ts | INF_ONLY (compare scope) | - | added |
| apps/mobile/src/features/auth/termsAcceptanceSlice.ts | INF_ONLY (compare scope) | - | added |
| apps/mobile/src/features/chat/useLiveLocationShare.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/features/chat/usePeerLocationLease.spec.tsx | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/features/chat/usePeerLocationLease.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/features/discovery/useDiscovery.spec.tsx | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/features/discovery/useDiscovery.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/features/friends/friendsSlice.ts | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/features/map/pinInteraction.machine.spec.ts | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/features/map/usePinInteraction.ts | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/lib/pushNotifications.spec.ts | CONFLICT/UNVERIFIED | added | added |
| apps/mobile/src/lib/pushNotifications.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/navigation/AppNavigator.spec.tsx | INF_ONLY (compare scope) | - | added |
| apps/mobile/src/navigation/AppNavigator.tsx | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/navigation/focusUserOnMap.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/realtime/socketOutboxReplay.ts | C2_ONLY (compare scope) | added | - |
| apps/mobile/src/realtime/useSocket.session.spec.tsx | CONFLICT/UNVERIFIED | added | added |
| apps/mobile/src/realtime/useSocket.ts | CONFLICT/UNVERIFIED | modified | modified |
| apps/mobile/src/screens/EventCreateScreen.tsx | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/screens/ListingCreateScreen.tsx | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/screens/ListingDetailScreen.tsx | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/screens/MapScreen.tsx | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/screens/ProfileEditScreen.tsx | INF_ONLY (compare scope) | - | modified |
| apps/mobile/src/screens/TermsAcceptanceScreen.tsx | INF_ONLY (compare scope) | - | added |
| apps/mobile/src/store/index.ts | INF_ONLY (compare scope) | - | modified |
| docs/EVENT_REVIEWS.md | INF_ONLY (compare scope) | - | modified |
| docs/GOOGLE_PLAY_RELEASE_2026-11-05.md | INF_ONLY (compare scope) | - | modified |
| docs/IA_NAVIGATION.md | INF_ONLY (compare scope) | - | modified |
| docs/ID_VERIFICATION_OPS.md | INF_ONLY (compare scope) | - | modified |
| docs/INTERACTIONS_HUB.md | INF_ONLY (compare scope) | - | modified |
| docs/MAP_CORE_10K_SPEC.md | INF_ONLY (compare scope) | - | modified |
| docs/MAP_V1_DOD.md | INF_ONLY (compare scope) | - | modified |
| docs/PASSWORD_RECOVERY.md | INF_ONLY (compare scope) | - | modified |
| docs/PLAY_CLOSED_TESTING.md | INF_ONLY (compare scope) | - | modified |
| docs/POSTHOG_ANALYTICS_V1_1.md | INF_ONLY (compare scope) | - | modified |
| docs/PRODUCT_ANALYTICS_V1.md | INF_ONLY (compare scope) | - | modified |
| docs/REDIS_DURABILITY.md | INF_ONLY (compare scope) | - | modified |
| docs/RELEASE_READINESS_V1.md | INF_ONLY (compare scope) | - | modified |
| docs/RENDER_PRODUCTION_CUTOVER.md | INF_ONLY (compare scope) | - | modified |
| docs/STATUS_CURRENT.md | INF_ONLY (compare scope) | - | modified |
| docs/WEB_CLIENT_V1.md | INF_ONLY (compare scope) | - | modified |
| docs/WEB_MAP_STACK_ADR.md | INF_ONLY (compare scope) | - | modified |
| docs/legal-review/NEXUS_PLAY_READINESS_REVIEW_2026-11-26.md | INF_ONLY (compare scope) | - | added |
| docs/legal-review/NEXUS_TERMS_APPROVAL.example.json | INF_ONLY (compare scope) | - | modified |
| docs/legal-review/NEXUS_TERMS_PUBLICATION_GUIDE.md | INF_ONLY (compare scope) | - | modified |
| docs/legal/terms/index.html | INF_ONLY (compare scope) | - | modified |
| docs/maplibre-rollout.md | INF_ONLY (compare scope) | - | modified |
| docs/ops/NEXUS_C2_5_READ_ONLY_ATTESTATION.md | C2_ONLY (compare scope) | added | - |
| docs/ops/NEXUS_STAGING_RUNTIME_ATTESTATION.md | C2_ONLY (compare scope) | added | - |
| docs/ops/NEXUS_STAGING_UPSTASH_REDIS_SETUP.md | INF_ONLY (compare scope) | - | modified |
| docs/play-console-launch-checklist.md | INF_ONLY (compare scope) | - | modified |
| docs/play-console-submission-2026-11-26.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_ACCESS_TOKEN_REVOCATION_GATE.md | INF_ONLY (compare scope) | - | modified |
| docs/qa/NEXUS_ACCOUNT_DELETION_OUTBOX_REHEARSAL.md | INF_ONLY (compare scope) | - | modified |
| docs/qa/NEXUS_ACCOUNT_DELETION_SECURITY_GATE.md | CONFLICT/UNVERIFIED | modified | modified |
| docs/qa/NEXUS_ATOMIC_ACCOUNT_DELETION_CAPABILITY.md | C2_ONLY (compare scope) | added | - |
| docs/qa/NEXUS_GATE_2_3D_DELETION_WORKER.md | C2_ONLY (compare scope) | modified | - |
| docs/qa/NEXUS_INF_09B_ACL_RECONCILIATION.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_INF_09C6_MODERATION_FALLBACK_REMOVAL.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_INF_09C7_LINKED_WAVE_CONCURRENCY.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_INF_09C_APPLICATION_ROUTING.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_INF_09C_PRIVILEGED_IDENTITIES.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_PLAY_RELEASE_GATE_2026-12-03.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_REDIS_STARTUP_SAFETY.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_SAFE_LOCAL_SEEDER.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_STAGING_FRESH_BOOTSTRAP_GATE.md | INF_ONLY (compare scope) | - | modified |
| docs/qa/NEXUS_STAGING_ROLE_REHEARSAL.md | C2_ONLY (compare scope) | modified | - |
| docs/qa/NEXUS_STAGING_RUNTIME_PRIVILEGE_EXTENSION.md | CONFLICT/UNVERIFIED | modified | modified |
| docs/qa/NEXUS_STAGING_SECURITY_PHASE_II.md | C2_ONLY (compare scope) | modified | - |
| docs/qa/NEXUS_STG_05C_RECOVERY_READINESS.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_STG_05_BLOCKER_TRACKER.md | INF_ONLY (compare scope) | - | added |
| docs/qa/NEXUS_WORLDS_2_MOBILE_ACCEPTANCE.md | INF_ONLY (compare scope) | - | modified |
| docs/qa/NEXUS_WORLDS_QA_BUILD_RUNBOOK.md | INF_ONLY (compare scope) | - | modified |
| docs/qa/SONAR_05_ANDROID_DEPENDENCY_PROVENANCE.md | INF_ONLY (compare scope) | - | added |
| docs/qa/SONAR_06_COVERAGE_REPORTING_INTEGRITY.md | INF_ONLY (compare scope) | - | added |
| docs/qa/SONAR_VII_ANDROID_SIGNING_ISOLATION.md | INF_ONLY (compare scope) | - | added |
| docs/staging-v8-isolation.md | INF_ONLY (compare scope) | - | modified |
| docs/worlds/W2-6-ANDROID-QA-CHECKLIST.md | INF_ONLY (compare scope) | - | modified |
| package.json | INF_ONLY (compare scope) | - | modified |
| packages/shared/src/events.ts | CONFLICT/UNVERIFIED | modified | modified |
| packages/shared/src/marketplaceDiscovery.ts | CONFLICT/UNVERIFIED | modified | modified |
| scripts/android-two-device-privacy-e2e.sh | INF_ONLY (compare scope) | - | modified |
| scripts/ci/admin-verification-detail.test.mjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/check-markdown-links.mjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/check-markdown-links.test.mjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/check-play-release-workflow.test.mjs | INF_ONLY (compare scope) | - | modified |
| scripts/ci/gradle-provenance.cjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/gradle-provenance.test.cjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/normalize-lcov.mjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/normalize-lcov.test.mjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/numeric-api-modernization.test.mjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/probe-public-doc-urls.mjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/probe-public-doc-urls.test.mjs | INF_ONLY (compare scope) | - | added |
| scripts/ci/verify-qa-apk.mjs | INF_ONLY (compare scope) | - | added |
| scripts/legal/prepare-approved-terms.mjs | INF_ONLY (compare scope) | - | modified |
| scripts/legal/prepare-approved-terms.test.mjs | INF_ONLY (compare scope) | - | modified |
| scripts/qa-safe-log.cjs | INF_ONLY (compare scope) | - | added |
| scripts/qa-safe-log.test.cjs | INF_ONLY (compare scope) | - | added |
| scripts/synthetic-monitor-security.mjs | INF_ONLY (compare scope) | - | added |
| scripts/synthetic-monitor-security.test.mjs | INF_ONLY (compare scope) | - | added |
| scripts/synthetic-monitor.mjs | INF_ONLY (compare scope) | - | modified |
| scripts/test-gamification.cjs | INF_ONLY (compare scope) | - | modified |
| scripts/test-geofence-push.cjs | INF_ONLY (compare scope) | - | modified |
| tools/figma/nexa-library/code.js | INF_ONLY (compare scope) | - | modified |
| tools/figma/nexa-library/plugin.template.js | INF_ONLY (compare scope) | - | modified |
| tools/figma/nexa-library/test.mjs | INF_ONLY (compare scope) | - | modified |
| web/e2e/connections-actions.e2e.mjs | INF_ONLY (compare scope) | - | modified |
| web/src/app.ts | INF_ONLY (compare scope) | - | modified |

## HELD gates
Migration provenance/0081 approval; exact common migration blobs; complete merge-tree inventory; deletion/cleanup EXECUTE-only and restricted owner ACL; runtime pool drift; moderation/analytics isolation; recovery crypto compatibility; Terms HTTP/WS; Dating OFF; discovery privacy; fresh disposable acceptance; exact-head CI/Sonar/LCOV; managed binding/TLS/Redis/backup; production ledger drift; physical Android and Play acceptance.

No CI or Sonar acceptance claimed. Next: independently verify actual migration blobs, then reconcile owner/worker contracts offline without renumbering or weakening either source.
