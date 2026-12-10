import { paymentAccounts } from '../payment-accounts.mjs';
import { accountLockedMessage } from '../telegram-messages.mjs';
import { discountInput, planPricing } from '../plan-pricing.mjs';
import { getResearchJob, startSalemJob } from '../research-jobs.mjs';
import crypto from 'node:crypto';
import pool from '../db.mjs';
import { isPositiveId, paymentError } from '../payment-validation.mjs';
import { invalidateMemberSessions, hashPassword, validPassword } from './membership.controller.mjs';
import { allowLoginAttempt, clearLoginFailures, recordLoginFailure } from '../auth-security.mjs';
import { saveTelegramSettings, telegramSettings, notifyTelegram } from '../telegram.mjs';
import { getInternalBacktest, refreshInternalBacktest } from '../internal-backtest.mjs';
import { refreshHomepageForecasts, refreshHomepageStatistics, vip2ResearchStrategy } from './dashboard.controller.mjs';
import { calculateHot14Backtest } from '../hot14-backtest.mjs';
import { runCrawl } from './crawl.controller.mjs';
import { todayVietnam } from '../daily-crawler.mjs';
import { storeVipResultHistory } from '../vip-result-history.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const sessions = new Map();
const adminUsername = process.env.ADMIN_USERNAME || 'admin';
const adminPassword = process.env.ADMIN_PASSWORD;
const vipSnapshotWorkerPath = fileURLToPath(new URL('../vip-snapshot-worker.mjs', import.meta.url));
const internalBacktestWorkerPath = fileURLToPath(new URL('../internal-backtest-worker.mjs', import.meta.url));

const safeUser = ({ password_hash, ...row }) => ({
  ...row,
  id: Number(row.id),
  membership_plan_id: row.membership_plan_id ? Number(row.membership_plan_id) : null,
});

const asPlan = (row) => ({ ...planPricing(row), id: Number(row.id), price: Number(row.price), duration_days: Number(row.duration_days) });
const currentDate = () => new Date().toISOString().slice(0, 10);
const crawlerSettings = (value = {}) => ({
  source: String(value.source || 'Minh Ngọc').trim() || 'Minh Ngọc',
  schedule: String(value.schedule || '').match(/([01]\d|2[0-3]):[0-5]\d/)?.[0] || '19:00',
  enabled: value.enabled !== false,
});

const addDays = (date, offset) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};

const queueWorker = (workerPath, args = []) => {
  const worker = spawn(process.execPath, [workerPath, ...args], {
    detached: true,
    env: process.env,
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
  worker.on('error', (error) => console.error('Worker startup failed:', error.message));
  worker.unref();
};

export const login = (req, res) => {
  if (!adminPassword) return res.status(503).json({ error: 'Chưa cấu hình ADMIN_PASSWORD trên máy chủ.' });
  if (!allowLoginAttempt('admin', req, res)) return;
  const { username, password } = req.body || {};
  if (username !== adminUsername || password !== adminPassword) {
    recordLoginFailure('admin', req);
    return res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu quản trị.' });
  }
  clearLoginFailures('admin', req);
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { username: adminUsername, expiresAt: Date.now() + 12 * 60 * 60 * 1000 });
  return res.json({ token, user: { username: adminUsername, role: 'admin' } });
};

export const requireAdmin = (req, res, next) => {
  const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
  const session = token && sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return res.status(401).json({ error: 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại.' });
  }
  req.admin = session;
  return next();
};

export const overview = async (_req, res, next) => {
  try {
    const [draws, users, plans, crawlRuns] = await Promise.all([
      pool.query("SELECT COUNT(*)::int AS total, TO_CHAR(MIN(draw_date), 'YYYY-MM-DD') AS first_date, TO_CHAR(MAX(draw_date), 'YYYY-MM-DD') AS latest_date FROM lottery_draws"),
      pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'active')::int AS active FROM cms_users"),
      pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'active')::int AS active FROM membership_plans"),
      pool.query("SELECT source_name, TO_CHAR(from_date, 'YYYY-MM-DD') AS from_date, TO_CHAR(to_date, 'YYYY-MM-DD') AS to_date, successful_days, failed_days, finished_at FROM crawl_runs ORDER BY id DESC LIMIT 5"),
    ]);
    return res.json({ draws: draws.rows[0], users: users.rows[0], plans: plans.rows[0], crawlRuns: crawlRuns.rows });
  } catch (error) { return next(error); }
};

