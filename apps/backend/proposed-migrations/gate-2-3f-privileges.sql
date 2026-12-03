-- Gate 2.3F draft overlay. Provision the billing and story-operations roles NOLOGIN through the
-- existing role inventory before applying. Rehearsal creates disposable roles.
BEGIN;

REVOKE UPDATE (deleted_at) ON public.stories FROM nexus_staging_runtime;

CREATE FUNCTION public.nexus_remove_owned_story(story_id uuid, actor_id uuid)
RETURNS TABLE (id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
  UPDATE public.stories AS s SET deleted_at = now()
  WHERE s.id = story_id AND s.author_id = actor_id AND s.deleted_at IS NULL
  RETURNING s.id
$$;

CREATE FUNCTION public.nexus_expire_stories()
RETURNS TABLE (id uuid, media_url text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$
  UPDATE public.stories AS s SET deleted_at = now()
  WHERE s.deleted_at IS NULL AND s.expires_at < now()
  RETURNING s.id, s.media_url
$$;

REVOKE ALL ON FUNCTION public.nexus_remove_owned_story(uuid, uuid),
  public.nexus_expire_stories() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.nexus_remove_owned_story(uuid, uuid),
  public.nexus_expire_stories() TO nexus_staging_story_operations;
GRANT USAGE ON SCHEMA public TO nexus_staging_story_operations;

REVOKE UPDATE (subscription_tier, stripe_subscription_id, stripe_customer_id)
  ON public.users FROM nexus_staging_runtime;
REVOKE SELECT ON public.users FROM nexus_staging_runtime;
DO $$
DECLARE
  columns text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO columns
  FROM pg_catalog.pg_attribute
  WHERE attrelid = 'public.users'::regclass AND attnum > 0 AND NOT attisdropped
    AND attname NOT IN ('stripe_customer_id', 'stripe_subscription_id');
  EXECUTE format('GRANT SELECT (%s) ON public.users TO nexus_staging_runtime', columns);
END
$$;
REVOKE SELECT (stripe_customer_id, stripe_subscription_id)
  ON public.users FROM nexus_staging_runtime;

GRANT USAGE ON SCHEMA public TO nexus_staging_billing;
GRANT SELECT (id, deleted_at, email, display_name, stripe_customer_id),
  UPDATE (subscription_tier, stripe_subscription_id, stripe_customer_id, updated_at)
  ON public.users TO nexus_staging_billing;

ALTER TABLE account_cleanup.jobs
  ADD COLUMN enqueued_at timestamptz NOT NULL DEFAULT clock_timestamp();
GRANT SELECT (enqueued_at) ON account_cleanup.jobs TO nexus_staging_account_cleanup;

COMMIT;
