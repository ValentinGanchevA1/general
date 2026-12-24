# NEXUS — Chat authorization performance review (Phase 3)

Baseline: `195b9ea71275e8eee132f24640ea349fc83fa064`. Source audit and proposed query-count acceptance; no staging/production measurements, no migration changes.

| Path | Previous DB statements | Candidate DB statements | Notes |
| --- | ---: | ---: | --- |
| First history page | 4 | 1 | Previously membership, receipt membership, receipt upsert, message select. Shared statement snapshot; authorization CTE and lateral bounded page. |
| Cursor history page | 2 | 1 | No receipt write. |
| Explicit read receipt | 2 | 1 | Authorized INSERT SELECT plus outer SELECT. |
| Friends/Connections with eligible presence | 2 | 2 | One pre/post Redis authorization snapshot; one batched Redis lookup; no per-peer queries. |
| Friends/Connections without eligible presence | 1 | 1 | No Redis lookup, no second read. |

Existing source-declared indexes: 0001_initial.sql messages_convo_created_idx (conversation_id, created_at DESC), users/conversations primary keys; 0035_conversation_reads.sql composite primary key; 0038_conversation_kind_members.sql composite primary key; 0026_blocks.sql bilateral lookup supported by blocker/blocked PK and blocked index; 0032_friends.sql low/high PK plus high index. These are source facts, not confirmation of installed staging indexes or actual planner choices.

Risk: Connections repeats unread counts and latest message lookup for authorized online candidates, potentially expensive on large histories. Friends page repeats bounded SQL; no guarantee of stable pagination when concurrent mutations reorder rows. Source does not establish p95 or throughput. Prefer targeted final batched policy revalidation after benchmarking, not weakening the final check. Capture EXPLAIN (ANALYZE, BUFFERS) for synthetic data at representative size, compare p50/p95, DB round trips, Redis calls, rows examined, CPU/buffers and connection saturation with matched workload. Require stable plans and measured latency budget before managed staging sign-off. No EXPLAIN against remote SQL.

Policy: blocked or deleted DM peers cannot read history or mark read; messages remain stored. Groups retain existing active normalized membership history policy; group blocked-pair history behavior needs owner review. Single statement snapshot is not network delivery atomicity. Persist/send transaction writer and historical location payload policy require separate review. Query-count integration uses temporary CI schema and mocked presence sampling; not production load testing.

## Synthetic query-plan acceptance (candidate)

Commit 1ac3b95b022680104380fe8588906e935668f919 passed 9 checks (1 Supabase Preview skipped), 285 backend Jest tests, including query-count regression. This follow-up seeds 32 peers, 32 conversations and 32,000 synthetic messages in the existing disposable temporary schema, checks one/two statement bounds, verifies hidden presence skips Redis, tests disjoint cursor pages, and captures JSON EXPLAIN ANALYZE BUFFERS for read-only Friends, Connections and cursor history statements. The cursor history must use the existing composite message index without a sequential scan on messages. Logs emit QA_CHAT_QUERY_PLAN planning/execution times and indexes; no hard millisecond threshold on shared runners. Not p95, concurrent workload, or managed staging evidence. The first-page receipt write is deliberately not executed via EXPLAIN ANALYZE. No external database, migrations or dependencies. Full load and policy acceptance remain open.

Follow-up to 86347600: repaired invalid location INSERT column syntax and projected NULL::jsonb in the history SELECT, preserving stored historical messages and session IDs. Added positive disposable location-session insert plus post-block denial. Historical coordinate redaction is a product behavior decision introduced in the intervening commit; confirm compatibility with old location cards before release. This does not erase stored coordinates or fence active delivery after the final snapshot.

## Measured baseline and optimization candidate

Exact HEAD `776755650737948f6fd9af79d46511737c8379e6`: 9 CI checks passed, 1 skipped. Disposable synthetic plan: Friends 0.079 ms execution / 0.158 ms planning; Connections 18.351 / 0.527 ms; history cursor 0.206 / 0.355 ms. One execution per captured query, 32 peers and 32,000 messages. History used messages_convo_created_idx; no messages sequential scan. [CI log](https://github.com/ValentinGanchevA1/general/actions/runs/47224289862/job/144674357294). These timings do not include both Connections statements, Redis, or network latency.

Candidate: materialize live/unblocked DM authorization once per statement and derive presence eligibility. If any eligible peer exists, first statement returns only authorization metadata and skips latest-message and unread-count work; after sampling, a fresh complete authorization/summary statement returns all current rows. If no eligible peer exists, first statement returns complete authorized summaries and skips Redis/re-read as before. No old message content is reused. The integration test checks the actual plan executes zero message-table scans in the authorization-only phase, both queries retain bounds, and a message changed during pending presence is read from the final snapshot. Still need final CI measurements and representative mixed-sender/concurrent load testing. No new indexes, dependencies, migrations, deployment or remote database access.
