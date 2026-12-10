# Phase II.8 — 76-file offline integrity and disposable ACL design

Source checkpoint: 77eb70ed8bb8974ba94dc8192114753e1c921469. Validation only. STG-05 BLOCKED / Production NO-GO.

## Offline gate
Run from apps/backend: `node scripts/qa-phase-ii8-migration-integrity.cjs` and
`node --test scripts/qa-phase-ii8-migration-integrity.test.cjs`.
Requires the exact candidate checkout with LF SQL bytes. No DB, external services or dependencies.
Historical 74-file gate stays unchanged. New gate checks each Git blob and all historical independent
SHA-256 prefix pins plus approved 0081/0082 SHA-256 pins. Output is offline bytes evidence only.

## Disposable ACL activation design (not executed)
The existing 74-file role-rehearsal assumes 63 relations and four triggers; 0082 adds a relation and
two triggers. A separate full-schema fixture must verify 64 relations and six trigger bindings
against the actual catalog, not silently permit extra objects. Do not edit the historical fixture.

- Account deletion owner: no-login, non-inheriting, no elevated flags/memberships; own only 0081
  deletion capability; grant reviewed exact column operations and required DELETE privileges
  for users/conversations. Audit analytics-subject cascade trigger INSERT, FK actions and
  story cascade trigger execution; no tracker privilege.
- Account cleanup capability owner: dedicated restricted no-login identity for 0077/0081
  claim/finish/reap. Narrow users(id) SELECT, queue column privileges; no direct worker table rights.
- Story owner: no-login, no membership either direction, no CREATE in public/extensions.
  Own the seven 0082 functions; narrow story SELECT(media_url,deleted_at), outbox INSERT/UPDATE/SELECT
  required by function bodies; no outbox DELETE or tracker access. Verify constraints and helper execution.
- Story worker: only public schema USAGE, database CONNECT, exactly claim/finish/reap EXECUTE;
  no table/column/sequence grants, no database CREATE/TEMP, no owner membership, no PUBLIC EXECUTE.
  Verify both direct and effective ACL; include anon/authenticated/service_role and other workers.
- API role must never directly access the story outbox. Existing story create/remove/expiry operations
  must succeed through trigger capabilities without widening API ACL.
- Provision only on a fresh isolated disposable PG17/PostGIS fixture with reviewed identity marker,
  no managed connection strings. No role activation or remote GRANT is included here.
- Test actual 0081/0082 transactions, malformed historical reference rollback, account cascade,
  duplicate registration, immutable fields, active reference deferral, lease recovery, stale token,
  exhausted attempts, cross-role denial, and rollback. Validate storage/provider with mocks.

## Blocking gaps
Full disposable provisioning and execution not run. Owner privilege inventory is a review target,
not an approved grant matrix. Historical 74-file gates still incompatible with unified catalog.
Actual managed ledger not rechecked. Compilation/Jest/CI/SonarCloud and provider recovery pending.

## Rollback-only story capability rehearsal — source implementation
`apps/backend/scripts/qa-phase-ii8-story-acl-rehearsal.cjs` requires a fresh, already
bootstrapped disposable PG17/PostGIS fixture at 127.0.0.1:5432/nexa_qa_bootstrap,
admin identity nexa_qa, exactly 76 ledger entries, empty users/stories/queues, no
preexisting fixture roles, a separately provisioned marker table
`qa_phase_ii8.fixture_identity(token uuid,purpose text)` with a single matching token
and purpose PHASE_II8_DISPOSABLE_ONLY, explicit opt-in and synthetic password.
It ignores DATABASE_URL and rejects ambient PG configuration. All provisioning and
fixture mutations use a single transaction and roll back; post-rollback checks
must establish role/data absence and unchanged ledger timestamps. No provider calls.
The harness checks locked owner behavior, exact story functions, scoped column grants,
denials, duplicate and resurrection protections, rollback, claim/finish/retry,
stale leases, exhausted attempts and account FK cascade. SET LOCAL ROLE deliberately
does not satisfy independent login, TLS, multi-node, provider or full-schema acceptance.
Run the pure guard test first: `node --test scripts/qa-phase-ii8-story-acl-rehearsal.test.cjs`.
Database execution is NOT RUN. Do not execute against an existing managed or shared local DB.
