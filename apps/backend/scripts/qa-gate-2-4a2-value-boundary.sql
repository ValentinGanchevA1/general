-- Gate 2.4A.2 proposal. Loaded ONLY by the guarded disposable rehearsal.
-- Not a migration or authorization to change Supabase.
-- INVOKER functions: the worker gets only submission user/status metadata, not media.
GRANT SELECT(phone) ON public.users TO nexus_staging_verification_worker;
GRANT SELECT(user_id,status) ON public.user_id_verifications TO nexus_staging_verification_worker;

CREATE FUNCTION public.qa_guard_verification_writer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user <> 'nexus_staging_verification_worker' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.verification_level::text <> 'email' OR NEW.email_verified_at IS DISTINCT FROM now()
      OR NEW.google_id IS NULL OR NEW.id_verification_status::text <> 'none'
      OR NEW.id_verified_at IS NOT NULL OR NEW.phone_verified_at IS NOT NULL
      OR NEW.phone IS NOT NULL OR NEW.visibility::text <> 'private' THEN
      RAISE EXCEPTION 'verification writer insert outside allowed state' USING ERRCODE='42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'verification writer cannot modify deleted account' USING ERRCODE='42501';
  END IF;
  IF NEW.id_verified_at IS DISTINCT FROM OLD.id_verified_at OR
     (NEW.id_verification_status IS DISTINCT FROM OLD.id_verification_status AND NOT (
       OLD.id_verification_status::text IN ('none','rejected') AND NEW.id_verification_status::text='pending'
       AND EXISTS (SELECT 1 FROM public.user_id_verifications v WHERE v.user_id=NEW.id AND v.status='pending')
     )) THEN
    RAISE EXCEPTION 'verification writer cannot make ID decisions' USING ERRCODE='42501';
  END IF;
  IF NEW.verification_level IS DISTINCT FROM OLD.verification_level AND NOT (
      (OLD.verification_level::text='none' AND NEW.verification_level::text IN ('email','phone'))
      OR (OLD.verification_level::text='email' AND NEW.verification_level::text='phone')
    ) THEN
    RAISE EXCEPTION 'verification writer cannot promote or downgrade outside OTP ladder' USING ERRCODE='42501';
  END IF;
  IF NEW.email_verified_at IS DISTINCT FROM OLD.email_verified_at AND NOT (
      OLD.email_verified_at IS NULL AND NEW.email_verified_at IS NOT DISTINCT FROM now()
    ) THEN
    RAISE EXCEPTION 'invalid email verification timestamp' USING ERRCODE='42501';
  END IF;
  IF NEW.phone_verified_at IS DISTINCT FROM OLD.phone_verified_at AND NOT (
      NEW.phone IS NOT NULL AND NEW.phone_verified_at IS NOT DISTINCT FROM now()
      AND (OLD.phone_verified_at IS NULL OR NEW.phone IS DISTINCT FROM OLD.phone)
    ) THEN
    RAISE EXCEPTION 'invalid phone verification timestamp' USING ERRCODE='42501';
  END IF;
  IF NEW.phone IS DISTINCT FROM OLD.phone AND (NEW.phone IS NULL OR NEW.phone_verified_at IS DISTINCT FROM now()) THEN
    RAISE EXCEPTION 'phone change must be freshly verified' USING ERRCODE='42501';
  END IF;
  IF NEW.google_id IS DISTINCT FROM OLD.google_id AND (OLD.google_id IS NOT NULL OR NEW.google_id IS NULL OR NEW.email_verified_at IS NULL) THEN
    RAISE EXCEPTION 'invalid Google association transition' USING ERRCODE='42501';
  END IF;
  IF (NEW.verification_level::text='email' AND NEW.email_verified_at IS NULL)
      OR (NEW.verification_level::text='phone' AND (NEW.phone IS NULL OR NEW.phone_verified_at IS NULL)) THEN
    RAISE EXCEPTION 'verification level requires matching evidence fields' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.qa_guard_verification_writer() FROM PUBLIC;
CREATE TRIGGER qa_guard_verification_writer BEFORE INSERT OR UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.qa_guard_verification_writer();

CREATE FUNCTION public.qa_guard_pending_submission() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF current_user <> 'nexus_staging_verification_worker' THEN RETURN NEW; END IF;
  -- Serialize against other submissions/decisions. An AFTER INSERT trigger makes
  -- even direct writer INSERTs update the matching user atomically.
  PERFORM id FROM public.users WHERE id=NEW.user_id AND deleted_at IS NULL
    AND id_verification_status::text IN ('none','rejected') FOR UPDATE;
  IF NOT FOUND OR NEW.status::text <> 'pending' THEN
    RAISE EXCEPTION 'user cannot submit another pending ID review' USING ERRCODE='42501';
  END IF;
  UPDATE public.users SET id_verification_status='pending' WHERE id=NEW.user_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.qa_guard_pending_submission() FROM PUBLIC;
CREATE TRIGGER qa_guard_pending_submission AFTER INSERT ON public.user_id_verifications
FOR EACH ROW EXECUTE FUNCTION public.qa_guard_pending_submission();
