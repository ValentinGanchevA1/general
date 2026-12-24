# NEXUS — Distributed delivery authorization design (proposal, not implemented)

Status: DRAFT / STG-04J-C2 OPEN / STG-05 BLOCKED.
Baseline: 035153b1fc4679ccc68e60e62eff5a0af404056e.
Scope: no deployment, migrations, remote SQL or production changes in this candidate.

## Security boundary and observed evidence

- PostgreSQL current authorization is authoritative. Redis Pub/Sub is an unreliable hint transport; a subscribed user room is not an authorization grant.
- Current presence snapshot and post-commit neutral hint are verified separately against disposable PostgreSQL and Redis. The two-node tests use mocked permission/persistence state. The browser test models a missed hint, not a live Redis partition.
- A final database read before emission narrows but cannot eliminate the race between the authorization snapshot and network receipt. Previously disclosed content cannot be recalled.
- An authenticated client is not trusted to enforce confidentiality of a sensitive payload it already received.

## Options and recommendation

| Option | Security property | Cost |
| --- | --- | --- |
| A. Payload-free invalidation; authorized REST fetch | No sensitive payload in delayed/duplicated Redis messages; current authorization at HTTP snapshot | More reads, bounded cache exposure, no atomic receipt guarantee |
| B. Durable revision/outbox plus opaque wake-up | Reliable committed revocation tracking and replay; recipient revision comparison; avoids putting sensitive payload in Redis | Schema/worker changes, load and ordering tests |
| C. Epoch check at destination immediately before sensitive emit | Rejects known stale grants, but retains last-read-to-emit gap | Additional per-delivery DB checks and failure modes |

Recommend A as the default for presence, private location and revocation-sensitive updates, then B when durable replay is required. C alone is not a strict confidentiality boundary.

## Proposed fencing contract (future, requires review)

1. Define authorization scope (subject/viewer or conversation/member) and a monotonic revision in PostgreSQL. Serialize all grant/revoke mutations affecting that scope; increment the revision in the same transaction. If a scope cannot safely represent every policy dependency, use a coarser revision until proven otherwise.
2. Persist an outbox record in the same transaction. The internal record may reference scope/revision; the client-facing hint has no subject, value or location. Do not treat Redis as the source of truth.
3. On dispatch, re-read current recipient policy and revision; discard obsolete grants, coalesce duplicate neutral hints and fail closed on missing/deleted entities or DB error. Do not publish sensitive content to Redis.
4. Client clears cached values to null, fences in-flight requests by account/session and request generation, and reads authorized REST data. A response is valid only for the current client generation and a finite lease; check time on foreground/render, not only via timers. A revision is not a substitute for server authorization.
5. On partition, continue local DB checks, invalidate on reconnect/visibility, expire cached grants and use a bounded, rate-limited revalidation schedule. Recovery never replays old sensitive payloads. Outbox retries must be idempotent and avoid emitting stale grants.
6. Version the contract and plan an explicit compatibility cutoff for old clients that accept legacy boolean/location events. Do not claim production enforcement while legacy paths remain enabled.

## Acceptance matrix

| Scenario | Required evidence |
| --- | --- |
| Revoke before authoritative read | Deny, no sensitive payload |
| Revocation while async persistence or cluster lookup is pending | Repeat authorization, deny |
| Revoke after snapshot but before network delivery | Only an opaque hint may be delivered; fresh fetch denies when its snapshot follows the commit |
| Partition with live WebSocket | No stale hint can grant visibility; foreground cache expires/reconciles; verify actual browser and Android |
| Duplicate, delayed, reversed outbox delivery | No stale grant resurrection; bounded idempotent work |
| Concurrent block/unblock and friendship removal | Monotonic scope revision across all writers; no cached grant used on failure |
| DB unavailable or stale token | Fail closed; do not fall back to room membership |
| Legacy app | Explicit compatibility and retirement plan before release |

## Physical Android acceptance (not executed)

Use only a dedicated isolated test backend and synthetic test accounts on Huawei Nova 11. Record APK build SHA, package, backend identity, two tester IDs as aliases, clock and observed request/event counts. Never include tokens, coordinates, or personal IDs in the evidence. Verify visible Friends list; opt-out with hint delivered; opt-out with hint withheld and socket still connected; background beyond the lease then foreground; delayed REST response and old WS true; switch account during pending request; pagination, chat/map/profile caches. Expect hidden/unknown rather than offline when authorization is absent. Record screenshots with synthetic data, PASS/FAIL per case, and exact client/server heads. Physical acceptance and managed staging isolation remain open.

## Release gate

This proposal is not an implemented distributed fencing token, outbox migration or durable guarantee. Client display leases are separately introduced in the draft; their acceptance requires exact-head CI and device tests. Require review of schema, all writers, query load, legacy compatibility, stale HTTP/WS ordering, cross-node failures and device evidence before STG-05 approval.

## Implementation sequencing — proposed, no schema changes in this draft

1. **Inventory (P0):** enumerate every policy writer and REST/WS/push reader for friendship, block/unblock, group membership, deletion, age and presence privacy. Establish a scope-to-writer matrix and baseline load; missing writers block rollout.
2. **Opaque transport (P0):** version the protocol; move revocation-sensitive presence and precise-location content off Redis fanout into authorized reads. Contract-test legacy compatibility, stale HTTP/WS ordering, negative authorization, rate limits and client version cutoff. Preserve existing behavior behind a QA-only flag until acceptance.
3. **Durable revision (P1, separate reviewed PR):** propose a new migration with a monotonic bigint revision per authorization scope and a transactional outbox with unique event ID, revision, retry/claim metadata and retention. Use one transaction for mutation + increment + insert; serialize conflicting writers. Use runtime role grants and rollback/replay tests in disposable PostgreSQL only. No migration or remote SQL in the current work.
4. **Dispatcher (P1):** claim bounded batches, reauthorize against current DB state, emit opaque hints only, retry with bounded backoff, deduplicate by event ID, monitor backlog and failures. Pub/Sub delivery is still best-effort; clients reconcile from authoritative REST, not outbox replay of sensitive grants.
5. **Acceptance (P0):** combined two-node + actual PostgreSQL concurrent writers, lost/duplicated/out-of-order hints, DB failure, Redis partition, browser visibility and physical Android foreground, app version compatibility, throughput/p95 query load. Preserve previous migration digests. STG-05 remains blocked until accepted and isolation is independently established.

Client lease semantics: 30 seconds from request start, measured with wall and monotonic elapsed time (expire on either clock or backward movement). Expired HTTP result must not grant presence; old paginated rows do not inherit a new page lease. Timer expiry is a best-effort UI update, with render and foreground checks as additional guards. No guarantee that a frozen or OS-captured screen is erased before code resumes. This is display-cache protection, not server-side authorization or a distributed revision.
