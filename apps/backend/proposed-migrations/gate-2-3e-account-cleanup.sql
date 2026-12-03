-- Gate 2.3E draft. Apply only in the disposable rehearsal.
CREATE SCHEMA account_cleanup;
REVOKE ALL ON SCHEMA account_cleanup FROM PUBLIC;

CREATE TABLE account_cleanup.jobs (
  user_id uuid PRIMARY KEY,
  available_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '10 minutes'),
  lease_token uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  CHECK ((lease_token IS NULL) = (lease_until IS NULL))
);
REVOKE ALL ON TABLE account_cleanup.jobs FROM PUBLIC;
CREATE INDEX account_cleanup_ready_idx ON account_cleanup.jobs (available_at, user_id);
