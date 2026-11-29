BEGIN;
SET LOCAL lock_timeout='15s';
ALTER TABLE membership_plans ADD COLUMN IF NOT EXISTS discount_percent INTEGER NOT NULL DEFAULT 0 CHECK(discount_percent BETWEEN 0 AND 99);
ALTER TABLE membership_plans ADD COLUMN IF NOT EXISTS discount_ends_on DATE;
COMMIT;
