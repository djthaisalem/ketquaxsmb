BEGIN;
SET LOCAL lock_timeout='15s';
ALTER TABLE membership_plans ADD COLUMN IF NOT EXISTS discount_campaign_id BIGINT NOT NULL DEFAULT 1;
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS discount_campaign_id BIGINT;
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS discount_percent_snapshot INTEGER NOT NULL DEFAULT 0 CHECK(discount_percent_snapshot BETWEEN 0 AND 99);
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS original_amount INTEGER;
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS discount_sandbox BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS payment_requests_one_discount_per_campaign
 ON payment_requests(member_id,plan_id,discount_campaign_id,discount_sandbox)
 WHERE discount_percent_snapshot>0 AND discount_campaign_id IS NOT NULL AND status IN ('draft','pending','approved');
COMMIT;