export const apiStatus = async (_req, res, next) => {
  try {
    const settings = await pool.query('SELECT setting_key, setting_value, updated_at FROM api_settings ORDER BY setting_key');
    const latest = await pool.query("SELECT TO_CHAR(MAX(draw_date), 'YYYY-MM-DD') AS latest_date FROM lottery_draws");
    const crawler = crawlerSettings(settings.rows.find((setting) => setting.setting_key === 'crawler')?.setting_value);
    return res.json({
      services: [
        { name: 'Public lottery API', path: '/api/lottery', status: 'active' },
        { name: 'Data scanner', path: 'Minh Ngọc → PostgreSQL', status: crawler.enabled ? 'scheduled' : 'inactive', detail: crawler.enabled ? `${crawler.schedule} mỗi ngày` : 'Đã tắt tự động quét' },
      ],
      latestDate: latest.rows[0].latest_date,
      settings: settings.rows,
    });
  } catch (error) { return next(error); }
};

export const crawlNow = async (req, res, next) => {
  try {
    const requestedDate = String(req.body?.date || todayVietnam());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
      return res.status(400).json({ error: 'Ngày crawl không hợp lệ.' });
    }

    const result = await runCrawl(requestedDate);
    if (result.successfulDays < 1) {
      return res.status(422).json({ error: 'Chưa lấy được kết quả cho ngày đã chọn. Hãy thử lại khi nguồn đã công bố kết quả.', result });
    }

    await refreshHomepageForecasts([-2, -1, 0, 1].map((offset) => addDays(requestedDate, offset)));
    await refreshHomepageStatistics();
    await Promise.all([-2, -1, 0].map((offset) => storeVipResultHistory(addDays(requestedDate, offset))));
    queueWorker(internalBacktestWorkerPath);
    queueWorker(vipSnapshotWorkerPath, [addDays(requestedDate, 1)]);

    return res.json({
      ok: true,
      date: requestedDate,
      result,
      message: `Đã crawl ${requestedDate} và cập nhật trang chủ. Kết quả VIP và backtest đang được cập nhật nền.`,
    });
  } catch (error) { return next(error); }
};

export const updateApiSetting = async (req, res, next) => {
  try {
    const { settingValue } = req.body || {};
    if (!settingValue || typeof settingValue !== 'object') return res.status(400).json({ error: 'Thiết lập API chưa hợp lệ.' });
    const value = req.params.key === 'crawler' ? crawlerSettings(settingValue) : settingValue;
    const result = await pool.query(`INSERT INTO api_settings (setting_key, setting_value, updated_at) VALUES ($1, $2, NOW())
      ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW() RETURNING *`, [req.params.key, JSON.stringify(value)]);
    return res.json({ setting: result.rows[0] });
  } catch (error) { return next(error); }
};

const defaultPaymentGateways = () => ({
  vietqr: { enabled: false, bankCode: '', accountNumber: '', accountName: '', transferContent: '' },
  momo: { enabled: false, partnerCode: '', endpoint: 'https://test-payment.momo.vn/v2/gateway/api/create' },
  zalopay: { enabled: false, appId: '', endpoint: 'https://sb-openapi.zalopay.vn/v2/create' },
  viettelpay: { enabled: false, merchantCode: '', endpoint: '' },
});

export const paymentSettings = async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT setting_value, updated_at FROM api_settings WHERE setting_key = 'payment_gateways'");
    return res.json({ settings: result.rows[0]?.setting_value || defaultPaymentGateways(), updatedAt: result.rows[0]?.updated_at || null });
  } catch (error) { return next(error); }
};

