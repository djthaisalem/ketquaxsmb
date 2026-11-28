BEGIN;
CREATE TABLE IF NOT EXISTS member_test_access (
  member_id BIGINT PRIMARY KEY REFERENCES cms_users(id) ON DELETE CASCADE,
  plan_id BIGINT NOT NULL REFERENCES membership_plans(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
UPDATE membership_plans SET price=99000,updated_at=NOW() WHERE plan_key='week';
COMMIT;
