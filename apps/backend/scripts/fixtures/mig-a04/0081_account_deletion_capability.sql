-- Locked capability: the migration role cannot execute the destructive body.
-- Activation requires separately reviewed owner/worker provisioning; no role
-- creation, provider grants or login changes in this migration.
CREATE FUNCTION public.delete_account_atomic(subject uuid, expected_hash text, expected_epoch integer)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,extensions,pg_temp
AS $body$
DECLARE
  actual_hash text;
  actual_epoch integer;
BEGIN
  IF current_user <> 'nexus_account_deletion_owner' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=current_user
      AND NOT (r.rolcanlogin OR r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls OR r.rolreplication)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)
  ) THEN
    RAISE EXCEPTION 'Account deletion capability not activated' USING ERRCODE='42501';
  END IF;

  SELECT u.password_hash,u.auth_version INTO actual_hash,actual_epoch
    FROM public.users u WHERE u.id=subject AND u.deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF actual_hash IS DISTINCT FROM expected_hash OR actual_epoch IS DISTINCT FROM expected_epoch THEN
    RETURN 'credentials_changed';
  END IF;

  PERFORM c.id FROM public.conversations c JOIN public.conversation_members m ON m.conversation_id=c.id
    WHERE c.kind='group' AND m.user_id=subject AND m.left_at IS NULL ORDER BY c.id FOR UPDATE OF c;
  WITH successors AS (
    SELECT DISTINCT ON (m.conversation_id) m.conversation_id,m.user_id
      FROM public.conversation_members departing
      JOIN public.conversations c ON c.id=departing.conversation_id AND c.kind='group'
      JOIN public.conversation_members m ON m.conversation_id=c.id
      WHERE departing.user_id=subject AND departing.role='owner' AND departing.left_at IS NULL
        AND m.user_id<>subject AND m.left_at IS NULL
      ORDER BY m.conversation_id,CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,m.joined_at,m.user_id
  ) UPDATE public.conversation_members m SET role='owner' FROM successors s
    WHERE m.conversation_id=s.conversation_id AND m.user_id=s.user_id AND m.left_at IS NULL AND m.role<>'owner';

  PERFORM id FROM public.conversations WHERE kind='dm' AND subject=ANY(participant_ids) ORDER BY id FOR UPDATE;
  UPDATE public.waves SET conversation_id=NULL WHERE conversation_id IN
    (SELECT id FROM public.conversations WHERE kind='dm' AND subject=ANY(participant_ids));
  UPDATE public.user_id_verifications SET reviewed_by=NULL WHERE reviewed_by=subject;
  DELETE FROM public.conversations WHERE kind='dm' AND subject=ANY(participant_ids);
  INSERT INTO public.account_cleanup_outbox(user_id) VALUES(subject) ON CONFLICT DO NOTHING;
  DELETE FROM public.users WHERE id=subject;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account deletion did not remove subject'; END IF;
  RETURN 'deleted';
END;
$body$;
REVOKE ALL ON FUNCTION public.delete_account_atomic(uuid,text,integer) FROM PUBLIC;

-- Queue entries for a still-existing user must never be claimed or completed.
-- Existing lease protocol, bounded attempts and backoff remain unchanged.
CREATE OR REPLACE FUNCTION public.claim_account_cleanup()
RETURNS TABLE(user_id uuid, lease_token uuid)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH candidate AS (
    SELECT o.user_id FROM public.account_cleanup_outbox o
    WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=o.user_id)
      AND o.attempts<8 AND ((o.status='queued' AND o.next_attempt_at<=clock_timestamp())
      OR (o.status='leased' AND o.lease_until<=clock_timestamp()))
    ORDER BY o.next_attempt_at,o.user_id LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE public.account_cleanup_outbox o SET status='leased', attempts=o.attempts+1,
    lease_token=gen_random_uuid(), lease_until=clock_timestamp()+interval '10 minutes'
  FROM candidate c WHERE o.user_id=c.user_id RETURNING o.user_id,o.lease_token
$$;
CREATE OR REPLACE FUNCTION public.finish_account_cleanup(subject uuid, token uuid, succeeded boolean)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
  WITH changed AS (
    UPDATE public.account_cleanup_outbox o SET
      status=CASE WHEN succeeded THEN 'completed' WHEN o.attempts>=8 THEN 'failed' ELSE 'queued' END,
      completed_at=CASE WHEN succeeded THEN clock_timestamp() ELSE NULL END,
      next_attempt_at=clock_timestamp()+interval '1 minute'*power(2,o.attempts-1),
      lease_token=NULL,lease_until=NULL
    WHERE o.user_id=subject AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id=o.user_id)
      AND o.status='leased' AND o.lease_token=token
      AND o.lease_until>clock_timestamp() RETURNING 1
  ) SELECT EXISTS(SELECT 1 FROM changed)
$$;
REVOKE ALL ON FUNCTION public.claim_account_cleanup(),public.finish_account_cleanup(uuid,uuid,boolean) FROM PUBLIC;
