-- MIG-DEC-02: validation-only durable story storage registry/outbox.
-- Activation needs separately reviewed dedicated owner and restricted worker ACL.
-- No login creation, provider grants, historical data rewriting or remote execution.
-- The migration runner executes each SQL file in one transaction.
LOCK TABLE public.stories IN SHARE ROW EXCLUSIVE MODE;

CREATE FUNCTION public.story_cleanup_object_key(subject uuid, reference text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT
SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN length(reference)<=2048 THEN
    (regexp_match(reference,
      '^https://[a-z0-9][a-z0-9.-]*[.]s3[.][a-z0-9-]+[.]amazonaws[.]com/(stories/'
      || subject::text || '/[A-Za-z0-9_-]+[.](jpg|png|webp|heic|mp4|mov))$'))[1]
    ELSE NULL END
$$;

-- Fail closed rather than guessing ownership or deleting legacy malformed URLs.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.stories s
      WHERE public.story_cleanup_object_key(s.author_id,s.media_url) IS NULL) THEN
    RAISE EXCEPTION 'Story storage references require reconciliation before migration';
  END IF;
END;
$$;

CREATE TABLE public.story_storage_cleanup_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id uuid NOT NULL,
  media_url text NOT NULL UNIQUE,
  object_key text NOT NULL,
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live','queued','leased','completed','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_token uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  CHECK ((status='leased') = (lease_token IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
  CHECK ((status='completed') = (completed_at IS NOT NULL)),
  CHECK (status<>'live' OR attempts=0),
  CHECK (public.story_cleanup_object_key(author_id,media_url) IS NOT NULL
     AND object_key=public.story_cleanup_object_key(author_id,media_url))
);
-- No foreign key: cleanup intent survives account and story deletion.
CREATE INDEX story_storage_cleanup_due_idx ON public.story_storage_cleanup_outbox(next_attempt_at,id) WHERE status='queued';
CREATE INDEX story_storage_cleanup_lease_idx ON public.story_storage_cleanup_outbox(lease_until,id) WHERE status='leased';
CREATE INDEX stories_storage_reference_idx ON public.stories(media_url) WHERE deleted_at IS NULL;

-- Existing duplicate references for one owner become one job. Active references
-- block claims until every referencing story is soft-deleted or removed.
INSERT INTO public.story_storage_cleanup_outbox(author_id,media_url,object_key,status)
SELECT s.author_id,s.media_url,public.story_cleanup_object_key(s.author_id,s.media_url),
  CASE WHEN bool_or(s.deleted_at IS NOT NULL) THEN 'queued' ELSE 'live' END
FROM public.stories s GROUP BY s.author_id,s.media_url;

REVOKE ALL ON public.story_storage_cleanup_outbox FROM PUBLIC;

CREATE FUNCTION public.assert_story_cleanup_owner()
RETURNS void LANGUAGE plpgsql
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF current_user <> 'nexus_story_cleanup_owner' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=current_user
      AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls OR r.rolreplication OR r.rolinherit)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid OR m.roleid=r.oid)
  ) THEN
    RAISE EXCEPTION 'Story cleanup capability not activated' USING ERRCODE='42501';
  END IF;
END;
$$;

CREATE FUNCTION public.register_story_storage()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE key_value text;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.media_url IS DISTINCT FROM OLD.media_url OR NEW.author_id IS DISTINCT FROM OLD.author_id
       OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Story storage identity is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM public.assert_story_cleanup_owner();
  key_value := public.story_cleanup_object_key(NEW.author_id,NEW.media_url);
  IF key_value IS NULL THEN
    RAISE EXCEPTION 'Invalid story storage reference' USING ERRCODE='23514';
  END IF;
  -- Permanent registry fence: no new reference may reuse an existing URL,
  -- including after a claim or completed deletion. Unique constraint serializes inserts.
  INSERT INTO public.story_storage_cleanup_outbox(author_id,media_url,object_key,status)
  VALUES(NEW.author_id,NEW.media_url,key_value,CASE WHEN NEW.deleted_at IS NULL THEN 'live' ELSE 'queued' END)
  ON CONFLICT(media_url) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Story storage reference already registered' USING ERRCODE='23505';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.enqueue_story_storage_cleanup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.deleted_at IS NOT NULL OR NEW.deleted_at IS NULL THEN RETURN NEW; END IF;
  END IF;
  PERFORM public.assert_story_cleanup_owner();
  UPDATE public.story_storage_cleanup_outbox o SET status='queued',next_attempt_at=clock_timestamp()
    WHERE o.media_url=OLD.media_url AND o.author_id=OLD.author_id AND o.status='live';
  IF NOT FOUND AND NOT EXISTS (
    SELECT 1 FROM public.story_storage_cleanup_outbox o
      WHERE o.media_url=OLD.media_url AND o.author_id=OLD.author_id
  ) THEN
    RAISE EXCEPTION 'Story storage registry entry missing';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER register_story_storage_before_write
