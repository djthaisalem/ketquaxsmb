import { paymentAccounts, choosePaymentAccount } from '../payment-accounts.mjs';
import { registrationMessage, paymentMessage } from '../telegram-messages.mjs';
import { buildVipResultPayload } from '../vip-result-history.mjs';
import { issueMemberSession, deviceHash, tokenHash, DEVICE_LIMIT_MESSAGE } from '../member-devices.mjs';
import { planPricing, memberCheckoutPrice } from '../plan-pricing.mjs';
import { apipayConfig } from '../apipay.mjs';
import { statisticPeriods, statisticBounds, vipHistoryBounds } from '../member-statistic-periods.mjs';
import { memberIdentity } from '../member-identity.mjs';
import { renewTestMembership, testMemberships } from '../test-memberships.mjs';
import crypto from 'node:crypto';
import pool from '../db.mjs';
import { isPositiveId, paymentError } from '../payment-validation.mjs';
import { refreshHomepageForecasts } from './dashboard.controller.mjs';
import { allowLoginAttempt, clearLoginFailures, recordLoginFailure } from '../auth-security.mjs';
import { notifyTelegram } from '../telegram.mjs';

const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD;
const scrypt = (password, salt) => new Promise((resolve, reject) => crypto.scrypt(password, salt, 64, (error, key) => error ? reject(error) : resolve(key.toString('hex'))));
export const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${await scrypt(password, salt)}`;
};
const verifyPassword = async (password, stored) => {
  const [kind, salt, expected] = String(stored || '').split('$');
  const actual = kind === 'scrypt' && salt && expected ? await scrypt(password, salt) : await scrypt(password, 'kequaxsmb-member');
  const target = kind === 'scrypt' && expected ? expected : stored;
  return typeof target === 'string' && /^[a-f0-9]{128}$/i.test(target) && crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(target, 'hex'));
};
export const validPassword = (password) => typeof password === 'string' && password.length >= 10 && password.length <= 128 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password);
const authenticate = async (req, res, next) => {
  const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!/^[a-f0-9]{64}$/.test(token || '')) return res.status(401).json({error:'Phiên đăng nhập đã hết hạn.'});
  const result=await pool.query(`SELECT s.member_id,s.device_hash,s.expires_at,u.status,u.device_locked_at FROM member_sessions s JOIN cms_users u ON u.id=s.member_id WHERE s.token_hash=$1`,[tokenHash(token)]);
  const session=result.rows[0];
  if (session?.device_locked_at) return res.status(403).json({error:DEVICE_LIMIT_MESSAGE,code:'DEVICE_LIMIT'});
  if (!session || session.expires_at <= new Date() || session.status!=='active' || session.device_hash!==deviceHash(req)) return res.status(401).json({error:'Phiên đăng nhập đã hết hạn hoặc tài khoản đã đăng nhập ở thiết bị khác.',code:'SESSION_REPLACED'});
  await renewTestMembership(pool, session.member_id);
  req.memberId=session.member_id;req.memberToken=token;return next();
};
export const invalidateMemberSessions = async (memberId, keepToken = null) => {
  await pool.query('DELETE FROM member_sessions WHERE member_id=$1 AND ($2::text IS NULL OR token_hash<>$2)',[memberId,keepToken ? tokenHash(keepToken) : null]);
};
export const memberRecord = async (id, client = pool) => {
  const result = await client.query(`SELECT u.id, u.username, u.full_name, u.email, u.phone, u.role, u.membership_plan_id, u.pending_membership_plan_id, u.trial_ends_at, u.trial_started_at, u.membership_expires_at, (t.member_id IS NOT NULL) AS is_test_account,
    p.name AS plan_name, p.price AS plan_price, p.duration_days AS plan_duration_days, p.stats_days, p.stats_months, p.vip_history_months,
    (CASE WHEN p.status='active' AND (p.price>0 OR (t.member_id IS NOT NULL AND p.plan_key<>'trial')) AND u.membership_expires_at>NOW() THEN
      CASE WHEN GREATEST(p.vip_history_months,p.stats_months)>0 THEN (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - make_interval(months=>GREATEST(p.vip_history_months,p.stats_months)) + INTERVAL '1 day'
      ELSE (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - (p.stats_days - 1) END
      WHEN u.trial_ends_at>NOW() THEN (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 6
      ELSE (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 2 END)::date::text AS history_from,
    (p.status = 'active' AND (p.price > 0 OR (t.member_id IS NOT NULL AND p.plan_key<>'trial')) AND u.membership_expires_at > NOW()) AS membership_active,
    pending.name AS pending_plan_name, pending.price AS pending_plan_price, payment.transaction_code AS pending_transaction_code
    FROM cms_users u
    LEFT JOIN member_test_access t ON t.member_id=u.id AND t.plan_id=u.membership_plan_id AND t.enabled
    LEFT JOIN membership_plans p ON p.id = u.membership_plan_id
    LEFT JOIN membership_plans pending ON pending.id = u.pending_membership_plan_id
    LEFT JOIN LATERAL (SELECT transaction_code FROM payment_requests WHERE member_id = u.id AND status = 'pending' ORDER BY created_at DESC,id DESC LIMIT 1) payment ON TRUE
    WHERE u.id = $1 AND u.status = 'active'`, [id]);
  if (!result.rowCount) return null;
  const member = result.rows[0];
  const paid = member.membership_active === true;
  const trial = Boolean(member.trial_ends_at && new Date(member.trial_ends_at) > new Date());
  return { ...member, statistic_periods: statisticPeriods({stats_days:paid ? member.stats_days : trial ? 7 : 0,stats_months:paid ? member.stats_months : 0}), access: paid ? member.is_test_account ? 'test' : 'paid' : trial ? 'trial' : 'free', trial_available: !member.trial_started_at && !member.trial_ends_at && !paid, stats_days: paid ? member.stats_days : trial ? 7 : 0, stats_months: paid ? member.stats_months : 0, vip_history_months: paid ? member.vip_history_months : 0, id: Number(member.id), membership_plan_id: member.membership_plan_id ? Number(member.membership_plan_id) : null, pending_membership_plan_id: member.pending_membership_plan_id ? Number(member.pending_membership_plan_id) : null, plan_price: member.plan_price ? Number(member.plan_price) : null, pending_plan_price: member.pending_plan_price ? Number(member.pending_plan_price) : null, trial_active: member.trial_ends_at ? new Date(member.trial_ends_at) > new Date() : false };
};

export const activePlans = async (req, res, next) => {
  try {
    const result = await pool.query("SELECT id, name, price, duration_days, duration_months, stats_days, stats_months, vip_history_months, purchase_state, plan_key, features, discount_percent, discount_campaign_id, discount_ends_on::text AS discount_ends_on FROM membership_plans WHERE status = 'active' AND plan_key IS NOT NULL ORDER BY CASE plan_key WHEN 'trial' THEN 0 WHEN 'week' THEN 1 WHEN 'month' THEN 2 WHEN 'quarter' THEN 3 WHEN 'half_year' THEN 4 ELSE 5 END, id");
    const used=req.memberId ? (await pool.query("SELECT plan_id,discount_campaign_id FROM payment_requests WHERE member_id=$1 AND status IN ('pending','approved') AND discount_percent_snapshot>0 AND NOT discount_sandbox",[req.memberId])).rows : [];
    return res.json({ plans: result.rows.map(plan => {
      const consumed=used.some(row=>String(row.plan_id)===String(plan.id) && String(row.discount_campaign_id)===String(plan.discount_campaign_id));
      const pricing=planPricing(consumed ? {...plan,discount_percent:0} : plan);
      return {...pricing,id:Number(plan.id),original_price:Number(plan.price),price:pricing.payable_price,discount_used:consumed,duration_days:Number(plan.duration_days)};
    }) });
  } catch (error) { return next(error); }
};

const paymentLabels = { vietqr: 'Chuyển khoản ngân hàng (VietQR)', momo: 'MoMo', zalopay: 'ZaloPay', viettelpay: 'Viettel Money' };
const transactionAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const transactionCode = () => Array.from({ length: 8 }, () => transactionAlphabet[crypto.randomInt(transactionAlphabet.length)]).join('');

export const paymentMethods = async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT setting_value FROM api_settings WHERE setting_key = 'payment_gateways'");
    const settings = result.rows[0]?.setting_value || {};
    const methods = Object.keys(paymentLabels).filter((key) => settings[key]?.enabled === true).map((key) => ({
      key,
      label: paymentLabels[key],
      instructions: key === 'vietqr' ? {
        bankCode: settings[key].bankCode || '', accountNumber: settings[key].accountNumber || '', accountName: settings[key].accountName || '', transferContent: settings[key].transferContent || 'XSMB {username}',
      } : null,
    }));
    if (apipayConfig().enabled) methods.push({ key: 'apipay', label: apipayConfig().sandbox ? 'APIpay (thử nghiệm)' : 'Chuyển khoản APIpay', instructions: null });
    return res.json({ methods });
  } catch (error) { return next(error); }
};

export const registerMember = async (req, res, next) => {
  try {
    if (!allowLoginAttempt('register', req, res)) return;
    recordLoginFailure('register', req);
    const { password } = req.body || {};
    const identity = memberIdentity(req.body?.identity);
    if (!identity || !validPassword(password)) return res.status(400).json({ error: 'Nhập email hoặc số điện thoại di động Việt Nam hợp lệ. Mật khẩu 10–128 ký tự gồm chữ hoa, chữ thường, số và ký tự đặc biệt.' });
    const { username, email, phone } = identity;
    const passwordHash = await hashPassword(password);
    const created = await pool.query(`INSERT INTO cms_users (username, email, phone, password_hash, role, status)
      VALUES ($1, $2, $3, $4, 'member', 'active') RETURNING id`, [username, email, phone, passwordHash]);
    void notifyTelegram(registrationMessage({id:created.rows[0].id,username,email,phone,method:email?'Email':'SĐT'}));
    const token = await issueMemberSession(pool,req,res,created.rows[0].id);
    return res.status(201).json({ token, member: await memberRecord(created.rows[0].id) });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Email hoặc số điện thoại đã được sử dụng.' });
    return next(error);
  }
};

export const startTrial = async (req, res, next) => {
  try {
    const updated = await pool.query(`UPDATE cms_users u SET trial_started_at=NOW(), trial_ends_at=NOW()+INTERVAL '3 days', updated_at=NOW()
      WHERE u.id=$1 AND u.status='active' AND trial_started_at IS NULL AND trial_ends_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM member_test_access t WHERE t.member_id=u.id AND t.enabled)
      AND NOT EXISTS (SELECT 1 FROM membership_plans p WHERE p.id=u.membership_plan_id AND p.status='active' AND p.price>0 AND u.membership_expires_at>NOW()) RETURNING id`, [req.memberId]);
    if (!updated.rowCount) return res.status(409).json({ error: 'Bạn đã dùng thử hoặc đang có gói VIP. Thời gian dùng thử không được đặt lại.' });
    return res.json({ member: await memberRecord(req.memberId) });
  } catch (error) { return next(error); }
};

export const requireVip = async (req, res, next) => {
  try {
    req.vipMember = await memberRecord(req.memberId);
    if (!req.vipMember || req.vipMember.access === 'free') return res.status(403).json({ error: 'Quyền VIP đã hết hạn.' });
    return next();
  } catch (error) { return next(error); }
};

export const loginMember = async (req, res, next) => {
  try {
    if (!allowLoginAttempt('member', req, res)) return;
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > 128) return res.status(400).json({ error: 'Thông tin đăng nhập không hợp lệ.' });
    const identity = memberIdentity(username);
    const result = await pool.query(`SELECT u.id, u.username, u.password_hash FROM cms_users u
      WHERE u.status='active' AND (
        ($1::text IS NOT NULL AND (LOWER(u.email)=$1 OR u.phone=$1 OR LOWER(u.username)=$1))
        OR (LOWER(u.username)=LOWER($2) AND (u.role='admin' OR EXISTS (SELECT 1 FROM member_test_access t WHERE t.member_id=u.id AND t.enabled)))
      )`, [identity?.username || null, username.trim()]);
    if (!result.rowCount) { recordLoginFailure('member', req); return res.status(401).json({ error: 'Thông tin đăng nhập chưa đúng.' }); }
    const user = result.rows[0];
    const valid = user.password_hash ? await verifyPassword(password || '', user.password_hash) : Boolean(adminPassword) && user.username === adminUsername && password === adminPassword;
    if (!valid) { recordLoginFailure('member', req); return res.status(401).json({ error: 'Thông tin đăng nhập chưa đúng.' }); }
    await renewTestMembership(pool,user.id);
    clearLoginFailures('member', req);
    const token = await issueMemberSession(pool,req,res,user.id,user.password_hash);
    return res.json({ token, member: await memberRecord(user.id) });
  } catch (error) { if(error.status) return res.status(error.status).json({error:error.message,code:error.code}); return next(error); }
};

export const getMemberAccount = async (req, res, next) => {
  try {
    const member = await memberRecord(req.memberId);
    if (!member) return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    return res.json({ member });
  } catch (error) { return next(error); }
};

export const updateMemberEmail = async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (!/^\S+@\S+\.\S+$/.test(email || '')) return res.status(400).json({ error: 'Email chưa hợp lệ.' });
    await pool.query('UPDATE cms_users SET email = $1, updated_at = NOW() WHERE id = $2', [email.toLowerCase(), req.memberId]);
    return res.json({ member: await memberRecord(req.memberId) });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Email này đã được sử dụng.' });
    return next(error);
  }
};

export const updateMemberPassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!validPassword(newPassword)) return res.status(400).json({ error: 'Mật khẩu mới cần từ 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.' });
    const result = await pool.query('SELECT username, password_hash FROM cms_users WHERE id = $1', [req.memberId]);
    const user = result.rows[0];
    const valid = user.password_hash ? await verifyPassword(currentPassword || '', user.password_hash) : Boolean(adminPassword) && user.username === adminUsername && currentPassword === adminPassword;
    if (!valid) return res.status(401).json({ error: 'Mật khẩu hiện tại chưa đúng.' });
    await pool.query('UPDATE cms_users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [await hashPassword(newPassword), req.memberId]);
    await invalidateMemberSessions(req.memberId, req.memberToken);
    return res.json({ ok: true });
  } catch (error) { return next(error); }
};

export const requestPlan = async (req, res, next) => {
  const { planId, paymentMethod } = req.body || {};
  if (!isPositiveId(planId) || typeof paymentMethod !== 'string' || !Object.hasOwn(paymentLabels, paymentMethod)) {
    return res.status(400).json({ error: 'Gói hoặc phương thức thanh toán không hợp lệ.' });
  }
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const owner = await client.query("SELECT id FROM cms_users WHERE id = $1 AND status = 'active' FOR UPDATE", [req.memberId]);
    if (!owner.rowCount) throw paymentError(403, 'Tài khoản không còn hoạt động.');
    const plan = await client.query("SELECT id, name, price, duration_days, duration_months, purchase_state, discount_percent, discount_campaign_id, discount_ends_on::text AS discount_ends_on FROM membership_plans WHERE id = $1 AND status = 'active' FOR SHARE", [planId]);
    if (!plan.rowCount) throw paymentError(404, 'Gói thành viên không tồn tại.');
    const configured = await client.query("SELECT setting_value FROM api_settings WHERE setting_key = 'payment_gateways'");
    const settings = configured.rows[0]?.setting_value?.[paymentMethod];
    if (settings?.enabled !== true) throw paymentError(400, 'Phương thức thanh toán chưa được bật.');
    const payment = plan.rows[0];
    if (payment.purchase_state !== 'available' || Number(payment.price) <= 0) throw paymentError(409, 'Gói này chưa mở mua. Gói thử nghiệm được kích hoạt bằng nút Dùng thử.');
    let instructions = null;
    if (paymentMethod === 'vietqr') {
      const accounts = paymentAccounts(settings);
      const previous = (await client.query(`SELECT payment_instructions FROM payment_requests
        WHERE member_id=$1 AND plan_id=$2 AND payment_method='vietqr' AND status='draft'
          AND plan_duration_days=$3 AND plan_duration_months IS NOT DISTINCT FROM $4::integer
        ORDER BY id DESC LIMIT 1`,[req.memberId,payment.id,payment.duration_days,payment.duration_months])).rows[0];
      instructions = choosePaymentAccount(accounts,previous?.payment_instructions);
    }
    const quote=await memberCheckoutPrice(client,payment,req.memberId,{method:paymentMethod,instructions});
    payment.price=quote.payable_price;
    let created = await client.query(`SELECT id, transaction_code, amount, plan_duration_days, payment_instructions
      FROM payment_requests WHERE member_id = $1 AND plan_id = $2 AND payment_method = $3
        AND amount = $4 AND plan_duration_days = $5 AND plan_duration_months IS NOT DISTINCT FROM $7::integer AND status = 'draft' AND payment_instructions IS NOT DISTINCT FROM $6::jsonb
        AND discount_campaign_id IS NOT DISTINCT FROM $8::bigint AND discount_percent_snapshot=$9
      ORDER BY id DESC LIMIT 1`, [req.memberId, payment.id, paymentMethod, payment.price, payment.duration_days, JSON.stringify(instructions), payment.duration_months,quote.campaign,quote.applied_discount]);
    for (let attempt = 0; !created.rowCount && attempt < 5; attempt += 1) {
      created = await client.query(`INSERT INTO payment_requests
        (member_id, plan_id, payment_method, amount, transaction_code, status, plan_duration_days, payment_instructions, plan_duration_months,discount_campaign_id,discount_percent_snapshot,original_amount)
        VALUES ($1, $2, $3, $4, $5, 'draft', $6, $7, $8,$9,$10,$11)
        ON CONFLICT (transaction_code) WHERE transaction_code IS NOT NULL DO NOTHING
        RETURNING id, transaction_code, amount, plan_duration_days, payment_instructions`,
      [req.memberId, payment.id, paymentMethod, payment.price, transactionCode(), payment.duration_days, JSON.stringify(instructions), payment.duration_months,quote.campaign,quote.applied_discount,quote.original_amount]);
    }
    if (!created.rowCount) throw new Error('Không tạo được mã giao dịch duy nhất.');
    const member = await memberRecord(req.memberId, client);
    await client.query('COMMIT');
    const order = created.rows[0];
    const code = order.transaction_code;
    return res.json({ member, paymentRequest: {
      id: Number(order.id), code, amount: Number(order.amount), durationDays: order.plan_duration_days,
      method: paymentMethod, label: paymentLabels[paymentMethod],
      instructions: order.payment_instructions ? { ...order.payment_instructions, transferContent: code } : null,
    } });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  } finally { client?.release(); }
};

export const submitPaymentRequest = async (req, res, next) => {
  if (!isPositiveId(req.params.id)) return res.status(400).json({ error: 'Mã yêu cầu không hợp lệ.' });
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const owner = await client.query("SELECT id FROM cms_users WHERE id = $1 AND status = 'active' FOR UPDATE", [req.memberId]);
    if (!owner.rowCount) throw paymentError(403, 'Tài khoản không còn hoạt động.');
    const request = await client.query(`SELECT r.id, r.transaction_code, r.payment_method, r.payment_instructions, r.amount, r.status, r.plan_id,
      p.name AS plan_name, u.username, u.email, u.phone, r.member_id FROM payment_requests r
      JOIN membership_plans p ON p.id = r.plan_id JOIN cms_users u ON u.id = r.member_id
      WHERE r.id = $1 AND r.member_id = $2 FOR UPDATE OF r`, [req.params.id, req.memberId]);
    if (!request.rowCount) throw paymentError(404, 'Không tìm thấy yêu cầu thanh toán.');
    const payment = request.rows[0];
    if (payment.payment_method === 'apipay') throw paymentError(409, 'Đơn APIpay chỉ được xác nhận qua webhook của cổng thanh toán.');
    if (payment.status === 'pending' || payment.status === 'approved') {
      await client.query('COMMIT');
      return res.json({ ok: true, status: payment.status });
    }
    if (payment.status !== 'draft') throw paymentError(409, 'Yêu cầu này đã được xử lý.');
    await client.query("UPDATE payment_requests SET status = 'pending', updated_at = NOW() WHERE id = $1 AND status = 'draft'", [payment.id]);
    await client.query("UPDATE cms_users SET pending_membership_plan_id=(SELECT plan_id FROM payment_requests WHERE member_id=$1 AND status='pending' ORDER BY created_at DESC,id DESC LIMIT 1),updated_at=NOW() WHERE id=$1",[req.memberId]);
    await client.query('COMMIT');
    void notifyTelegram(paymentMessage({id:payment.id,memberId:payment.member_id,username:payment.username,email:payment.email,phone:payment.phone,planName:payment.plan_name,amount:payment.amount,code:payment.transaction_code,method:paymentLabels[payment.payment_method],recipient:payment.payment_instructions}));
    return res.json({ ok: true, status: 'pending' });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  } finally { client?.release(); }
};

export const vipTrialResults = async (req, res, next) => {
  try {
    const dates = await pool.query('SELECT draw_date::text AS date FROM lottery_draws ORDER BY draw_date DESC LIMIT 3');
    const dayList = dates.rows.map((row) => row.date).sort();
    if (!dayList.length) return res.json({ days: [] });
    let forecasts = await pool.query("SELECT target_date::text AS date, category, numbers, formula, rate::float AS rate FROM homepage_forecasts WHERE target_date = ANY($1::date[]) AND category IN ('de', '2so', '3so')", [dayList]);
    if (forecasts.rows.length < dayList.length * 3) {
      await refreshHomepageForecasts(dayList);
      forecasts = await pool.query("SELECT target_date::text AS date, category, numbers, formula, rate::float AS rate FROM homepage_forecasts WHERE target_date = ANY($1::date[]) AND category IN ('de', '2so', '3so')", [dayList]);
    }
    const prizes = await pool.query('SELECT draw_date::text AS date, numbers FROM lottery_prizes WHERE draw_date = ANY($1::date[])', [dayList]);
    const numbersByDate = new Map();
    prizes.rows.forEach((row) => numbersByDate.set(row.date, [...(numbersByDate.get(row.date) || []), ...row.numbers]));
    const forecastsByDate = new Map();
    forecasts.rows.forEach((row) => forecastsByDate.set(`${row.date}-${row.category}`, row));
    const summary = dayList.map((date) => ({
      date,
      items: ['de', '2so', '3so'].map((category) => {
        const forecast = forecastsByDate.get(`${date}-${category}`);
        if (!forecast) return { category, available: false };
        const digits = category === '2so' ? 2 : 3;
        const predicted = forecast.numbers.map(String);
        const actual = (numbersByDate.get(date) || []).filter((number) => number.length >= digits).map((number) => number.slice(-digits));
        const matches = actual.filter((number) => predicted.includes(number));
        return { category, available: true, numbers: predicted, formula: forecast.formula, rate: forecast.rate, hits: matches.length, matched: [...new Set(matches)] };
      }),
    })).reverse();
    return res.json({ days: summary });
  } catch (error) { return next(error); }
};

export const vipHistory = async (_req, res, next) => {
  try {
    const numberSize = String(_req.query.numberSize) === '3' ? 3 : 2;
    const window = ['1', '2', '3'].includes(String(_req.query.window)) ? Number(_req.query.window) : 3;
    const bounds=await vipHistoryBounds(pool,_req.vipMember,_req.query.period,_req.query.from,_req.query.to);
    const [result, prizes] = await Promise.all([
      pool.query(`SELECT target_date::text AS date,vip_mode,number_size,window_size,payload
        FROM vip_strategy_snapshots WHERE number_size=$1 AND window_size=$2 AND target_date BETWEEN $3::date AND $4::date
        ORDER BY target_date DESC,vip_mode LIMIT 740`,[numberSize,window,bounds.from,bounds.to]),
      pool.query(`SELECT draw_date::text AS date,numbers FROM lottery_prizes WHERE draw_date BETWEEN $1::date AND $2::date`,[bounds.from,bounds.max]),
    ]);
    const actual=new Map();
    prizes.rows.forEach(row=>actual.set(row.date,[...(actual.get(row.date)||[]),...row.numbers.map(String)]));
    const grouped = new Map();
    result.rows.forEach(row => {
      const payload=buildVipResultPayload({...row,target_date:row.date},actual);
      if (!payload.byDay[0]?.available) return;
      payload.completedDays=payload.byDay.filter(day=>day.available).length;
      payload.settled=payload.completedDays===row.window_size;
      payload.byDay=payload.byDay.filter(day=>day.available);
      if (!grouped.has(row.date)) grouped.set(row.date,{date:row.date,items:[]});
      grouped.get(row.date).items.push({vipMode:row.vip_mode,numberSize:row.number_size,window:row.window_size,...payload});
    });
    const days = [...grouped.values()];
    return res.json({ numberSize, window, bounds, days });
  } catch (error) { if (error.status) return res.status(error.status).json({ error: error.message }); return next(error); }
};

export { authenticate };
