# NEXUS password recovery

From login, tap **Forgot password?**, enter the account email, then enter the
8-digit email code and a matching new password. Success returns to sign-in;
recovery never signs the user in automatically. Google-only accounts continue
with Google and receive the same generic request response.

## API

| Endpoint | Request | Result |
| --- | --- | --- |
| `POST /api/v1/auth/forgot-password` | `{ email }` | Generic `{ message, retryAfterSeconds: 60 }` for eligible, unknown, deleted, Google-only and email-limited accounts |
| `POST /api/v1/auth/reset-password` | `{ email, resetCode, newPassword }` | `{ message }` on success; `400 auth.invalid_reset_code` for incorrect, expired, consumed or locked challenges |

DTOs and response types are in `packages/shared/src/passwordReset.ts`. Passwords
require at least 8 characters and at most 72 UTF-8 bytes (bcrypt limit). Codes
contain exactly 8 digits. Both endpoints are unauthenticated and IP-throttled.
Provider configuration failures produce the same `503 auth.recovery_unavailable`
for all accounts. Code delivery failures do not reveal account existence.

## Deployment prerequisites

1. Verify the normal migration history and required schema, including
   `0051_password_reset.sql` (challenge/outbox and session-version columns) and
   `0064_password_reset_rate_limits.sql` (durable request limits), before enabling
   recovery. Follow the existing migration reconciliation and deployment gates;
   do not run individual SQL files or bypass a blocked migration gate in production.
2. Configure `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL` (verified sender), and
   `PASSWORD_RESET_SECRET` (independent random secret, at least 32 characters).
   Generate the secret locally with `openssl rand -hex 32`. Use the same value
   on every API replica. Never paste it into issues, logs or client configuration.
3. Run the normal API and Redis. Each API instance polls the durable outbox every
   5 seconds; leases coordinate instances and recover after process failure.
4. With a controlled account, verify actual inbox delivery, resend, expiration,
   reset, old-password rejection, revoked refresh rejection and new login on a
   physical device. Do not mark delivery verified from mocked transport tests.

The code does not configure production secrets, apply live migrations or send
real QA email automatically. Missing configuration disables recovery without a
fixed-code or log-code fallback. Keep the secret stable while challenges are
live; rotating it invalidates outstanding codes/outbox payloads.

## Render troubleshooting: BUG-001 / HTTP 503

- In the intended Render service, open Environment and verify the three
  recovery variables listed above without copying their values into a ticket,
  screenshot, chat, or repository. A missing key, blank sender, or too-short
  recovery secret disables the feature for every account before database access.
- Create a SendGrid key scoped to Mail Send and use a verified sender. Enter the
  credentials directly in Render. Incoming Cloudflare Email Routing is not
  an outbound mail transport. Keep the existing recovery secret if present;
  generate a new one only for initial configuration or an approved rotation.
- After a controlled staging restart, check startup logs for the fixed message
  `Password recovery disabled: missing or invalid configuration`. Only names
  of failing settings are logged. Absence of the warning means only the local
  presence/length checks passed; it does not prove sender verification, provider
  acceptance, database readiness, or inbox delivery.
- Verify a controlled password account on staging: request returns the generic
  HTTP 200 response, actual code reaches the inbox, wrong/expired/replayed code
  fails, valid code changes the password, old password fails, new login works,
  and previous refresh tokens cannot be used. Check that an unknown address
  receives the same public response. Do not capture codes or secrets in QA evidence.
- If delivery fails after HTTP 200, inspect the structured
  `password_reset_delivery_failed` and `password_reset_provider_accepted`
  events and SendGrid activity privately. Provider 401/403: verify key scope,
  sender and account status. 429/5xx: inspect rate limits/provider availability.
  Decryption failures: verify a stable recovery secret across replicas without
  printing its value. Outbox acknowledgement/update failures: check database
  connectivity and migration gate. Provider acceptance alone is not proof of
  inbox delivery. Never paste provider payloads or recipients.
- Promote only after staging evidence and release approval. Do not treat this
  diagnostic change, a healthy process, or mocked tests as proof of mail delivery.

