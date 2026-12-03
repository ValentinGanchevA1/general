# Gate 2.3F privilege and provider evidence

This is a draft overlay for the disposable rehearsal. The 71 baseline migrations are the unchanged bootstrap input. Gate 2.3F assumes the 2.3C grants, 2.3E overlays, and distinct restricted identities. Story self-delete, expiry, and billing require the new overlay and configured identities before they can operate.

## Query-to-column review

| Entry point | Relation and column dependencies | Constraint and evidence |
| --- | --- | --- |
| Story DELETE | Function reads stories.id, author_id, deleted_at and writes deleted_at. It returns id. | JWT guard supplies the actor. Wrong owner returns 404, owner returns 204. Direct runtime UPDATE and function execution are denied. A compromised story-operations credential can supply both UUIDs. PostgreSQL does not independently authenticate the JWT. |
| Story expiry timer | Function reads stories.expires_at and deleted_at, writes deleted_at and returns id and media_url. | Database time gates expiration. Active and expired rows are checked under the operations role. The operations role has no direct story UPDATE. |
| Story moderation | Moderation transaction reads report target_type, target_id and status by id with a row lock, updates stories.moderated_at by id, and its BEFORE trigger sets deleted_at, and writes report status, reviewed_by, reviewed_at and review_note. | Admin HTTP report-to-hide path and runtime denial are covered. Existing 2.3E moderation grants remain. |
| Billing checkout and portal | users.id and deleted_at select the live user. Checkout reads email and display_name, and reads or updates stripe_customer_id. | Mocked Stripe tests cover provider calls. The billing connection verifies login, effective role and restricted role attributes. |
| Stripe webhook | Signature verification precedes mutation. users.stripe_customer_id and deleted_at select eligible accounts. The write sets subscription_tier, stripe_subscription_id and updated_at. | A synthetic signed event exercises the real NestJS webhook, including invalid-signature and misconfigured-identity denials. Disposable PostgreSQL tests prove the billing write and reject runtime Stripe reads, writes and role changes. The runtime keeps subscription_tier for the user profile. The billing role cannot read password_hash or write verification_level. |
| Account deletion and cleanup | Deletion role inserts jobs.user_id. Worker claim reads user_id, available_at, lease_until and attempts. Retry/ack match user_id, lease_token and lease_until. Snapshot uses available_at, lease_until, attempts and enqueued_at. | Transactional enqueue, rollback, retry, lease recovery and stale acknowledgement tests are preserved. Snapshot emits aggregate counts and age only. |
| Socket.IO and HTTP paths reused from Gate 2.3D | Real register/login, discovery, event RSVP, marketplace, chat, blocking, admin and account deletion exercise baseline query grants. | Existing integration assertions stay in place. These paths are runtime regression evidence, not an exhaustive column allowlist. |

The runtime retains existing users SELECT privileges for columns present when the overlay is applied, except for Stripe linkage columns. This preserves current query compatibility while preventing implicit access to future columns. Other table-wide grants remain wherever the query inventory has insufficient column-level proof.

### Static query inventory

A TypeScript syntax-tree pass counted direct query, createQueryBuilder and getRepository calls in backend application sources. It identified 415 literal and 21 nonliteral sites across 30 areas. The inventory includes worker and realtime calls whose SQL does not appear directly in controllers. Counts describe call sites, so a call can cover multiple statements or share SQL with other call sites.

| Nonliteral source area | Sites | Review scope |
| --- | ---: | --- |
| Chat | 3 | Group summary SQL composition and optional selectors |
| Discovery | 5 | View projections, selectors and composable privacy predicates |
| Events | 4 | Browse predicates, updates and optional projections |
| Friends | 1 | Composed query branch |
| Listings | 3 | Marketplace filters and selected listing columns |
| Stories | 2 | Shared reading clauses and optional expiry conditions |
| Users | 3 | Profile projections and optional update columns |

The source pass cannot enumerate branches rendered from SQL fragments, prove which queries are reached in production, or discover database-side access implicit in predicates, triggers or foreign keys. Unproven surfaces below keep the audit open.

