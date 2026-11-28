BEGIN;
ALTER TABLE cms_users ADD COLUMN IF NOT EXISTS phone TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS cms_users_phone_unique ON cms_users(phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cms_users_username_lower_unique ON cms_users(LOWER(username));
COMMIT;
