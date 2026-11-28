BEGIN;
SELECT pg_advisory_xact_lock(hashtext('xsmb-payment-security-v1'));

ALTER TABLE cms_users ADD COLUMN IF NOT EXISTS membership_expires_at TIMESTAMPTZ;
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS plan_duration_days INTEGER;
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS payment_instructions JSONB;
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

-- Legacy orders have no duration snapshot; use the plan duration at upgrade time.
UPDATE payment_requests r SET plan_duration_days = p.duration_days
FROM membership_plans p WHERE p.id = r.plan_id AND r.plan_duration_days IS NULL;
ALTER TABLE payment_requests ALTER COLUMN plan_duration_days SET NOT NULL;
DO $$ BEGIN
  ALTER TABLE payment_requests ADD CONSTRAINT payment_requests_duration_positive CHECK (plan_duration_days > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

UPDATE payment_requests SET reviewed_at = updated_at
WHERE status IN ('approved', 'rejected') AND reviewed_at IS NULL;

-- Purchased plans start at the last matching approval. Direct admin grants
-- without a matching approved order receive one term starting at upgrade time.
UPDATE cms_users u SET membership_expires_at =
  COALESCE((SELECT MAX(r.reviewed_at) FROM payment_requests r
    WHERE r.member_id = u.id AND r.plan_id = u.membership_plan_id AND r.status = 'approved'), NOW())
  + p.duration_days * INTERVAL '1 day'
FROM membership_plans p
WHERE p.id = u.membership_plan_id AND u.membership_expires_at IS NULL;
CREATE INDEX IF NOT EXISTS payment_requests_member_status_idx ON payment_requests(member_id, status, id DESC);

-- Repair legacy pointers that were set when a draft was merely created.
UPDATE cms_users u SET pending_membership_plan_id =
  (SELECT plan_id FROM payment_requests r WHERE r.member_id = u.id AND r.status = 'pending'
   ORDER BY r.created_at DESC, r.id DESC LIMIT 1)
WHERE u.pending_membership_plan_id IS DISTINCT FROM
  (SELECT plan_id FROM payment_requests r WHERE r.member_id = u.id AND r.status = 'pending'
   ORDER BY r.created_at DESC, r.id DESC LIMIT 1);
COMMIT;
