import { paymentMessage } from './telegram-messages.mjs';
import { memberCheckoutPrice } from './plan-pricing.mjs';
import crypto from 'node:crypto';
import { isPositiveId, paymentError } from './payment-validation.mjs';

export function apipayConfig(env = process.env) {
  const sandbox = env.APIPAY_MODE === 'sandbox';
  const enabled = env.APIPAY_ENABLED === 'true' && ['sandbox', 'live'].includes(env.APIPAY_MODE) &&
    Boolean(env.APIPAY_ACCESS_KEY && env.APIPAY_SECRET_KEY && env.APIPAY_WEBHOOK_SECRET && env.APIPAY_BANK_PUBLIC_ID) &&
    env.APIPAY_ACCESS_KEY.startsWith('ak_test_') === sandbox && env.APIPAY_BANK_PUBLIC_ID.startsWith('test_bank_') === sandbox;
  return { enabled, sandbox, accessKey: env.APIPAY_ACCESS_KEY, secretKey: env.APIPAY_SECRET_KEY,
    webhookSecret: env.APIPAY_WEBHOOK_SECRET, bankId: env.APIPAY_BANK_PUBLIC_ID };
}

export function validApipaySignature(raw, signature, secret) {
  if (!Buffer.isBuffer(raw) || !secret || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  return crypto.timingSafeEqual(crypto.createHmac('sha256', secret).update(raw).digest(), Buffer.from(signature, 'hex'));
}
const amountValue = value => /^(?:0|[1-9]\d*)(?:\.0{1,2})?$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const safeUrl = (value, host) => { try { const u = new URL(value); return u.protocol === 'https:' && u.hostname === host && !u.username && !u.password && !u.port; } catch { return false; } };
const responseOrder = row => ({ id: Number(row.payment_request_id), method: 'apipay', label: 'Chuyển khoản APIpay',
  code: row.content, amount: Number(row.amount), payUrl: row.pay_url, qrUrl: `https://app.apipay.vn/v1/payment-requests/${encodeURIComponent(row.provider_id)}/qr-image`, status: row.status, sandbox: row.sandbox });

export function createApipayHandlers({ pool, notify = async () => {}, env = process.env, fetcher = fetch }) {
  const checkout = async (req, res) => {
    const cfg = apipayConfig(env);
    if (!cfg.enabled) return res.status(503).json({ error: 'Cổng APIpay chưa được cấu hình hoặc chưa bật.' });
    if (!isPositiveId(req.body?.planId)) return res.status(400).json({ error: 'Gói không hợp lệ.' });
    let client;
    try {
      client = await pool.connect(); await client.query('BEGIN');
      const member = await client.query("SELECT id FROM cms_users WHERE id=$1 AND status='active' FOR UPDATE", [req.memberId]);
      if (!member.rowCount) throw paymentError(403, 'Tài khoản không hoạt động.');
      const plan = (await client.query("SELECT * FROM membership_plans WHERE id=$1 AND status='active' FOR SHARE", [req.body.planId])).rows[0];
      if (!plan || plan.purchase_state !== 'available' || !Number.isSafeInteger(Number(plan.price)) || Number(plan.price) <= 0) throw paymentError(409, 'Gói này chưa mở mua.');
      const quote=await memberCheckoutPrice(client,plan,req.memberId,{method:'apipay',sandbox:cfg.sandbox,bankId:cfg.bankId});
      plan.price=quote.payable_price;
      const existing = await client.query(`SELECT o.*,r.amount,r.status FROM apipay_orders o JOIN payment_requests r ON r.id=o.payment_request_id
        WHERE r.member_id=$1 AND r.plan_id=$2 AND r.status='draft' AND o.sandbox=$3 AND o.bank_public_id=$4 AND r.amount=$5
        AND r.plan_duration_days=$6 AND r.plan_duration_months IS NOT DISTINCT FROM $7::integer AND r.discount_campaign_id IS NOT DISTINCT FROM $8::bigint AND r.discount_percent_snapshot=$9 ORDER BY r.id DESC LIMIT 1`,
      [req.memberId, plan.id, cfg.sandbox, cfg.bankId, plan.price, plan.duration_days, plan.duration_months,quote.campaign,quote.applied_discount]);
      if (existing.rowCount) { await client.query('COMMIT'); return res.json({ paymentRequest: responseOrder(existing.rows[0]) }); }
      const code = crypto.randomBytes(4).toString('hex').toUpperCase(), content = `XSMB${code}`;
      const payment = (await client.query(`INSERT INTO payment_requests(member_id,plan_id,payment_method,amount,transaction_code,status,plan_duration_days,plan_duration_months,discount_campaign_id,discount_percent_snapshot,original_amount,discount_sandbox)
        VALUES($1,$2,'apipay',$3,$4,'draft',$5,$6,$7,$8,$9,$10) RETURNING id`, [req.memberId, plan.id, plan.price, code, plan.duration_days, plan.duration_months,quote.campaign,quote.applied_discount,quote.original_amount,cfg.sandbox])).rows[0];
      let response, body;
      try {
        response = await fetcher('https://app.apipay.vn/v1/client/payment-requests', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${Buffer.from(`${cfg.accessKey}:${cfg.secretKey}`).toString('base64')}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ bankPublicId: cfg.bankId, amount: String(plan.price), content }) });
        body = await response.json();
      } catch { throw paymentError(502, 'Không kết nối được APIpay. Vui lòng thử lại sau.'); }
      const data = body?.data;
      if (!response.ok || !data || typeof data.publicId !== 'string' || !data.publicId || data.publicId.length > 200 ||
        data.publicId.startsWith('test_pr_') !== cfg.sandbox || !safeUrl(data.payUrl, 'pay.apipay.vn') || amountValue(data.amount) !== Number(plan.price) || data.content !== content) {
        throw paymentError(502, 'APIpay chưa trả về yêu cầu thanh toán hợp lệ.');
      }
      const order = (await client.query(`INSERT INTO apipay_orders(payment_request_id,provider_id,bank_public_id,content,pay_url,sandbox)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING *`, [payment.id, data.publicId, cfg.bankId, content, data.payUrl, cfg.sandbox])).rows[0];
      await client.query('COMMIT');
      return res.json({ paymentRequest: responseOrder({ ...order, amount: plan.price, status: 'draft' }) });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(error.status || 503).json({ error: error.status ? error.message : 'Chưa tạo được đơn APIpay. Vui lòng thử lại sau.' });
    } finally { client?.release(); }
  };
  const status = async (req, res) => {
    if (!isPositiveId(req.params.id)) return res.status(400).json({ error: 'Mã đơn không hợp lệ.' });
    try {
      const result = await pool.query(`SELECT o.*,r.amount,r.status FROM apipay_orders o JOIN payment_requests r ON r.id=o.payment_request_id WHERE r.id=$1 AND r.member_id=$2`, [req.params.id, req.memberId]);
      return result.rowCount ? res.json({ paymentRequest: responseOrder(result.rows[0]) }) : res.status(404).json({ error: 'Không tìm thấy đơn.' });
    } catch { return res.status(503).json({ error: 'Chưa đọc được đơn APIpay.' }); }
  };
  const webhook = async (req, res) => {
    const cfg = apipayConfig(env);
    if (!cfg.enabled) return res.status(503).json({ error: 'APIpay chưa bật.' });
    if (!validApipaySignature(req.body, req.get('ApiPay-Signature'), cfg.webhookSecret)) return res.status(401).json({ error: 'Chữ ký không hợp lệ.' });
    let event;
    try { event = JSON.parse(req.body.toString('utf8')); } catch { return res.status(400).json({ error: 'JSON không hợp lệ.' }); }
    if (!event || typeof event !== 'object') return res.status(400).json({ error: 'Payload không hợp lệ.' });
    if (event.liveTest === true) return res.json({ received: true, ignored: true, liveTest: true });
    const data = event.data;
    if (event.event !== 'transaction.in') return res.json({ received: true, ignored: true });
    if ((event.sandbox !== undefined && typeof event.sandbox !== 'boolean') || (event.sandbox === true) !== cfg.sandbox) return res.status(409).json({ error: 'Sai môi trường giao dịch.' });
    if (!data || data.type !== 'IN' || data.bankAccountPublicId !== cfg.bankId || amountValue(data.amount) === null ||
      typeof data.transactionId !== 'string' || !data.transactionId.trim() || data.transactionId.length > 200 ||
      typeof data.content !== 'string' || !/^XSMB[A-F0-9]{8}$/.test(data.content)) return res.status(422).json({ error: 'Giao dịch không khớp định dạng hoặc tài khoản nhận.' });
    let client, granted = false, orderId, notification;
    try {
      client = await pool.connect(); await client.query('BEGIN');
      const identity = (await client.query(`SELECT r.member_id FROM apipay_orders o JOIN payment_requests r ON r.id=o.payment_request_id WHERE o.content=$1`, [data.content])).rows[0];
      if (!identity) { await client.query('ROLLBACK'); return res.json({ received: true, unmatched: true }); }
      const member = (await client.query('SELECT id,status,username,email,phone FROM cms_users WHERE id=$1 FOR UPDATE', [identity.member_id])).rows[0];
      const order = (await client.query(`SELECT o.*,r.member_id,r.plan_id,r.amount,r.status,r.plan_duration_days,r.plan_duration_months,p.name AS plan_name FROM apipay_orders o JOIN payment_requests r ON r.id=o.payment_request_id JOIN membership_plans p ON p.id=r.plan_id WHERE o.content=$1 FOR UPDATE OF o,r`, [data.content])).rows[0];
      if (order.bank_public_id !== data.bankAccountPublicId || order.sandbox !== cfg.sandbox || Number(order.amount) !== amountValue(data.amount)) throw paymentError(422, 'Thông tin giao dịch không khớp đơn.');
      orderId = order.payment_request_id;
      if (order.transaction_id) {
        if (order.transaction_id !== data.transactionId) throw paymentError(409, 'Đơn đã ghi nhận một giao dịch khác.');
        await client.query('COMMIT'); return res.json({ received: true, duplicate: true });
      }
      if (!['draft', 'approved'].includes(order.status)) throw paymentError(409, 'Đơn đã bị từ chối; cần quản trị viên đối soát tiền nhận.');
      if (order.status === 'draft' && (!member || member.status !== 'active')) throw paymentError(409, 'Tài khoản cần quản trị viên đối soát.');
      if (!cfg.sandbox && order.status === 'draft') {
        const plan = await client.query("SELECT id FROM membership_plans WHERE id=$1 AND status='active' FOR SHARE", [order.plan_id]);
        if (!plan.rowCount) throw paymentError(409, 'Gói cần quản trị viên đối soát.');
        await client.query(`UPDATE cms_users SET membership_expires_at=(((CASE WHEN membership_expires_at>NOW() AND EXISTS (SELECT 1 FROM membership_plans current_plan WHERE current_plan.id=cms_users.membership_plan_id AND current_plan.price>0) THEN membership_expires_at ELSE NOW() END) AT TIME ZONE 'Asia/Ho_Chi_Minh')
          + CASE WHEN $4::integer IS NOT NULL THEN make_interval(months=>$4::integer) ELSE $2 * INTERVAL '1 day' END) AT TIME ZONE 'Asia/Ho_Chi_Minh',membership_plan_id = CASE WHEN membership_expires_at>NOW() AND EXISTS (
          SELECT 1 FROM membership_plans current_plan JOIN membership_plans purchased_plan ON purchased_plan.id=$1
          WHERE current_plan.id=cms_users.membership_plan_id AND current_plan.status='active'
            AND current_plan.purchase_state<>'trial'
            AND (COALESCE(current_plan.duration_months,0),current_plan.duration_days)>
                (COALESCE(purchased_plan.duration_months,0),purchased_plan.duration_days)
        ) THEN membership_plan_id ELSE $1 END, updated_at=NOW() WHERE id=$3`,
        [order.plan_id, order.plan_duration_days, order.member_id, order.plan_duration_months]);
        await client.query("UPDATE payment_requests SET status='approved',reviewed_by='apipay-webhook',reviewed_at=NOW(),updated_at=NOW() WHERE id=$1", [orderId]);
        granted = true;
        notification = paymentMessage({id:orderId,memberId:member.id,username:member.username,email:member.email,phone:member.phone,planName:order.plan_name,amount:order.amount,code:order.content,method:'APIpay',confirmed:true});
      }
      await client.query('UPDATE apipay_orders SET transaction_id=$1,paid_at=NOW() WHERE payment_request_id=$2', [data.transactionId, orderId]);
      await client.query('COMMIT');
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      return res.status(error.status || (error.code === '23505' ? 409 : 503)).json({ error: error.status ? error.message : 'Chưa đối soát được giao dịch.' });
    } finally { client?.release(); }
    if (granted) void Promise.resolve().then(() => notify(notification)).catch(() => {});
    return res.json({ received: true, sandbox: cfg.sandbox, granted });
  };
  return { checkout, status, webhook };
}
