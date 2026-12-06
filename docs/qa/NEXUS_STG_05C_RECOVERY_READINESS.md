# STG-05C — Staging recovery readiness (2026-12-06)

Status: PENDING / STG-05 BLOCKED / PRODUCTION NO-GO. DISPOSABLE_ONLY_NOT_REMOTE_AUTHORIZATION.

Source: NEXUS-STAGING project dvpgvchvackudnjyosag, PostgreSQL 17.12, 71 applied migration filenames; reviewed Git head 05cb2366660172528ec8d58753b7a2fa752cc97e has 74 SQL files and 21/21 successful workflows. No backup or restore is attested by those workflows. No production data may be copied. The historical [November restore preflight](NEXUS_G88_STAGING_RESTORE_PREFLIGHT_2026-11-11.md) concerned a different source (G88, 85 names); its inventory and production-source procedure do not apply here.

## Recovery gate

1. Operator checks the exact staging project's Database > Backups dashboard for available recovery points, timestamps, retention and restore options. Record only non-sensitive metadata. Provider backup inventory is not exposed by the connected tools used in this audit. No restore button should be pressed.
2. Select a verified encrypted staging-only backup route. If managed backups are unavailable, plan a logical backup with PostgreSQL 17 compatible tooling and verified TLS; review Supabase roles, schema, data, extensions, auth/storage customizations and managed-schema exclusions. Never put URLs, secrets, dumps or user rows in GitHub/CI. A logical dump must be reviewed for credential material and encrypted before retention. Separate Storage object recovery from database metadata.
3. Obtain explicit approval for backup handling and isolated restore execution. Restore only to a separately verified disposable target, never G88 or the live NEXUS-STAGING project; disable provider side effects and isolate networking. If staging contains non-synthetic data, stop until approved handling and sanitization are established. No real provider credentials in CI.
4. Verify the restored exact 71-name ledger, schema objects, constraints, extension compatibility, owner/role memberships and effective ACLs; compare private row counts where authorized, not row contents. Rehearse forward application of only 0077_account_cleanup_outbox.sql, 0079_user_ugc_terms_acceptances.sql and 0080_function_search_path_hardening.sql against the restored disposable baseline, including rerun behavior and rollback/recovery. Do not edit historical migrations or stamp the ledger.
5. Document observed recovery duration, recovery point, manifest, scope, limitations, and secure evidence location. Record operator approval and recovery acceptance separately from migration and ACL change authorization. A dump existing or green synthetic bootstrap alone is insufficient.

Official references: https://supabase.com/docs/guides/platform/backups and https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore.

## Acceptance (all pending)

- [ ] Verified backup metadata and scope; storage/role recovery caveats reviewed.
- [ ] Isolated restore target identity and data handling approved.
- [ ] Actual restoration succeeded and 71-name baseline verified.
- [ ] Disposable forward migration and ACL recovery rehearsal accepted against restored baseline.
- [ ] Measured recovery evidence and operator sign-off recorded.

No backup created, downloaded or restored by this documentation change. No managed SQL mutation, credential rotation, deployment or merge authorized.