export const updatePaymentSettings = async (req, res, next) => {
  try {
    const { settings } = req.body || {};
    if (!settings || typeof settings !== 'object') return res.status(400).json({ error: 'Thiết lập cổng thanh toán chưa hợp lệ.' });
    const value = defaultPaymentGateways();
    for (const key of Object.keys(value)) {
      const input = settings[key] || {};
      value[key] = Object.fromEntries(Object.keys(value[key]).map((field) => [field, field === 'enabled' ? input.enabled === true : String(input[field] || '').trim()]));
    }
    if (settings.vietqr?.accounts !== undefined && !Array.isArray(settings.vietqr.accounts)) return res.status(400).json({error:'Danh sách tài khoản chưa hợp lệ.'});
    value.vietqr.accounts = (settings.vietqr?.accounts || []).map(account => Object.fromEntries(['bankCode','accountNumber','accountName','transferContent'].map(field => [field,String(account?.[field] || '').trim()])));
    if (value.vietqr.enabled) paymentAccounts(value.vietqr);
    const result = await pool.query(`INSERT INTO api_settings (setting_key, setting_value, updated_at) VALUES ('payment_gateways', $1, NOW())
      ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_at = NOW() RETURNING updated_at`, [JSON.stringify(value)]);
    return res.json({ settings: value, updatedAt: result.rows[0].updated_at });
  } catch (error) { if (error.status) return res.status(error.status).json({error:error.message}); return next(error); }
};

export const listNotifications = async (_req, res, next) => {
  try {
    const hasApipay = (await pool.query("SELECT to_regclass('apipay_orders') IS NOT NULL AS ready")).rows[0].ready;
    const requests = await pool.query(`SELECT r.id, r.transaction_code, r.payment_method, r.payment_instructions, r.amount, r.status, r.created_at, r.updated_at, r.reviewed_by, r.reviewed_at,
      ${hasApipay ? 'o.sandbox AS apipay_sandbox, o.provider_id AS apipay_provider_id, o.content AS apipay_content' : 'NULL::boolean AS apipay_sandbox, NULL::text AS apipay_provider_id, NULL::text AS apipay_content'},
      u.username, u.email, p.name AS plan_name
      FROM payment_requests r JOIN cms_users u ON u.id = r.member_id JOIN membership_plans p ON p.id = r.plan_id
      ${hasApipay ? 'LEFT JOIN apipay_orders o ON o.payment_request_id=r.id' : ''}
      WHERE r.status <> 'draft' OR r.payment_method='apipay'
      ORDER BY CASE WHEN r.status='pending' OR (r.status='draft' AND r.payment_method='apipay') THEN 0 ELSE 1 END, r.created_at DESC LIMIT 50`);
    return res.json({ requests: requests.rows.map((row) => ({ ...row, id: Number(row.id), amount: Number(row.amount) })), telegram: telegramSettings() });
  } catch (error) { return next(error); }
};