## Security and lifecycle

- Cryptographically random 8-digit codes, 15-minute lifetime from request.
- Verification uses a purpose-bound HMAC; mail outbox content is AES-256-GCM
  encrypted and authenticated against the random challenge ID. No raw code in
  database rows, responses, application logs or diagnostic payloads.
- Durable PostgreSQL request limits: 60-second resend cooldown and 5 requests/hour
  per normalized email HMAC; identical limits for nonexistent accounts.
- At most 5 failed code checks per challenge. Failed attempts commit even though
  the endpoint returns an error; resend replaces the old challenge.
- Password update, session-version increment, refresh revocation and challenge
  consumption share one transaction with row locks. Pre-reset in-flight login
  or refresh cannot issue a refresh token against a new user version.
- The original recovery slice did not revoke already-issued access JWTs immediately. On pinned master 1138d428, [JwtStrategy](../apps/backend/src/modules/auth/jwt.strategy.ts) validates the current credential epoch and [the socket sweep](../apps/backend/src/modules/auth/socket-epoch-sweep.ts) reconciles passive sessions on a 10-second interval. Stale credentials fail subsequent checks; this is not instantaneous cancellation or a guaranteed delivery-time deadline. See [revocation gate](qa/NEXUS_ACCESS_TOKEN_REVOCATION_GATE.md) for deployment and installed-client reconnect acceptance.
- Delivery may be duplicated after an ambiguous transport failure, crash, or
  lost acknowledgement. Only the latest challenge works. A claim has a
  60-second lease and at most 3 claims total. Transient failures (408, 429,
  5xx, network or timeout) use 30/60-second backoff, extended by Retry-After
  (bounded by the 15-minute lifetime). Permanent provider errors, unknown
  errors and decryption failures stop delivery for that challenge when
  persistence succeeds. Encrypted payload is cleared on acceptance, terminal
  failure or retry exhaustion when persistence succeeds; expired rows are
  purged by the worker. The claim query reserves 10 seconds for transport; no
  retry is scheduled with insufficient remaining lifetime. The reset challenge
  itself is not deleted by a delivery failure.
- HTTP 202 means provider acceptance, not inbox delivery. After acceptance,
  only the claim-guarded acknowledgement is retried once immediately. If both
  updates fail, leave the lease and stop the poll; later lease recovery may
  resend the same code. No exactly-once guarantee is implied.
- Structured logs distinguish decryption, provider, outbox acknowledgement and
  retry-state update failures. Fields are fixed event/stage/reason, attempt,
  HTTP status, bounded retry delay and a hash of the random challenge ID.
  No recipient, code, key, raw error, provider body or header is logged.
  A retryable flag describes classification, not proof of a scheduled retry;
  the database also checks attempt count and expiry.
- Mobile shows generic request confirmation, a resend countdown, inline
  validation/errors and success. Returning to login clears recovery state;
  request IDs prevent late responses from reopening a dismissed flow. Passwords
  and reset codes are not stored in Redux state or persistent storage.

## Verification

- Backend service/DTO tests cover generic responses, limits, configuration,
  attempts, expiry predicates, transactional consumption/revocation, authenticated
  encryption, outbox claims, delivery failures and refresh-version rejection.
- Mobile reducer and UI tests cover request → code → success, confirmation,
  unavailable delivery, duplicate requests and dismissed-request races.
- `apps/backend/scripts/test-password-reset-sql.cjs` exercises the real SQL and
  services against isolated PostgreSQL WASM, including migration reapplication,
  outbox delivery, lockout, resend, replay, expiry, old password/refresh rejection
  and login with the new password. To run without changing app dependencies:

```sh
RESET_QA_DIR=$(mktemp -d)
npm install --prefix "$RESET_QA_DIR" --ignore-scripts --no-audit --no-fund @electric-sql/pglite
RESET_SQL_QA_MODULE="$RESET_QA_DIR/node_modules/@electric-sql/pglite" node apps/backend/scripts/test-password-reset-sql.cjs
```

SendGrid transport follows its official Mail Send API:
https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send
