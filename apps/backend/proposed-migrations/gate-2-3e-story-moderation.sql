-- Gate 2.3E draft. Apply in the disposable migration search path.
ALTER TABLE stories ADD COLUMN moderated_at timestamptz;
ALTER TABLE stories ADD CONSTRAINT stories_moderated_stays_deleted
  CHECK (moderated_at IS NULL OR deleted_at IS NOT NULL);

CREATE FUNCTION mark_story_deleted_on_moderation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.moderated_at IS NOT NULL THEN
    NEW.deleted_at := COALESCE(OLD.deleted_at, NEW.moderated_at);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION mark_story_deleted_on_moderation() FROM PUBLIC;
CREATE TRIGGER mark_story_deleted_on_moderation
  BEFORE UPDATE OF moderated_at ON stories
  FOR EACH ROW EXECUTE FUNCTION mark_story_deleted_on_moderation();