export const updatePaymentRequest = async (req, res, next) => {
  const status = req.body?.status;
  if (!isPositiveId(req.params.id) || !['approved', 'rejected'].includes(status)) {
    return res.status(400).json({ error: 'Yêu cầu hoặc trạng thái thanh toán không hợp lệ.' });
  }
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const identity = await client.query('SELECT member_id FROM payment_requests WHERE id = $1', [req.params.id]);
    if (!identity.rowCount) throw paymentError(404, 'Không tìm thấy yêu cầu thanh toán.');
    const memberId = identity.rows[0].member_id;
    const member = await client.query('SELECT id, status FROM cms_users WHERE id = $1 FOR UPDATE', [memberId]);
    if (!member.rowCount) throw paymentError(404, 'Tài khoản không còn tồn tại.');
    const request = await client.query('SELECT id, member_id, plan_id, status, payment_method, plan_duration_days, plan_duration_months FROM payment_requests WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!request.rowCount) throw paymentError(404, 'Không tìm thấy yêu cầu thanh toán.');
    const payment = request.rows[0];
    const isApipay = payment.payment_method === 'apipay';
    if (isApipay) {
      const order = (await client.query('SELECT sandbox FROM apipay_orders WHERE payment_request_id=$1 FOR UPDATE', [payment.id])).rows[0];
      if (!order || order.sandbox !== false) throw paymentError(409, 'Không duyệt gói thật cho đơn APIpay sandbox hoặc đơn thiếu thông tin đối soát.');
    }
    if (payment.status === status) {
      await client.query('COMMIT');
      return res.json({ ok: true, status });
    }
    if (payment.status !== 'pending' && !(isApipay && payment.status === 'draft')) throw paymentError(409, 'Yêu cầu này đã được xử lý hoặc chưa được gửi đối soát.');
    if (status === 'approved') {
      if (member.rows[0].status !== 'active') throw paymentError(409, 'Không thể cấp gói cho tài khoản đang bị khóa.');
      const plan = await client.query("SELECT id FROM membership_plans WHERE id = $1 AND status = 'active' FOR SHARE", [payment.plan_id]);
      if (!plan.rowCount) throw paymentError(409, 'Gói này không còn hoạt động.');
      await client.query(`UPDATE cms_users SET
        membership_expires_at = (((CASE WHEN membership_expires_at > NOW() AND EXISTS (SELECT 1 FROM membership_plans current_plan WHERE current_plan.id=cms_users.membership_plan_id AND current_plan.price>0)
          THEN membership_expires_at ELSE NOW() END) AT TIME ZONE 'Asia/Ho_Chi_Minh') + CASE WHEN $4::integer IS NOT NULL THEN make_interval(months => $4::integer) ELSE $2 * INTERVAL '1 day' END) AT TIME ZONE 'Asia/Ho_Chi_Minh',
        membership_plan_id = CASE WHEN membership_expires_at>NOW() AND EXISTS (
          SELECT 1 FROM membership_plans current_plan JOIN membership_plans purchased_plan ON purchased_plan.id=$1
          WHERE current_plan.id=cms_users.membership_plan_id AND current_plan.status='active'
            AND current_plan.purchase_state<>'trial'
            AND (COALESCE(current_plan.duration_months,0),current_plan.duration_days)>
                (COALESCE(purchased_plan.duration_months,0),purchased_plan.duration_days)
        ) THEN membership_plan_id ELSE $1 END, updated_at = NOW() WHERE id = $3`,
      [payment.plan_id, payment.plan_duration_days, memberId, payment.plan_duration_months]);
    }
    await client.query('UPDATE payment_requests SET status = $1, reviewed_by = $2, reviewed_at = NOW(), updated_at = NOW() WHERE id = $3', [status, req.admin.username, payment.id]);
    await client.query(`UPDATE cms_users SET pending_membership_plan_id =
      (SELECT plan_id FROM payment_requests WHERE member_id = $1 AND status = 'pending' ORDER BY created_at DESC, id DESC LIMIT 1),
      updated_at = NOW() WHERE id = $1`, [memberId]);
    await client.query('COMMIT');
    return res.json({ ok: true, status });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  } finally { client?.release(); }
};

export const updateTelegram = async (req, res, next) => {
  try { return res.json({ telegram: await saveTelegramSettings(req.body || {}) }); }
  catch (error) { return res.status(400).json({ error: error.message }); }
};

export const listUsers = async (_req, res, next) => {
  try {
    const result = await pool.query(`SELECT u.id, u.username, u.full_name, u.role, u.status, u.membership_plan_id, u.membership_expires_at, u.created_at, u.device_locked_at,u.device_lock_ip,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('firstIp',d.first_ip,'lastIp',d.last_ip,'userAgent',d.user_agent,'firstSeen',d.first_seen,'lastSeen',d.last_seen) ORDER BY d.last_seen DESC) FROM member_devices d WHERE d.member_id=u.id),'[]'::jsonb) AS devices,
      p.name AS membership_plan_name FROM cms_users u LEFT JOIN membership_plans p ON p.id = u.membership_plan_id ORDER BY u.created_at DESC`);
    return res.json({ users: result.rows.map(safeUser) });
  } catch (error) { return next(error); }
};

export const resetMemberPassword = async (req,res,next) => {
  if (!isPositiveId(req.params.id) || !validPassword(req.body?.newPassword)) return res.status(400).json({error:'Mật khẩu cần 10–128 ký tự gồm chữ hoa, chữ thường, số và ký tự đặc biệt.'});
  let client;
  try {
    const passwordHash=await hashPassword(req.body.newPassword);
    client=await pool.connect();await client.query('BEGIN');
    const user=(await client.query('SELECT id,role FROM cms_users WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
    if(!user){await client.query('ROLLBACK');return res.status(404).json({error:'Không tìm thấy tài khoản.'});}
    if(user.role!=='member'){await client.query('ROLLBACK');return res.status(409).json({error:'Chức năng này chỉ đặt lại mật khẩu tài khoản thành viên.'});}
    await client.query('UPDATE cms_users SET password_hash=$2,updated_at=NOW() WHERE id=$1',[user.id,passwordHash]);
    await client.query('DELETE FROM member_sessions WHERE member_id=$1',[user.id]);
    await client.query('COMMIT');return res.json({ok:true});
  }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});return next(error);}finally{client?.release();}
};

