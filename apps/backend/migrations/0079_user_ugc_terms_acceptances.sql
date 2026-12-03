-- Store hash-based acceptance separately from version-only user_terms_acceptances.
-- The server supplies accepted_at.
CREATE TABLE IF NOT EXISTS user_ugc_terms_acceptances (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  terms_version text NOT NULL CHECK (char_length(terms_version) BETWEEN 1 AND 64),
  terms_sha256 text NOT NULL CHECK (terms_sha256 ~ '^[a-f0-9]{64}$'),
  accepted_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, terms_version)
);
