# NEXUS Safe Local QA Seeder v2

The seed script is for a **disposable, dedicated local QA database only**. Never reuse the existing g88 database, production, staging, a cloud tunnel, or a database containing real users. Any existing users outside the dedicated disposable fixture must remain untouched. This runbook does not provision or migrate any database.

## Prerequisites

- Verify Docker PostgreSQL publishes port 5433 to this workstation's loopback interface and is not forwarding to another environment. Keep the port inaccessible to untrusted networks.
- Provision a separate disposable database and login role, both named g88_qa_seed, with a unique local password and no rights to other databases beyond explicitly reviewed necessary access. Review PostgreSQL default PUBLIC privileges. Install the current schema and PostGIS using reviewed local-only migration settings before using the seeder; do not run the default migration script against an unverified DATABASE_URL.
- As the verified database owner, set the dedicated database marker: COMMENT ON DATABASE g88_qa_seed IS 'nexus-local-qa-seeder-v2';. Never set this marker on any other database or forwarded environment.
- Isolate Firebase, email/SMS, object storage, analytics, payments, and other side-effecting services before connecting the mobile client or doing functional writes. The seed itself uses direct SQL and does not invoke those services.

## PowerShell (from repository root)

Set NEXUS_LOCAL_SEED_DATABASE_URL in the current shell using a trusted local configuration mechanism. It must have the form postgresql://g88_qa_seed:<URL-encoded-local-password>@127.0.0.1:5433/g88_qa_seed with no query parameters. The generic DATABASE_URL is ignored, and the script no longer automatically loads the repository .env.

Run the non-mutating check first:

    pnpm --filter @g88/backend seed
    pnpm --filter @g88/backend seed:test

Expected on an empty, correctly marked QA database: mode=dry-run, existing=0, pending=15, inserted=0. The dry run uses BEGIN READ ONLY and never hashes passwords or inserts.

Only after verifying the database identity and the external services isolation, use a unique local-only fixture password (16–72 UTF-8 bytes) supplied in NEXUS_LOCAL_SEED_PASSWORD via a trusted local secret mechanism. Do not paste credentials into chat or commit them. Explicitly opt in:

    $env:NEXUS_ALLOW_LOCAL_SEED = 'true'
    pnpm --filter @g88/backend seed --apply
    Remove-Item Env:\NEXUS_ALLOW_LOCAL_SEED -ErrorAction SilentlyContinue
    Remove-Item Env:\NEXUS_LOCAL_SEED_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:\NEXUS_LOCAL_SEED_DATABASE_URL -ErrorAction SilentlyContinue

Expected on first apply: existing=0, pending=15, inserted=15. Repeat dry run: existing=15, pending=0, inserted=0. Existing fixtures are never reset; changing the password does not change existing users. Any user outside the exact deterministic fixture identities causes refusal. Insert failure rolls back the transaction. No broad delete or external avatar URLs are used.

## Functional acceptance

14 adult fixtures (synthetic DOB 1990-01-01) and one legacy account without DOB are seeded. The missing-DOB account is private and is intended for negative age-gate QA. No Terms acceptance record is fabricated. Configure the local backend with the real reviewed Terms version/content SHA-256 and explicitly enable NEXUS_REQUIRE_ADULT_AGE and NEXUS_REQUIRE_UGC_TERMS only after the backend points to the dedicated QA DB and integrations are isolated. Test missing DOB denial and completion, adult positive access, current Terms pending, actual explicit acceptance, and protected REST/realtime behavior. A successful dry-run does not attest those runtime gates.

## Remaining verification

Run the node:test suite, verify real PostgreSQL insertion/rollback and repeated apply on a freshly created disposable database, confirm the normal app login and profile/visibility behavior, and ensure the CI checks pass before merging. No production or staging deployment is part of this change.

Candidate reconciliation CI uses a separate fresh PostgreSQL 17/PostGIS container, loopback port 5433 and ephemeral generated fixture credentials. It verifies all 74 migration filenames, without attesting any managed database. The integration workflow does not authorize local or remote seeding outside its disposable fixture.