BEFORE INSERT OR UPDATE ON public.stories FOR EACH ROW EXECUTE FUNCTION public.register_story_storage();
CREATE TRIGGER enqueue_story_storage_after_removal
AFTER UPDATE OR DELETE ON public.stories FOR EACH ROW EXECUTE FUNCTION public.enqueue_story_storage_cleanup();

CREATE FUNCTION public.claim_story_storage_cleanup()
RETURNS TABLE(job_id uuid,author_id uuid,media_url text,object_key text,lease_token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM public.assert_story_cleanup_owner();
  RETURN QUERY WITH candidate AS (
    SELECT o.id FROM public.story_storage_cleanup_outbox o
    WHERE o.attempts<8 AND ((o.status='queued' AND o.next_attempt_at<=clock_timestamp())
      OR (o.status='leased' AND o.lease_until<=clock_timestamp()))
      AND NOT EXISTS (SELECT 1 FROM public.stories s WHERE s.media_url=o.media_url AND s.deleted_at IS NULL)
    ORDER BY o.next_attempt_at,o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE public.story_storage_cleanup_outbox o SET status='leased',attempts=o.attempts+1,
    lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '10 minutes'
  FROM candidate c WHERE o.id=c.id
  RETURNING o.id,o.author_id,o.media_url,o.object_key,o.lease_token;
END;
$$;

CREATE FUNCTION public.finish_story_storage_cleanup(job uuid,token uuid,succeeded boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed integer;
BEGIN
  PERFORM public.assert_story_cleanup_owner();
  IF succeeded IS NULL THEN RAISE EXCEPTION 'Invalid cleanup outcome'; END IF;
  UPDATE public.story_storage_cleanup_outbox o SET
    status=CASE WHEN succeeded THEN 'completed' WHEN o.attempts>=8 THEN 'failed' ELSE 'queued' END,
    completed_at=CASE WHEN succeeded THEN clock_timestamp() ELSE NULL END,
    next_attempt_at=clock_timestamp()+interval '1 minute'*power(2,o.attempts-1),
    lease_token=NULL,lease_until=NULL
  WHERE o.id=job AND o.status='leased' AND o.lease_token=token AND o.lease_until>clock_timestamp()
    AND NOT EXISTS (SELECT 1 FROM public.stories s WHERE s.media_url=o.media_url AND s.deleted_at IS NULL);
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed=1;
END;
$$;

CREATE FUNCTION public.reap_story_storage_cleanup()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE changed integer;
BEGIN
  PERFORM public.assert_story_cleanup_owner();
  WITH expired AS (
    SELECT o.id FROM public.story_storage_cleanup_outbox o
    WHERE o.status='leased' AND o.attempts=8 AND o.lease_until<=clock_timestamp()
    ORDER BY o.lease_until,o.id LIMIT 100 FOR UPDATE OF o SKIP LOCKED
  )
  UPDATE public.story_storage_cleanup_outbox o SET status='failed',lease_token=NULL,lease_until=NULL
  FROM expired e WHERE o.id=e.id;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;

REVOKE ALL ON FUNCTION public.story_cleanup_object_key(uuid,text),
  public.assert_story_cleanup_owner(),public.register_story_storage(),
  public.enqueue_story_storage_cleanup(),public.claim_story_storage_cleanup(),
  public.finish_story_storage_cleanup(uuid,uuid,boolean),public.reap_story_storage_cleanup() FROM PUBLIC;
