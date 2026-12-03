BEGIN;

CREATE TABLE account_cleanup.story_removal_requests (
  token_hash bytea PRIMARY KEY,
  story_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '30 seconds')
);
CREATE INDEX story_removal_requests_expiry_idx
  ON account_cleanup.story_removal_requests (expires_at);
REVOKE ALL ON account_cleanup.story_removal_requests FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA account_cleanup TO nexus_staging_runtime;
GRANT INSERT (token_hash, story_id, actor_id)
  ON account_cleanup.story_removal_requests TO nexus_staging_runtime;

DROP FUNCTION public.nexus_remove_owned_story(uuid, uuid);
CREATE FUNCTION public.nexus_remove_owned_story(removal_token uuid)
RETURNS TABLE (id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
  WITH request AS (
    DELETE FROM account_cleanup.story_removal_requests AS r
    WHERE r.token_hash = sha256(convert_to(removal_token::text, 'UTF8'))
      AND r.expires_at > clock_timestamp()
    RETURNING r.story_id, r.actor_id
  )
  UPDATE public.stories AS s SET deleted_at = now()
  FROM request
  WHERE s.id = request.story_id AND s.author_id = request.actor_id AND s.deleted_at IS NULL
  RETURNING s.id
$$;
REVOKE ALL ON FUNCTION public.nexus_remove_owned_story(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.nexus_remove_owned_story(uuid) TO nexus_staging_story_operations;

CREATE OR REPLACE FUNCTION public.nexus_expire_stories()
RETURNS TABLE (id uuid, media_url text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
  WITH expired_requests AS (
    DELETE FROM account_cleanup.story_removal_requests WHERE expires_at <= clock_timestamp()
  )
  UPDATE public.stories AS s SET deleted_at = now()
  WHERE s.deleted_at IS NULL AND s.expires_at < now()
  RETURNING s.id, s.media_url
$$;

ALTER TABLE account_cleanup.jobs ADD COLUMN first_sweep_at timestamptz;
GRANT SELECT (first_sweep_at), UPDATE (first_sweep_at)
  ON account_cleanup.jobs TO nexus_staging_account_cleanup;

-- Discovery must apply the caller's underlying relation ACLs and RLS.
ALTER VIEW public.v_discoverable_entity SET (security_invoker = true);
REVOKE ALL ON public.v_discoverable_entity FROM PUBLIC, anon, authenticated, service_role;
REVOKE SELECT (id, kind, location, location_h3_r4, location_h3_r5, location_h3_r6,
  location_h3_r7, location_h3_r8, location_h3_r9, location_h3_r10, visibility, meta)
  ON public.v_discoverable_entity FROM PUBLIC, anon, authenticated, service_role;
REVOKE SELECT ON public.v_discoverable_entity FROM nexus_staging_runtime;
GRANT SELECT (id, kind, location, location_h3_r4, location_h3_r5, location_h3_r6,
  location_h3_r7, location_h3_r8, location_h3_r9, location_h3_r10, visibility, meta)
  ON public.v_discoverable_entity TO nexus_staging_runtime;

GRANT USAGE ON SCHEMA public TO nexus_staging_analytics_privacy;
GRANT SELECT (id, provider, kind, subject_hash, cutoff_at, status, next_attempt_at,
    created_at, updated_at, submission_id, attempts, provider_request_id, submitted_at),
  INSERT (provider, kind, cutoff_at),
  UPDATE (status, attempts, next_attempt_at, updated_at, provider_request_id,
    submitted_at, completed_at, last_error)
  ON public.analytics_external_deletion_requests TO nexus_staging_analytics_privacy;

REVOKE SELECT, INSERT, UPDATE ON public.device_tokens, public.notification_preferences,
  public.notification_frequency_caps FROM nexus_staging_runtime;
GRANT SELECT (user_id, token, last_seen_at), INSERT (user_id, platform, token, last_seen_at),
  UPDATE (last_seen_at) ON public.device_tokens TO nexus_staging_runtime;
GRANT SELECT (user_id, channel, enabled), INSERT (user_id, channel, enabled, updated_at),
  UPDATE (enabled, updated_at) ON public.notification_preferences TO nexus_staging_runtime;
GRANT SELECT (user_id, channel, window_bucket, send_count, expires_at),
  INSERT (user_id, channel, window_bucket, send_count, expires_at, updated_at),
  UPDATE (send_count, expires_at, updated_at)
  ON public.notification_frequency_caps TO nexus_staging_runtime;

ALTER TABLE public.users ADD COLUMN stripe_reconcile_generation bigint NOT NULL DEFAULT 0;
GRANT SELECT (stripe_reconcile_generation, subscription_tier, stripe_subscription_id),
  UPDATE (stripe_reconcile_generation) ON public.users TO nexus_staging_billing;

COMMIT;
