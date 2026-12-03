# REDIS-01 — startup safety (partial implementation)

Incident: Render g88-api deploy dep-dc84ppc0916s738k7b70 built successfully, then Redis TCP refusal and timeout. g88-redis observed suspended. Exact production URL mapping unverified. No infrastructure changes.

Factory and DI provider, Socket.IO publisher/subscriber audited. Production startup now requires explicit Redis and adapter, with 15-second deadline per startup connection group, 5-second connect timeout, capped reconnect delay, fixed sanitized throttled error logs, cleanup on failure. No silent local fallback. Existing channel prefixes and privacy routing unchanged. Production adapter explicit off is intentionally rejected. Nonproduction provider remains eager for compatibility. Total Nest startup is not bounded by this change; DB startup and sequential groups are separate. Runtime consumer error handling, post-start readiness and provider shutdown remain open. Tests use loopback stalled peer and synthetic log marker; refusal/auth/TLS and full multi-instance acceptance still pending. No remote SQL, deployment or merge.

## REDIS-02 candidate

Initial run e9dcc64: 6/7 workflows and SonarCloud passed; Backend failed because disconnect state transition is asynchronous. Await terminal state with a bounded assertion. Added loopback refused port and protocol-level AUTH rejection / invalid TLS peer tests, provider disconnect on application shutdown, Redis connection-state readiness via GET /api/v1/health/ready (liveness /health unchanged). Readiness is Redis-only, not an active PING or database health check; no Render health-check setting changed. Does not itself prevent all existing local Socket.IO delivery during post-start outage, which remains open pending privacy design and outage integration testing. No production recovery claimed.

## REDIS-03 first batch

REDIS-02 Main CI failed on stalled TCP cleanup (997 passed, 1 failed, 27 skipped). Force destroy the captured transport after disconnect on startup failure, and drain the loopback fixture's input. Correct RESP CRLF in AUTH fixture. Active primary Redis readiness PING bounded at 500 ms, sharing concurrent probes; add Nest shutdown regression. Readiness timeout does not cancel an in-flight Redis command; adapter state still connection-only. Mid-session transport isolation and two-node interruption tests remain open. No deployment or remote SQL.

## REDIS-03 transport isolation candidate

Commit 5f65684 failed Main CI and Redis topology typecheck with TS2341 (private connector). Use public disconnect() with disconnectTimeout and drain stalled fixture. On observed publisher/subscriber close, reconnecting, end or error, latch isolation for the process lifetime, close local Engine.IO transports, reject new engine requests, disable offline command queue/resend for adapter clients. Recovery deliberately requires process restart rather than trusting stale memberships. This is a conservative availability tradeoff. Full two-node outage execution and handshake race, transport coverage, shutdown and adapter compatibility still require validation. No infrastructure changes.

## REDIS-03 actual adapter outage regression candidate

28e48eb: five of seven workflows passed; Main CI and topology typecheck failed on protected Engine.IO clients, implicit callback types and duplicate Socket.IO versions. Track local transports through public connection/close events using a narrow structural boundary. New CI regression uses actual RedisIoAdapter instances through a loopback TCP proxy to disposable Redis, interrupts both links, checks stale socket disconnect and latched isolation, starts replacement adapter and checks fixture admission revocation/no replay. Admission fixture is not real JWT or production authorization; replacement adapter simulates restart, not OS process restart. Full privacy sign-off remains pending, including asymmetric outage and in-flight delivery races. No deployment or remote SQL.

## REDIS-04 first correction

1f454bb topology runtime failed after isolation because upstream RedisAdapter.broadcast publishes without observing rejected promises. Guard broadcast at the adapter boundary and observe Redis sendCommand rejections while preserving rejection semantics for awaiting callers. This is a scoped candidate; acknowledged broadcasts, other adapter methods, asymmetric partitions and real JWT reauthentication remain to be tested. No deployment or remote SQL.

## REDIS-04B/D candidate

1c328c2: Main CI and topology failed TS18046; five other workflows and SonarCloud passed. Observe unknown sendCommand results through Promise.resolve without changing returned value. Guard acknowledged broadcast with zero local recipients when isolated; full acknowledgement behavior remains unverified. Parameterize existing actual-adapter proxy test for symmetric and asymmetric link failures, preserving both cases; healthy node remains connected in asymmetric case and emits while peer is isolated. This does not prove packet confidentiality before outage detection. JWT gateway on this base verifies signatures but does not check access-token epoch; coordinate with PR #1211 rather than duplicate its session lifecycle. Real JWT reauthentication and final acceptance remain open. No deployment or remote SQL.
