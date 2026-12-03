-- Overlay after the Gate 2.3C manifest. The roles must already exist.
REVOKE INSERT, UPDATE ON public.users FROM nexus_staging_runtime;
GRANT INSERT (email, password_hash, display_name, visibility, date_of_birth,
  avatar_url, google_id, verification_level, email_verified_at) ON public.users TO nexus_staging_runtime;
GRANT UPDATE (google_id, verification_level, email_verified_at, updated_at, date_of_birth, visibility,
  password_hash, auth_version, phone, phone_verified_at, display_name, bio, occupation,
  show_occupation, avatar_url, cover_url, goals, interests, hometown_city, hometown_country,
  show_age, show_hometown, gender, gender_self_describe, sexual_orientation,
  orientation_self_describe, nationality, show_gender, show_orientation, show_nationality,
  open_to_dating, seeking_genders, friends_see_online_status, location, location_h3_r4,
  location_h3_r5, location_h3_r6, location_h3_r7, location_h3_r8, location_h3_r9, location_h3_r10,
  story_suspended_until, subscription_tier, stripe_subscription_id, stripe_customer_id)
  ON public.users TO nexus_staging_runtime;

REVOKE SELECT, INSERT, UPDATE ON public.refresh_tokens FROM nexus_staging_runtime;
GRANT SELECT (id, user_id, token_hash, family, expires_at, revoked_at, auth_version),
  INSERT (user_id, token_hash, family, expires_at, auth_version), UPDATE (revoked_at)
  ON public.refresh_tokens TO nexus_staging_runtime;
-- Runtime registers and prunes device tokens, persists opt-outs and consumes caps.
REVOKE SELECT, INSERT, UPDATE ON public.device_tokens, public.notification_preferences,
  public.notification_frequency_caps FROM nexus_staging_runtime;
GRANT SELECT (user_id, token, last_seen_at),
  INSERT (user_id, platform, token, last_seen_at), UPDATE (last_seen_at)
  ON public.device_tokens TO nexus_staging_runtime;
GRANT SELECT (user_id, channel, enabled),
  INSERT (user_id, channel, enabled, updated_at), UPDATE (enabled, updated_at)
  ON public.notification_preferences TO nexus_staging_runtime;
GRANT SELECT (user_id, channel, window_bucket, send_count, expires_at),
  INSERT (user_id, channel, window_bucket, send_count, expires_at, updated_at),
  UPDATE (send_count, expires_at, updated_at)
  ON public.notification_frequency_caps TO nexus_staging_runtime;
-- Recovery reads challenge state, claims the encrypted outbox and prunes expiry.
REVOKE SELECT, INSERT, UPDATE ON public.password_reset_requests, public.password_reset_rate_limits
  FROM nexus_staging_runtime;
GRANT SELECT (user_id, id, code_hash, attempts, expires_at, delivery_ciphertext, delivery_attempts,
    next_delivery_at, delivery_claim, delivery_lease_until),
  INSERT (user_id, id, code_hash, expires_at, delivery_ciphertext),
  UPDATE (id, code_hash, attempts, expires_at, requested_at, delivery_ciphertext,
    delivery_attempts, next_delivery_at, delivery_claim, delivery_lease_until)
  ON public.password_reset_requests TO nexus_staging_runtime;
GRANT SELECT (subject_hash, window_started_at, request_count, cooldown_until, updated_at),
  INSERT (subject_hash, window_started_at, request_count, cooldown_until, updated_at),
  UPDATE (window_started_at, request_count, cooldown_until, updated_at)
  ON public.password_reset_rate_limits TO nexus_staging_runtime;
REVOKE SELECT, INSERT, UPDATE ON public.content_abuse_reports, public.user_id_verifications
  FROM nexus_staging_runtime;
GRANT INSERT (reporter_id, target_type, target_id, reason),
  SELECT (reporter_id, target_type, target_id, reason, status), UPDATE (reason)
  ON public.content_abuse_reports TO nexus_staging_runtime;

REVOKE SELECT ON public.event_review_reports FROM nexus_staging_runtime;
GRANT SELECT (review_id, reporter_id) ON public.event_review_reports TO nexus_staging_runtime;

