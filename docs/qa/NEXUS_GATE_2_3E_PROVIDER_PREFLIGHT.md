# Gate 2.3E provider TLS and Data API preflight

This runbook records an offline review. Use a sanitized owner-supplied inventory and a disposable CI run for evidence. Live provider verification is a separate approval gate. Any missing or ambiguous item blocks activation.

## TLS and target evidence

- Match the staging project reference, database name, host, port and connection mode against the approved inventory. For the pooler, match the project reference in each login and confirm that the selected pool mode supports the application and worker transaction patterns.
- Review verified TLS, including hostname validation, trusted certificate chain and any provider CA. The application uses the existing TypeORM resolver for runtime, moderation, deletion and cleanup pools. Synthetic tests cover managed host detection, insecure modes and conflicting SSL options.
- Record credential ownership and scope for runtime, moderation, deletion command and cleanup process. The cleanup process receives its own database role, Redis access and S3 credentials scoped to listing and deleting the known user prefixes. Confirm queue age and failures can be monitored and retried.
- Review storage versioning, existing uploads and outstanding presigned URLs. Cleanup waits ten minutes before the first attempt to cover current five-minute upload URLs. Validate the longest effective upload capability and review object versions and delete markers before treating a successful cleanup as full erasure.

## Data API evidence

- Inventory whether the Data API is enabled and each schema it exposes. Exclude the `account_cleanup` schema from REST and GraphQL exposure. Review exposed views and functions alongside tables.
- Review table, column, sequence and routine grants, including defaults for every object creator and effective access through PUBLIC and role memberships. Confirm that anonymous and authenticated API users cannot read verification media keys, moderation queues or deletion jobs or write moderation decisions. Check RLS on exposed tables and invoker behavior for exposed views. Review service-role grants separately.
- Review application dependencies before changing any Data API settings. Keep the 71-file migration tree pinned and review the proposed SQL separately. Disposable PostgreSQL ACL checks model database roles. Provider schema exposure, TLS handshakes and real storage behavior need later verification.

References: [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres) and [Securing the Data API](https://supabase.com/docs/guides/api/securing-your-api).

## Offline validation

Run these commands from the repository root using synthetic fixtures.

```sh
node --test apps/backend/scripts/gate-2-3e-provider-preflight.test.cjs
pnpm --filter @g88/backend test --runInBand --runTestsByPath src/config/postgres-ssl.spec.ts
```

The preflight script accepts a JSON object on standard input with these Boolean fields. Set a field to true only after reviewing the corresponding sanitized evidence.

```json
{
  "stagingTargetMatchesInventory": false,
  "verifiedTlsPolicyReviewed": false,
  "poolerModeReviewed": false,
  "dataApiExposedSchemasReviewed": false,
  "anonymousAndAuthenticatedAclReviewed": false,
  "defaultPrivilegesAndRlsReviewed": false,
  "workerCredentialBoundariesReviewed": false
}
```

Run `node apps/backend/scripts/gate-2-3e-provider-preflight.cjs < review.json`. The output contains only fixed field labels and dispositions. An offline review with all fields true still leaves live verification pending and remote authorization false.

## Remaining activation gates

Confirm the complete runtime query and ACL inventory, provider TLS and Data API settings, worker permissions and operational ownership. Story moderation writes a dedicated column and preserves visibility through the existing soft-delete field. Ordinary runtime cannot set the moderation timestamp or restore a moderated story. It still needs the shared soft-delete write for author deletion and expiry. The HTTP ownership check remains the boundary for author deletion. Verify storage version handling and any upload races with a later authorized staging test. The existing analytics provider deletion queue has its own lifecycle and release evidence.