### Unproven paths and schema dependencies

- Discovery composes topic, listing mode, marketplace, friends, dating and sort fragments and reads v_discoverable_entity. The view chain ends at migration 0063 and projects data from events and listings. The rehearsal covers representative variants. The full combination matrix and effective view-owner privilege surface remain open.
- Group conversation summaries interpolate common projections. Profile edits assemble a SET list. Chat location shares use wildcard projections and RETURNING. Dynamic queries, all optional fields, and scheduled job paths for notifications, listing expiry, analytics reconciliation and password reset need independent restricted-role coverage.
- The verification-level guard and event moderation assertions cover specific shared columns. Automated story-strike suspension still writes users.story_suspended_until through runtime. Its complete abuse and privilege review remains open.
- Baseline trigger dependencies include event review writes (0052), attendee pulse cleanup (0056), analytics deletion enqueue (0062) and conversation membership sync (0066). Review and account-delete tests cover selected effects. Trigger branch coverage, indirect grants through functions and views, and every FK action remain open.
- stories.author_id cascades on user deletion, and story_views/story_reactions cascade on physical story deletion. Soft-deletion functions intentionally preserve dependent rows. Complete FK and RLS/Data API exposure verification still depends on the provider inventory.
- Stripe tests use mock events. Live webhook configuration, event ordering, customer-creation concurrency and provider role provisioning remain unverified.

## Offline provider evidence

The worker requires the inventoried NEXUS-STAGING direct PostgreSQL endpoint, database postgres, port 5432, cleanup identity and verified TLS. Tests use synthetic credentials, reject alternate projects, databases, hosts, ports, poolers, roles and URL overrides, and report a fixed rejection string. The bundled unconfigured entrypoint exits before opening a connection. The inventory and Gate 2.3E boolean preflight cannot establish endpoint reachability, certificate validity, effective IAM, bucket versioning or Data API exposure offline.

Account cleanup lists versions and delete markers using both pagination markers and submits exact key/version pairs. It retries partial failures through the existing queue lease, restarts scans from the prefix start, and requires an empty sweep. Tests cover a write during a sweep and out-of-scope listing entries. Provider-side object lock, retained versions, marker removal during a partial failure, and writes completing after the final scan remain open. The ten-minute delay covers ordinary five-minute presigns, subject to the lifetime of in-flight PUTs and other writers. A provider-side write fence or a durable post-window reconciliation is needed before claiming upload-race closure. Verify S3 ListBucketVersions and version deletion policy against each of the five owner prefixes during a separately authorized provider review.

## Cleanup queue monitoring

Collect structured worker logs and retain the fields event, pending, ready, expiredLeases, retried, oldestSeconds and outcome. Treat outcomes as counters and snapshots as gauges. A healthy worker emits a snapshot about every minute while idle. An active provider call can defer it by up to the cleanup timeout. Use the same heartbeat from each worker with its platform instance identity, wherever exported by the log collector.

| Alert | Initial threshold | Response |
| --- | --- | --- |
| Missing heartbeat | 10 minutes per expected running worker | Check worker lifecycle and fixed redacted startup errors. Verify configured target and worker role through approved channels. |
| Ready backlog or aging jobs | ready above zero and oldestSeconds over 1,800 for 10 minutes | Check the outcome trend, IAM or Redis outage, and available worker capacity. |
| Lease expiry | expiredLeases above zero on two snapshots, or two lease_lost outcomes in 15 minutes | Check processing time against the five-minute lease and investigate stalled requests or worker restarts. |
| Persistent retries | retried above zero with oldestSeconds over 3,600, or five retry outcomes in 15 minutes | Check provider failure rates and version-delete permissions. Allow the worker to retry after service recovery. |

Configure thresholds in the approved log monitor when worker activation is authorized. Use aggregate metrics in incidents and keep DSNs, SQL rows, user IDs, lease tokens, media keys, provider error bodies and credentials out of alerts. Never purge the queue to silence alerts. Lease expiry and backoff intentionally retain at-least-once processing.
