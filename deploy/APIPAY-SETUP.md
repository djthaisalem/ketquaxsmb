# APIpay integration preparation

Official references checked on 2026-11-29:
- https://docs.apipay.vn/vi/quickstart
- https://docs.apipay.vn/vi/sandbox
- https://docs.apipay.vn/en/api/banks

Implemented locally, disabled by default. No merchant secrets have been added.
No live payment, real API request, production migration or VPS deployment was performed.

## Configuration (backend .env only)

APIPAY_ENABLED=false
APIPAY_MODE=sandbox
APIPAY_ACCESS_KEY=
APIPAY_SECRET_KEY=
APIPAY_BANK_PUBLIC_ID=
APIPAY_WEBHOOK_SECRET=

Create keys in APIpay dashboard > Integrations > Web App > API Keys.
Obtain receiving bank publicId from GET https://app.apipay.vn/v1/client/banks
using Authorization: Bearer base64(accessKey:secretKey).
The webhook secret is configured separately in APIpay's webhook settings.
Do not put secrets in frontend variables, source commits, screenshots or chat.
There is no APIpay settings form in CMS in this preparation; use backend .env.

## Enable for sandbox only after schema installation

From lottery-crawl-master run the project Node runtime with:
node scripts/migrate-apipay.mjs

This runs SQL 017 (APIpay) and SQL 018 (discount fields), and SQL 019 (device/session policy). Do not rerun the complete historical migration chain
just to enable APIpay. Existing users, orders, packages and VIP are retained.
Then fill test credentials, test bank publicId, webhook secret and set:
APIPAY_ENABLED=true
APIPAY_MODE=sandbox

Register webhook URL (POST, event transaction.in):
https://ketquaxsmb.online/api/lottery/payments/apipay/webhook

Local testing requires a publicly reachable HTTPS tunnel; APIpay cannot call
127.0.0.1 on your computer. This repository does not create a tunnel for you.
Restart the backend after editing .env. If PM2 already defines any APIPAY_*
variables, update/remove those PM2 overrides too; inherited env takes priority.
The gateway appears automatically in the member payment-method list when all
required configuration is valid. Complete sandbox delivery testing before live.
Sandbox and Live Test events never grant real VIP entitlement.

## Endpoints

POST /api/lottery/member/apipay/checkout
Authorization: Bearer member-session-token
JSON: {"planId": 123}
Price and duration are read from the database; client amount is ignored.
Response.paymentRequest contains id, code, amount, payUrl, sandbox and status.
Identical unpaid checkout requests reuse the existing provider link.

GET /api/lottery/member/apipay/orders/:id
Requires owner session. Returns only the member's own order.

POST /api/lottery/payments/apipay/webhook
Public route, raw body limited to 64 KB; ApiPay-Signature HMAC-SHA256 required.
The route is mounted before express.json(), preserving the signed body.
Live fulfillment checks IN, exact content, bank publicId and exact whole-VND
amount, then atomically records a unique bank transaction and grants VIP.
Duplicate delivery does not extend the subscription again. A transaction ID
cannot pay multiple orders. Member self-confirmation cannot approve APIpay orders.
CMS admins can manually approve or reject live orders after checking actual funds.
Sandbox orders cannot be approved manually. Reviewer identity and time are stored.
Webhook delivery after manual approval attaches the bank transaction without
extending VIP again; manual approval after webhook approval is also a no-op.
Both paths serialize on the same member/order locks and commit atomically.
The public checkout return page or member button cannot grant entitlement.

## Manual review in CMS

Open CMS > Thông báo > Yêu cầu thanh toán. APIpay live orders awaiting payment
show Duyệt tay / Từ chối, including those whose webhook has not arrived.
Check the actual bank/provider transaction, exact amount and full XSMB order
content before approving. A screenshot or user assertion is not verification.
Manual approval grants the frozen plan term immediately and records admin/time.
CMS labels approval as automatic APIpay or manual with reviewer name.
If payment arrives after rejection, webhook returns 409 without fulfillment;
resolve the funds/refund manually rather than approving a terminal order again.
Existing bank transfer/manual request review remains supported.

## Move to live

After real provider sandbox tests succeed, replace test credentials, test bank
and webhook secret with live values, set APIPAY_MODE=live and restart backend.
Run one controlled real payment and verify provider delivery, payment_requests
approval, apipay_orders.transaction_id and membership_expires_at before rollout.
No automatic production activation is included in this change.

## Behavior and limits

Only exact full payments are accepted; partial payments, overpayments, wrong
content/bank, duplicate payments with another transaction ID, suspended members
or inactive packages require manual investigation in APIpay and the database.
There is no automated refund, cancellation or stale-link expiry in this version.
An unpaid order with unchanged price/duration is reused. Old already issued
links remain usable; terms are frozen at order creation, as in existing payments.
A network failure after provider creation can leave an unlinked provider order;
it is not fulfilled automatically. No blind POST retry is performed.
Confirmed-payment Telegram notification is best effort; payment approval is
not dependent on Telegram delivery. Notifications are not a durable outbox.
Retain reconciliation records and reconcile APIpay's dashboard during rollout.

## Verification

node scripts/test-apipay.mjs
Uses an isolated temporary PostgreSQL schema and mocked APIpay responses.
Tests do not call the real provider or modify existing local user records.
Also run scripts/test-payment-security.mjs and build the frontend.
Provider credentials are still needed for end-to-end sandbox verification.
