-- INF-08 forward-only candidate. NOT a tracked migration or remote authorization.
-- Execute transactionally as the existing function owner in disposable CI only.
-- Preserve signatures, SECURITY INVOKER, volatility, parallel mode and trigger OIDs.

-- Source: 0023_slugify.sql (unchanged)
CREATE OR REPLACE FUNCTION public.g88_slugify(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT pg_catalog.regexp_replace(
           pg_catalog.regexp_replace(
             pg_catalog.regexp_replace(
               pg_catalog.regexp_replace(
                 pg_catalog.left(pg_catalog.btrim(pg_catalog.lower(coalesce(input, ''))), 30),
                 '[^a-z0-9[:space:]-]', '', 'g'),
               '[[:space:]]+', '-', 'g'),
             '-{2,}', '-', 'g'),
           '^-|-$', '', 'g');
$$;

-- Source: 0052_event_reviews.sql (unchanged)
CREATE OR REPLACE FUNCTION public.enforce_event_review_update() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at OR NEW.editable_until <> OLD.editable_until OR
     NEW.event_id <> OLD.event_id OR NEW.user_id <> OLD.user_id) THEN
    RAISE EXCEPTION 'review identity and deadline are immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.rating, NEW.tags, NEW.comment) IS DISTINCT FROM (OLD.rating, OLD.tags, OLD.comment)
     AND pg_catalog.clock_timestamp() >= OLD.editable_until THEN
    RAISE EXCEPTION 'review edit window closed' USING ERRCODE = 'P0409';
  END IF;
  IF pg_catalog.cardinality(NEW.tags) <> (SELECT pg_catalog.count(DISTINCT t) FROM pg_catalog.unnest(NEW.tags) t) THEN
    RAISE EXCEPTION 'review tags must be unique' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- Source: 0056_event_join_pulse_share.sql (unchanged)
CREATE OR REPLACE FUNCTION public.clear_event_attendee_pulse_share_on_non_going()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.status <> 'going' THEN
    NEW.pulse_shared_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

-- Source: 0062_posthog_deletion_queue.sql (unchanged)
CREATE OR REPLACE FUNCTION public.queue_posthog_subject_deletion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO public.analytics_external_deletion_requests (provider, kind, subject_hash)
  VALUES ('posthog', 'subject', OLD.subject_hash)
  ON CONFLICT DO NOTHING;
  RETURN OLD;
END;
$$;

-- Source: 0066_dm_conversation_membership_sync.sql (unchanged)
CREATE OR REPLACE FUNCTION public.sync_dm_conversation_members()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NEW.kind <> 'dm' THEN
    RETURN NEW;
  END IF;

  IF pg_catalog.array_length(NEW.participant_ids, 1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'DM conversation % must contain exactly two participants', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;

  -- A DM's active normalized membership must exactly mirror participant_ids.
  -- Preserve historical rows by soft-leaving any stale active member.
  UPDATE public.conversation_members
     SET left_at = pg_catalog.now()
   WHERE conversation_id = NEW.id
     AND left_at IS NULL
     AND NOT (user_id = ANY(NEW.participant_ids));

  -- Idempotently insert/reactivate both members. Do not overwrite role, muted,
  -- joined_at or read state for rows that already exist.
  INSERT INTO public.conversation_members (conversation_id, user_id, role, joined_at, left_at)
  SELECT NEW.id, participant_id, 'member', NEW.created_at, NULL
    FROM pg_catalog.unnest(NEW.participant_ids) AS participant_id
  ON CONFLICT (conversation_id, user_id)
  DO UPDATE SET left_at = NULL;

  RETURN NEW;
END;
$$;
