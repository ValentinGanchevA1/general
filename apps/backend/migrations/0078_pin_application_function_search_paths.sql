-- Pin resolution for the five application routines flagged by the staging
-- security advisor. Keep existing SECURITY INVOKER, owners and ACLs.
-- pg_catalog first; pg_temp last so temporary relations cannot shadow public.
ALTER FUNCTION public.g88_slugify(text)
  SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.enforce_event_review_update()
  SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.clear_event_attendee_pulse_share_on_non_going()
  SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.queue_posthog_subject_deletion()
  SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.sync_dm_conversation_members()
  SET search_path = pg_catalog, public, pg_temp;
