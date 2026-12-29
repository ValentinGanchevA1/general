# INF-09C.4–5 — Application DataSource separation

Candidate only. Source 71803264b7d2f24a9df95460838f2af292176fba. No provider authorization.

- ANALYTICS_PRIVACY_DATABASE_URL: nexus_staging_analytics_privacy; subject enqueue remains runtime, retention enqueue, claim, sync, submission state and retries use the separate worker pool.
- MODERATION_DATABASE_URL: nexus_staging_moderation; event admin reports and hide use the separate pool. Public review methods remain runtime.
- Dedicated pools are lazy, max 2 connections, validate same endpoint/database and distinct credentials, verify actual session/current identity and role flags, no parent membership and no public CREATE. Invalid or missing config is 503 (no fallback); changing credentials requires restart. Managed TLS uses the existing verified PostgreSQL resolver.
- Fixture roles nexus_qa_analytics_privacy and nexus_qa_moderation accepted only in the explicit GitHub test loopback mode.
- ID verification and content reports retain the existing optional MODERATION_DATA_SOURCE binding; their real production binding and legacy fallback are separate remaining work. No changes to historical migrations or provider configuration.
- Existing retention ordering is preserved: external retention enqueue must succeed before local prune; without worker credentials the scheduled prune will retry. Operational configuration is required even if external processing is disabled; do not silently drop retention requests.
- Disposable HTTP test checks admin access, persisted hide, missing/misrouted and cached-pool credentials; analytics test uses the real service/SQL and mocked fetch to a reserved invalid host, no provider calls. No row-level queue state enforcement, process isolation, real provider credentials, or managed acceptance is claimed.

## CI correction (run 47578619760)
The first application rehearsal exposed a raw PostgreSQL UPDATE result-shape mismatch in the atomic claim path and fixture registration throttling. Claim now uses a data-modifying CTE with an outer SELECT (atomic lock/lease retained), and the moderation fixture uses a separate loopback client address without changing the app throttle. The integration assertion checks the persisted submission and the incremented attempt counter. Re-run evidence is required.
