BEGIN;
SET LOCAL lock_timeout='15s';
CREATE TABLE IF NOT EXISTS member_google_identities (
  member_id BIGINT PRIMARY KEY REFERENCES cms_users(id) ON DELETE CASCADE,
  issuer TEXT NOT NULL,
  subject UUID NOT NULL,
  google_subject TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(issuer,subject),
  UNIQUE(issuer,google_subject)
);
CREATE TABLE IF NOT EXISTS member_google_attempts (
  state_hash TEXT PRIMARY KEY,
  verifier TEXT NOT NULL,
  origin TEXT NOT NULL,
  member_id BIGINT REFERENCES cms_users(id) ON DELETE CASCADE,
  session_hash TEXT,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '10 minutes'
);
COMMIT;