REVOKE SELECT, INSERT, UPDATE ON public.stories FROM nexus_staging_runtime;
GRANT SELECT (id, author_id, media_url, media_type, caption, location_h3_r7,
  location_h3_r8, location_h3_r9, location_h3_r10, approx_lat, approx_lng,
  expires_at, created_at, deleted_at, view_count, reaction_count),
  INSERT (author_id, media_url, media_type, caption, location, location_h3_r4,
  location_h3_r5, location_h3_r6, location_h3_r7, location_h3_r8, location_h3_r9,
  location_h3_r10, approx_lat, approx_lng, expires_at),
  UPDATE (view_count, reaction_count, deleted_at) ON public.stories TO nexus_staging_runtime;

GRANT USAGE ON SCHEMA public TO nexus_staging_moderation;
GRANT SELECT (id, reporter_id, target_type, target_id, reason, status, created_at, reviewed_at),
  UPDATE (status, reviewed_by, reviewed_at, review_note)
  ON public.content_abuse_reports TO nexus_staging_moderation;
GRANT SELECT (id, author_id, caption, media_url, moderated_at), UPDATE (moderated_at)
  ON public.stories TO nexus_staging_moderation;
GRANT SELECT (id, display_name, id_verified_at, verification_level), UPDATE (id_verification_status, id_verified_at, verification_level, updated_at)
  ON public.users TO nexus_staging_moderation;
GRANT SELECT (id, review_id, reason, created_at) ON public.event_review_reports TO nexus_staging_moderation;
GRANT SELECT (id, event_id, hidden_at), UPDATE (hidden_at) ON public.event_reviews TO nexus_staging_moderation;
-- Row lock used by event review mutation to serialize against regular review edits.
GRANT SELECT (id), UPDATE (updated_at) ON public.events TO nexus_staging_moderation;
GRANT SELECT (id, user_id, selfie_url, id_front_url, id_back_url, status,
  created_at, reviewed_by, reviewed_at, rejection_reason, face_similarity,
  selfie_face_count, id_front_face_count, selfie_face_confidence, id_front_face_confidence,
  rekognition_status, rekognition_error, rekognition_at),
  INSERT (user_id, selfie_url, id_front_url, id_back_url, status, face_similarity,
  selfie_face_count, id_front_face_count, selfie_face_confidence, id_front_face_confidence,
  rekognition_status, rekognition_error, rekognition_at),
  UPDATE (status, reviewed_by, reviewed_at, rejection_reason)
  ON public.user_id_verifications TO nexus_staging_moderation;

GRANT USAGE ON SCHEMA account_cleanup TO nexus_staging_deletion_worker, nexus_staging_account_cleanup;
GRANT INSERT (user_id) ON account_cleanup.jobs TO nexus_staging_deletion_worker;
GRANT SELECT (user_id, available_at, lease_token, lease_until, attempts),
  UPDATE (available_at, lease_token, lease_until, attempts), DELETE
  ON account_cleanup.jobs TO nexus_staging_account_cleanup;

-- Contact verification still writes verification_level. Keep the ID/selfie
-- transitions behind the moderation identity even on that shared column.
CREATE FUNCTION account_cleanup.protect_verification_level() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  moderation_levels CONSTANT text[] := ARRAY['selfie', 'id'];
BEGIN
  IF current_user = 'nexus_staging_runtime' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.verification_level::text = ANY(moderation_levels) THEN
        RAISE EXCEPTION 'Restricted verification transition' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.verification_level IS DISTINCT FROM OLD.verification_level
      AND (NEW.verification_level::text = ANY(moderation_levels)
           OR OLD.verification_level::text = ANY(moderation_levels)) THEN
      RAISE EXCEPTION 'Restricted verification transition' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION account_cleanup.protect_verification_level() FROM PUBLIC;
CREATE TRIGGER gate23e_protect_verification_level
  BEFORE INSERT OR UPDATE OF verification_level ON public.users
  FOR EACH ROW EXECUTE FUNCTION account_cleanup.protect_verification_level();
