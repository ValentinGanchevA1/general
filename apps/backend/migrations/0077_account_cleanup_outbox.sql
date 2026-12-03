-- Durable account cleanup. No FK to users: the job survives account deletion.
-- No provider role grants here; reviewed separately before remote execution.
CREATE TABLE public.account_cleanup_outbox (
  user_id uuid PRIMARY KEY,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','leased','completed','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
  next_attempt_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '10 minutes'),
  lease_token uuid,
  lease_until timestamptz,
  completed_at timestamptz,
  CHECK ((status = 'leased') = (lease_token IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
CREATE INDEX account_cleanup_due_idx ON public.account_cleanup_outbox(next_attempt_at,user_id) WHERE status='queued';
CREATE INDEX account_cleanup_lease_idx ON public.account_cleanup_outbox(lease_until,user_id) WHERE status='leased';
REVOKE ALL ON public.account_cleanup_outbox FROM PUBLIC;
