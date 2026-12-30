-- Synthetic subset of observed production shape. Never a migration.
-- Loaded ONLY by the guarded ephemeral PG17 integration test.
CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  date_of_birth date,
  visibility text NOT NULL DEFAULT 'public',
  open_to_dating boolean NOT NULL DEFAULT false,
  deleted_at timestamptz
);
CREATE TABLE public.schema_migrations (
  filename text PRIMARY KEY, applied_at timestamptz NOT NULL
);
CREATE TABLE public.conversations (id uuid PRIMARY KEY);
CREATE TABLE public.conversation_members (
  conversation_id uuid REFERENCES public.conversations(id),
  user_id uuid REFERENCES public.users(id),
  PRIMARY KEY (conversation_id,user_id)
);
CREATE TABLE public.trade_offers (id uuid PRIMARY KEY);
CREATE TABLE public.user_strikes (id uuid PRIMARY KEY,user_id uuid REFERENCES public.users(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX user_strikes_user_created_idx ON public.user_strikes(user_id,created_at);
CREATE TABLE public.event_reviews (id uuid PRIMARY KEY,reviewer_id uuid REFERENCES public.users(id),rating integer CHECK(rating BETWEEN 1 AND 5));
CREATE TABLE public.event_review_reports (id uuid PRIMARY KEY,review_id uuid REFERENCES public.event_reviews(id));
-- Marker trigger only; NOT a reconstruction of historical business logic.
CREATE FUNCTION public.enforce_event_review_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER event_review_write BEFORE UPDATE ON public.event_reviews FOR EACH ROW EXECUTE FUNCTION public.enforce_event_review_update();
CREATE TABLE public.analytics_subjects (id uuid PRIMARY KEY);
CREATE TABLE public.analytics_external_deletion_requests (id uuid PRIMARY KEY,subject_id uuid NOT NULL,status text NOT NULL DEFAULT 'pending',due_at timestamptz DEFAULT now());
CREATE INDEX synthetic_deletion_due_idx ON public.analytics_external_deletion_requests(due_at) WHERE status='pending';
-- Marker trigger only; never enqueues external work.
CREATE FUNCTION public.queue_posthog_subject_deletion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$;
CREATE TRIGGER analytics_subjects_queue_posthog_delete AFTER DELETE ON public.analytics_subjects FOR EACH ROW EXECUTE FUNCTION public.queue_posthog_subject_deletion();
CREATE TABLE public.realtime_room_revocations (
  id uuid PRIMARY KEY,conversation_id uuid NOT NULL REFERENCES public.conversations(id),
  user_id uuid NOT NULL REFERENCES public.users(id),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), completed_at timestamptz
);
CREATE INDEX realtime_room_revocations_pending ON public.realtime_room_revocations(id) WHERE completed_at IS NULL;
CREATE TABLE public.content_abuse_reports (
  id uuid PRIMARY KEY,target_type text NOT NULL CONSTRAINT content_abuse_reports_target_type_check CHECK(target_type IN ('user','event_question')),
  reason text NOT NULL CONSTRAINT content_abuse_reports_reason_check CHECK(reason IN ('harassment','child_safety')),
  status text NOT NULL DEFAULT 'open'
);
CREATE INDEX content_abuse_reports_priority_queue_idx ON public.content_abuse_reports(reason) WHERE status='open';
CREATE TABLE public.event_questions (id uuid PRIMARY KEY,event_id uuid NOT NULL,deleted_at timestamptz);
CREATE INDEX event_questions_visible_event_idx ON public.event_questions(event_id) WHERE deleted_at IS NULL;
CREATE TABLE public.dating_matches (id uuid PRIMARY KEY,conversation_id uuid REFERENCES public.conversations(id));
CREATE INDEX dating_matches_conversation_id_idx ON public.dating_matches(conversation_id) WHERE conversation_id IS NOT NULL;
CREATE TABLE public.personal_labels (id uuid PRIMARY KEY);
CREATE TABLE public.user_personal_labels (user_id uuid REFERENCES public.users(id),label_id uuid REFERENCES public.personal_labels(id),PRIMARY KEY(user_id,label_id));
CREATE TABLE public.personal_label_proposals (id uuid PRIMARY KEY,user_id uuid REFERENCES public.users(id));
CREATE TABLE public.user_terms_acceptances (
  user_id uuid NOT NULL REFERENCES public.users(id),terms_version text NOT NULL,
  accepted_at timestamptz NOT NULL,channel text NOT NULL,PRIMARY KEY(user_id,terms_version)
);