export const unlockMemberDevices = async (req,res,next) => {
  if (!isPositiveId(req.params.id)) return res.status(400).json({error:'Tài khoản không hợp lệ.'});
  let client;
  try {
    client=await pool.connect();await client.query('BEGIN');
    const user=await client.query('SELECT id FROM cms_users WHERE id=$1 FOR UPDATE',[req.params.id]);
    if(!user.rowCount){await client.query('ROLLBACK');return res.status(404).json({error:'Không tìm thấy tài khoản.'});}
    await client.query('DELETE FROM member_sessions WHERE member_id=$1',[req.params.id]);
    await client.query('DELETE FROM member_devices WHERE member_id=$1',[req.params.id]);
    await client.query('UPDATE cms_users SET device_locked_at=NULL,device_lock_ip=NULL,updated_at=NOW() WHERE id=$1',[req.params.id]);
    await client.query('COMMIT');return res.json({ok:true});
  }catch(error){if(client)await client.query('ROLLBACK').catch(()=>{});return next(error);}finally{client?.release();}
};

export const createUser = async (req, res, next) => {
  try {
    const { username, fullName = '', role = 'member', status = 'active', membershipPlanId = null } = req.body || {};
    if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username || '') || !['admin', 'member'].includes(role) || !['active', 'inactive'].includes(status)) {
      return res.status(400).json({ error: 'Thông tin user chưa hợp lệ.' });
    }
    if (membershipPlanId !== null && !isPositiveId(membershipPlanId)) return res.status(400).json({ error: 'Gói thành viên không hợp lệ.' });
    if (membershipPlanId !== null) {
      const allowed = await pool.query("SELECT 1 FROM membership_plans WHERE id=$1 AND status='active' AND purchase_state='available' AND price>0", [membershipPlanId]);
      if (!allowed.rowCount) return res.status(400).json({ error: 'Gói chưa mở bán hoặc không phải gói trả phí.' });
    }
    const result = await pool.query(`INSERT INTO cms_users (username, full_name, role, status, membership_plan_id, membership_expires_at)
      VALUES ($1, $2, $3, $4, $5, (SELECT NOW() + CASE WHEN duration_months IS NOT NULL THEN make_interval(months => duration_months) ELSE duration_days * INTERVAL '1 day' END FROM membership_plans WHERE id = $5)) RETURNING *`,
    [username, fullName.trim() || null, role, status, membershipPlanId]);
    return res.status(201).json({ user: safeUser(result.rows[0]) });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Tên user đã tồn tại.' });
    return next(error);
  }
};

export const updateUser = async (req, res, next) => {
  try {
    const { role, status, membershipPlanId = null } = req.body || {};
    if (!['admin', 'member'].includes(role) || !['active', 'inactive'].includes(status)) return res.status(400).json({ error: 'Dữ liệu cập nhật chưa hợp lệ.' });
    if (!isPositiveId(req.params.id) || (membershipPlanId !== null && !isPositiveId(membershipPlanId))) return res.status(400).json({ error: 'Tài khoản hoặc gói không hợp lệ.' });
    if (membershipPlanId !== null) {
      const allowed = await pool.query("SELECT 1 FROM membership_plans WHERE id=$1 AND status='active' AND purchase_state='available' AND price>0", [membershipPlanId]);
      if (!allowed.rowCount) return res.status(400).json({ error: 'Gói chưa mở bán hoặc không phải gói trả phí.' });
    }
    const result = await pool.query(`WITH previous AS (SELECT id,status FROM cms_users WHERE id=$4 FOR UPDATE)
      UPDATE cms_users SET role = $1, status = $2,
      membership_expires_at = CASE WHEN $3::bigint IS NULL THEN NULL
        WHEN membership_plan_id IS DISTINCT FROM $3::bigint THEN
          (SELECT NOW() + CASE WHEN duration_months IS NOT NULL THEN make_interval(months => duration_months) ELSE duration_days * INTERVAL '1 day' END FROM membership_plans WHERE id = $3)
        ELSE membership_expires_at END,
      membership_plan_id = $3, updated_at = NOW() FROM previous WHERE cms_users.id=previous.id RETURNING cms_users.*,previous.status AS previous_status`, [role, status, membershipPlanId, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Không tìm thấy user.' });
    const { previous_status, ...user } = result.rows[0];
    if (status === 'inactive') {
      if (previous_status !== 'inactive') void notifyTelegram(accountLockedMessage({id:user.id,username:user.username,email:user.email,phone:user.phone,reason:'Quản trị viên khóa tài khoản trong CMS',ip:req.ip,admin:req.admin?.username}));
      await invalidateMemberSessions(req.params.id);
    }
    return res.json({ user: safeUser(user) });
  } catch (error) { return next(error); }
};

export const deleteUser = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'User không hợp lệ.' });
    const result = await pool.query("DELETE FROM cms_users WHERE id = $1 AND role = 'member' RETURNING id, username", [id]);
    if (!result.rowCount) return res.status(400).json({ error: 'Chỉ có thể xoá tài khoản member còn tồn tại.' });
    await invalidateMemberSessions(id);
    return res.json({ deleted: result.rows[0] });
  } catch (error) { return next(error); }
};

