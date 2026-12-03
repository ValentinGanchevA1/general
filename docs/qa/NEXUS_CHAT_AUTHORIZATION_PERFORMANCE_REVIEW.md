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
