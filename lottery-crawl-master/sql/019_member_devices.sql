BEGIN;
SET LOCAL lock_timeout='15s';
ALTER TABLE cms_users ADD COLUMN IF NOT EXISTS device_locked_at TIMESTAMPTZ;
ALTER TABLE cms_users ADD COLUMN IF NOT EXISTS device_lock_ip TEXT;
CREATE TABLE IF NOT EXISTS member_devices (
 member_id BIGINT NOT NULL REFERENCES cms_users(id) ON DELETE CASCADE,
 device_hash TEXT NOT NULL,
 first_ip TEXT NOT NULL,
 last_ip TEXT NOT NULL,
 user_agent TEXT NOT NULL,
 first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(member_id,device_hash)
);
CREATE TABLE IF NOT EXISTS member_sessions (
 member_id BIGINT PRIMARY KEY REFERENCES cms_users(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE,
 device_hash TEXT NOT NULL,
 expires_at TIMESTAMPTZ NOT NULL,
 FOREIGN KEY(member_id,device_hash) REFERENCES member_devices(member_id,device_hash) ON DELETE CASCADE
);
COMMIT;