export const listPlans = async (_req, res, next) => {
  try {
    const result = await pool.query("SELECT * FROM membership_plans WHERE plan_key IS NOT NULL OR lower(name) NOT IN ('gói tháng','gói quý','gói năm','gói vip năm','vip năm') ORDER BY price ASC, id ASC");
    return res.json({ plans: result.rows.map(asPlan) });
  } catch (error) { return next(error); }
};

export const createPlan = async (req, res, next) => {
  try {
    const { name, price, durationDays, features = [], discountPercent = 0, discountEndsOn = null } = req.body || {};
    const discount = discountInput(discountPercent, discountEndsOn);
    if (!name?.trim() || !Number.isInteger(Number(price)) || Number(price) < 0 || !Number.isInteger(Number(durationDays)) || Number(durationDays) < 1) return res.status(400).json({ error: 'Thông tin gói chưa hợp lệ.' });
    const result = await pool.query('INSERT INTO membership_plans (name, price, duration_days, features, discount_percent, discount_ends_on) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *', [name.trim(), Number(price), Number(durationDays), JSON.stringify(features), discount.percent, discount.end]);
    return res.status(201).json({ plan: asPlan(result.rows[0]) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (error.code === '23505') return res.status(409).json({ error: 'Tên gói đã tồn tại.' });
    return next(error);
  }
};

export const updatePlan = async (req, res, next) => {
  try {
    const { name, price, durationDays, features, status, discountPercent, discountEndsOn } = req.body || {};
    const discount = discountPercent === undefined && discountEndsOn === undefined ? null : discountInput(discountPercent, discountEndsOn);
    const editingDetails = name !== undefined || price !== undefined || durationDays !== undefined || features !== undefined;
    if (editingDetails && (!name?.trim() || !Number.isInteger(Number(price)) || Number(price) < 0 || !Number.isInteger(Number(durationDays)) || Number(durationDays) < 1 || !Array.isArray(features))) return res.status(400).json({ error: 'Plan details are invalid.' });
    if (!['active', 'inactive'].includes(status)) return res.status(400).json({ error: 'Trạng thái chưa hợp lệ.' });
    const result = editingDetails
      ? await pool.query('UPDATE membership_plans SET name = $1, price = $2, duration_days = $3, features = $4, status = $5, discount_campaign_id=CASE WHEN $7::integer IS NOT NULL AND (discount_percent IS DISTINCT FROM $7::integer OR discount_ends_on IS DISTINCT FROM $8::date) THEN discount_campaign_id+1 ELSE discount_campaign_id END, discount_percent=COALESCE($7,discount_percent), discount_ends_on=CASE WHEN $7::integer IS NULL THEN discount_ends_on ELSE $8::date END, updated_at = NOW() WHERE id = $6 RETURNING *', [name.trim(), Number(price), Number(durationDays), JSON.stringify(features), status, req.params.id, discount?.percent ?? null, discount?.end ?? null])
      : await pool.query('UPDATE membership_plans SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *', [status, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Không tìm thấy gói.' });
    return res.json({ plan: asPlan(result.rows[0]) });
  } catch (error) { if (error.status) return res.status(error.status).json({error:error.message}); return next(error); }
};

export const listResults = async (req, res, next) => {
  try {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '2005-01-01';
    const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : currentDate();
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const result = await pool.query(`SELECT TO_CHAR(d.draw_date, 'YYYY-MM-DD') AS draw_date, d.crawled_at, p.numbers AS special_prize
      FROM lottery_draws d JOIN lottery_prizes p ON p.draw_date = d.draw_date AND p.prize_code = 'db'
      WHERE d.draw_date BETWEEN $1 AND $2 ORDER BY d.draw_date DESC LIMIT $3`, [from, to, limit]);
    const count = await pool.query('SELECT COUNT(*)::int AS total FROM lottery_draws WHERE draw_date BETWEEN $1 AND $2', [from, to]);
    return res.json({ from, to, total: count.rows[0].total, results: result.rows });
  } catch (error) { return next(error); }
};

const vipSourceMatches = (formula, source) => {
  const value = String(formula || '').toLocaleLowerCase('vi-VN');
  if (source === 'bac-nho') return value.startsWith('bạc nhớ:');
  if (source === 'bong-am-duong') return value.startsWith('bóng dương gđb') || value.startsWith('bóng âm gđb');
  if (source === 'ghep-g7') return value.startsWith('ghép g7');
  if (source === 'ghep-gdb-g4-g5') return value.startsWith('gđb đuôi');
  if (source === 'priority-one') return value === 'ưu tiên 1 số';
  if (source === 'priority-two') return value === 'đề xuất ưu tiên 2 số';
  return true;
};

const filterVipPayloadBySource = (payload = {}, source) => {
  const predicted = (payload.predicted || []).map((candidate) => ({
    ...candidate,
    sources: [...new Set(candidate.sources || [])],
  }));
  if (source === 'all') {
    return {
      ...payload,
      matchedCount: payload.matchedCount ?? (payload.matched || []).length,
      totalPredicted: payload.totalPredicted ?? (predicted.length || null),
      predicted,
    };
  }
  const filteredPredicted = predicted.map((candidate) => ({
    ...candidate,
    sources: candidate.sources.filter((formula) => vipSourceMatches(formula, source)),
  })).filter((candidate) => candidate.sources.length);
  const byDay = (payload.byDay || []).map((day) => {
    const evidence = (day.evidence || []).map((proof) => ({
      ...proof,
      sources: (proof.sources || []).filter((formula) => vipSourceMatches(formula, source)),
    })).filter((proof) => proof.sources.length);
    const matched = evidence.map((proof) => proof.number);
    return { ...day, matched, evidence, hits: matched.length };
  });
  const matched = [...new Set(byDay.flatMap((day) => day.matched))];
  return {
    ...payload,
    numbers: matched,
    matched,
    matchedCount: matched.length,
    totalPredicted: filteredPredicted.length || null,
    predicted: filteredPredicted,
    hits: byDay.reduce((total, day) => total + day.hits, 0),
    byDay,
  };
};

export const listVipResults = async (req, res, next) => {
  try {
    const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '2026-01-01';
    const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : currentDate();
    const numberSize = String(req.query.numberSize) === '3' ? 3 : 2;
    const window = ['1', '2', '3'].includes(String(req.query.window)) ? Number(req.query.window) : 3;
    const source = ['all', 'priority-one', 'priority-two', 'bac-nho', 'bong-am-duong', 'ghep-g7', 'ghep-gdb-g4-g5'].includes(String(req.query.source)) ? String(req.query.source) : 'all';
    if (from > to) return res.status(400).json({ error: 'Ngày bắt đầu phải trước ngày kết thúc.' });
    const result = await pool.query(`SELECT target_date::text AS date, vip_mode, number_size, window_size, payload, generated_at
      FROM vip_result_history
      WHERE target_date BETWEEN $1 AND $2 AND number_size = $3 AND window_size = $4
        AND COALESCE((payload ->> 'hits')::int, 0) > 0
      ORDER BY target_date DESC, vip_mode`, [from, to, numberSize, window]);
    const grouped = new Map();
    result.rows.forEach((row) => {
      const payload = filterVipPayloadBySource(row.payload, source);
      if (!payload.hits) return;
      if (!grouped.has(row.date)) grouped.set(row.date, { date: row.date, items: [] });
      grouped.get(row.date).items.push({ vipMode: row.vip_mode, numberSize: row.number_size, window: row.window_size, generatedAt: row.generated_at, ...payload });
    });
    return res.json({ from, to, numberSize, window, source, days: [...grouped.values()] });
  } catch (error) { return next(error); }
};

export const getResearchBacktest = async (_req, res, next) => {
  try {
    return res.json({ report: await getInternalBacktest() });
  } catch (error) { return next(error); }
};

export const refreshResearchBacktest = async (_req, res, next) => {
  try {
    return res.json({ report: await refreshInternalBacktest() });
  } catch (error) { return next(error); }
};

export const refreshReferenceResearchBacktest = (_req,res) => res.status(410).json({ error: 'Phương pháp đã tạm dừng sau rà soát. Báo cáo cũ được giữ lại; không khởi chạy nghiên cứu mới.' });

export const runBalancedDistinctResearch = (_req,res) => res.status(410).json({ error: 'Phương pháp đã tạm dừng sau rà soát. Báo cáo cũ được giữ lại; không khởi chạy nghiên cứu mới.' });

export const getBalancedDistinctResearchJob = (_req,res) => res.status(410).json({ error: 'Phương pháp đã tạm dừng sau rà soát. Báo cáo cũ được giữ lại; không khởi chạy nghiên cứu mới.' });

export const getVip2ResearchStrategy = async (req, res, next) => {
  try {
    const date = String(req.query.date || '');
    const window = Number(req.query.window || 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Ngày nguồn không hợp lệ.' });
    if (![1, 2, 3].includes(window)) return res.status(400).json({ error: 'Khung VIP 2 chỉ nhận 1, 2 hoặc 3 ngày.' });
    return res.json({ report: await vip2ResearchStrategy({ sourceDate: date, window }) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
};

export const getPrequentialVipResearch = (_req,res) => res.status(410).json({ error: 'Phương pháp đã tạm dừng sau rà soát. Báo cáo cũ được giữ lại; không khởi chạy nghiên cứu mới.' });

export const getHot14Backtest = async (req, res, next) => {
  try {
    const from = String(req.query.from || '2024-01-01');
    const to = String(req.query.to || currentDate());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
      return res.status(400).json({ error: 'Khoảng ngày backtest không hợp lệ.' });
    }
    if (from < '2005-01-01') return res.status(400).json({ error: 'Dữ liệu chỉ có từ 01/01/2005.' });
    return res.json({ report: await calculateHot14Backtest({ from, to }) });
  } catch (error) { return next(error); }
};

export const getSalemWalkForward = async (req,res,next) => {
  try {
    if(req.query.job) {
      const job=getResearchJob(String(req.query.job));
      if(!job)return res.status(404).json({error:'Lượt nghiên cứu không còn lưu. Vui lòng chạy lại.'});
      if(job.status==='error')return res.status(500).json({error:job.error});
      if(job.status==='complete')return res.json({report:job.report});
      return res.status(202).json({job:{id:job.id,status:job.status},message:'Đang tính nghiên cứu trong tiến trình nền.'});
    }
    const from=String(req.query.from||'2026-01-01'),to=String(req.query.to||currentDate()),windowDays=Number(req.query.windowDays||1);
    const valid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
    if(!valid(from)||!valid(to)||from>to||![1,2,3].includes(windowDays))return res.status(400).json({error:'Khoảng ngày hoặc khung Salem không hợp lệ.'});
    if(from<'2005-01-01'||to>currentDate()||(Date.parse(to)-Date.parse(from))/86400000>369)return res.status(400).json({error:'Mỗi lượt Salem tối đa 370 ngày và không nhận ngày tương lai.'});
    const job=startSalemJob({from,to,windowDays});
    return res.status(202).json({job:{id:job.id,status:job.status},message:'Đang tính Salem trong tiến trình nền; website vẫn hoạt động.'});
  } catch(error) {if(error.status)return res.status(error.status).json({error:error.message});return next(error);}
};

export const getEnsembleWalkForward = (_req,res) => res.status(410).json({ error: 'Phương pháp đã tạm dừng sau rà soát. Báo cáo cũ được giữ lại; không khởi chạy nghiên cứu mới.' });
