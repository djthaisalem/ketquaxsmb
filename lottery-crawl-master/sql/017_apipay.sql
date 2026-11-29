BEGIN;
SET LOCAL lock_timeout = '15s';
ALTER TABLE payment_requests DROP CONSTRAINT IF EXISTS payment_requests_payment_method_check;
ALTER TABLE payment_requests ADD CONSTRAINT payment_requests_payment_method_check CHECK (payment_method IN ('vietqr','momo','zalopay','viettelpay','apipay'));
CREATE TABLE IF NOT EXISTS apipay_orders (
 payment_request_id BIGINT PRIMARY KEY REFERENCES payment_requests(id) ON DELETE RESTRICT,
 provider_id TEXT NOT NULL UNIQUE,
 bank_public_id TEXT NOT NULL,
 content TEXT NOT NULL UNIQUE,
 pay_url TEXT NOT NULL,
 sandbox BOOLEAN NOT NULL,
 transaction_id TEXT UNIQUE,
 paid_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMIT;
