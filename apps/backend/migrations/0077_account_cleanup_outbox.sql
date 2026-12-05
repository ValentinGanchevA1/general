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

CREATE FUNCTION public.claim_account_cleanup()
RETURNS TABLE(user_id uuid, lease_token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH candidate AS (
    SELECT o.user_id FROM public.account_cleanup_outbox o
    WHERE o.attempts<8 AND ((o.status='queued' AND o.next_attempt_at<=clock_timestamp())
      OR (o.status='leased' AND o.lease_until<=clock_timestamp()))
    ORDER BY o.next_attempt_at,o.user_id LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.account_cleanup_outbox o SET status='leased', attempts=o.attempts+1,
    lease_token=gen_random_uuid(), lease_until=clock_timestamp()+interval '10 minutes'
  FROM candidate c WHERE o.user_id=c.user_id RETURNING o.user_id,o.lease_token
$$;
CREATE FUNCTION public.finish_account_cleanup(subject uuid, token uuid, succeeded boolean)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH changed AS (
    UPDATE public.account_cleanup_outbox o SET
      status=CASE WHEN succeeded THEN 'completed' WHEN o.attempts>=8 THEN 'failed' ELSE 'queued' END,
      completed_at=CASE WHEN succeeded THEN clock_timestamp() ELSE NULL END,
      next_attempt_at=clock_timestamp()+interval '1 minute'*power(2,o.attempts-1),
      lease_token=NULL,lease_until=NULL
    WHERE o.user_id=subject AND o.status='leased' AND o.lease_token=token
      AND o.lease_until>clock_timestamp() RETURNING 1
  ) SELECT EXISTS(SELECT 1 FROM changed)
$$;
CREATE FUNCTION public.reap_account_cleanup()
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH expired AS (
    SELECT o.user_id FROM public.account_cleanup_outbox o WHERE o.status='leased'
      AND o.attempts=8 AND o.lease_until<=clock_timestamp()
    ORDER BY o.lease_until,o.user_id LIMIT 100 FOR UPDATE SKIP LOCKED
  ), changed AS (
    UPDATE public.account_cleanup_outbox o SET status='failed',lease_token=NULL,lease_until=NULL
    FROM expired e WHERE o.user_id=e.user_id RETURNING 1
  ) SELECT count(*)::integer FROM changed
$$;
REVOKE ALL ON FUNCTION public.claim_account_cleanup(),public.finish_account_cleanup(uuid,uuid,boolean),public.reap_account_cleanup() FROM PUBLIC;
