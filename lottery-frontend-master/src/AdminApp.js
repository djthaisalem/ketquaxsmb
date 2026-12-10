import { summarizeDevice, displayDeviceIp, displayDeviceTime } from './deviceSummary.mjs';
import { useEffect, useMemo, useState } from 'react';
import DateInput from './DateInput';
import './admin.css';
import './admin-features.css';
import './admin-user-plans.css';
import './admin-user-actions.css';
import './admin-payments.css';
import './admin-notifications.css';
import './admin-vip-results.css';
import './admin-research-backtest.css';
import NoticePopup from './NoticePopup';
import CmsVip2Backtest from './CmsVip2Backtest';
import Hot14Backtest from './Hot14Backtest';
import ManualCrawlPanel from './ManualCrawlPanel';
import SalemBacktest from './SalemBacktest';
import { adminApi } from './adminApi';

const API = adminApi();
const menu = [
  ['crawl', 'Crawl dữ liệu', 'Chạy bù kỳ quay bị lỡ'],
  ['overview', 'Tổng quan', 'Theo dõi dữ liệu và vận hành'],
  ['api', 'Quản lý API', 'Nguồn dữ liệu và lịch quét'],
  ['payments', 'Cổng thanh toán', 'Thiết lập phương thức nạp gói'],
  ['notifications', 'Thông báo', 'Đăng ký mới, yêu cầu nạp gói và Telegram'],
  ['users', 'Quản lý User', 'Tài khoản và quyền truy cập'],
  ['plans', 'Gói thành viên', 'Gói miễn phí và VIP'],
  ['vip-results', 'Kết quả VIP', 'Đối chiếu kết quả VIP theo ngày'],
  ['research', 'Backtest nội bộ', 'Kiểm chứng mẫu số trước khi đưa vào VIP'],
  ['database', 'Database kết quả', 'Tra cứu kết quả đã lưu'],
];
const formatDate = (value) => value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString('vi-VN') : '—';
const formatMoney = (value) => `${new Intl.NumberFormat('vi-VN').format(Number(value || 0))}đ`;
const crawlerTime = (value) => String(value || '').match(/^([01]\d|2[0-3]):[0-5]\d$/)?.[0] || '19:00';

const PLAN_FEATURES = [
  { group: 'Tính toán thường', label: 'Thường · 2 số · khung 1 ngày' },
  { group: 'Tính toán thường', label: 'Thường · 2 số · khung 2 ngày' },
  { group: 'Tính toán thường', label: 'Thường · 2 số · khung 3 ngày' },
  { group: 'Tính toán thường', label: 'Thường · 3 số · khung 1 ngày' },
  { group: 'Tính toán thường', label: 'Thường · 3 số · khung 2 ngày' },
  { group: 'Tính toán thường', label: 'Thường · 3 số · khung 3 ngày' },
  { group: 'Quyền Lợi VIP 1', label: 'VIP 1 · 2 số · khung 1 ngày' },
  { group: 'Quyền Lợi VIP 1', label: 'VIP 1 · 2 số · khung 2 ngày' },
  { group: 'Quyền Lợi VIP 1', label: 'VIP 1 · 2 số · khung 3 ngày' },
  { group: 'Quyền Lợi VIP 1', label: 'VIP 1 · 3 số · khung 1 ngày' },
  { group: 'Quyền Lợi VIP 1', label: 'VIP 1 · 3 số · khung 2 ngày' },
  { group: 'Quyền Lợi VIP 1', label: 'VIP 1 · 3 số · khung 3 ngày' },
  { group: 'Quyền Lợi VIP 2', label: 'VIP 2 · 2 số · khung 1 ngày' },
  { group: 'Quyền Lợi VIP 2', label: 'VIP 2 · 2 số · khung 2 ngày' },
  { group: 'Quyền Lợi VIP 2', label: 'VIP 2 · 2 số · khung 3 ngày' },
  { group: 'Quyền Lợi VIP 2', label: 'VIP 2 · 3 số · khung 1 ngày' },
  { group: 'Quyền Lợi VIP 2', label: 'VIP 2 · 3 số · khung 2 ngày' },
  { group: 'Quyền Lợi VIP 2', label: 'VIP 2 · 3 số · khung 3 ngày' },
];

async function request(path, token, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Không thể tải dữ liệu CMS.');
  return body;
}

function Card({ label, value, note }) {
  return <article className="cms-stat"><span>{label}</span><strong>{value ?? '—'}</strong>{note && <small>{note}</small>}</article>;
}

function VipResults({ data, range, onRangeChange, onLoad }) {
  const labels = { vip1: 'VIP 1 · Tối ưu Win Rate', vip2: 'VIP 2 · Tối ưu Mẫu' };
  const totals = (item) => ({
    matched: item.matchedCount ?? item.matched?.length ?? 0,
    predicted: item.totalPredicted ?? item.predicted?.length ?? 0,
  });
  return <><section className="cms-panel cms-form-panel"><div><p className="cms-kicker">KẾT QUẢ VIP ĐÃ VỀ</p><h2>Đối chiếu theo lịch sử</h2><p className="cms-muted">Chỉ hiển thị các lựa chọn VIP đã xuất hiện trong khung ngày được chọn.</p></div><form className="cms-inline-form cms-vip-results-filter" onSubmit={(event) => { event.preventDefault(); onLoad(); }}><label>Từ ngày<DateInput min="2026-01-01" value={range.from} onChange={(value) => onRangeChange({ ...range, from: value })} /></label><label>Đến ngày<DateInput min={range.from} value={range.to} onChange={(value) => onRangeChange({ ...range, to: value })} /></label><label>Khung<select value={range.window} onChange={(event) => onRangeChange({ ...range, window: event.target.value })}><option value="1">1 ngày</option><option value="2">2 ngày</option><option value="3">3 ngày</option></select></label><label>Kiểu số<select value={range.numberSize} onChange={(event) => onRangeChange({ ...range, numberSize: event.target.value })}><option value="2">Lô 2 số</option><option value="3">Lô 3 số</option></select></label><button>Tải kết quả VIP</button></form></section><section className="cms-vip-result-grid">{data?.days?.length ? data.days.map((day) => { const total = day.items.reduce((sum, item) => sum + totals(item).matched, 0); const predicted = day.items.reduce((sum, item) => sum + totals(item).predicted, 0); return <article className="vip-day-fold" key={day.date}><header><b>Dự báo từ {formatDate(day.date)}</b><span>{total}/{predicted || '—'} số đã về</span></header>{day.items.map((item) => { const result = totals(item); return <section key={item.vipMode}><small>{labels[item.vipMode]} · {item.numberSize} số · Khung {item.window} ngày · toàn bộ tín hiệu đã quét</small><strong>{item.numbers.join(' · ')}</strong><b className="cms-vip-hit-count">{result.matched}/{result.predicted || '—'} số đã về</b><div>{item.byDay.map((entry) => <p className={entry.hits ? 'hit' : ''} key={entry.day}>Ngày {entry.day} · {formatDate(entry.date)}: <b>{!entry.available ? 'chờ kết quả' : entry.hits ? `${entry.hits} lần` : 'chưa về'}</b>{entry.matched.length ? ` · ${entry.matched.join(' · ')}` : ''}{entry.evidence?.length ? <small> · {entry.evidence.map((proof) => `${proof.number} ← ${proof.sources.join(', ')}`).join(' | ')}</small> : null}</p>)}</div></section>; })}</article>; }) : <section className="cms-panel cms-vip-results-empty">Chưa có kết quả VIP đã về trong khoảng ngày đang chọn. Hãy chạy lệnh nạp lịch sử trước.</section>}</section></>;
}

function VipResultSourceFilter({ range, onRangeChange, onLoad }) {
  return <section className="cms-panel cms-vip-source-filter"><div><p className="cms-kicker">LỌC NGUỒN TẠO SỐ</p><h3>Chỉ xem số đã về theo công thức</h3><p className="cms-muted">Bao gồm hai đề xuất ưu tiên và bốn nguồn tạo số. Chọn một nguồn rồi tải lại để đối chiếu.</p></div><label>Nguồn tạo số<select value={range.source} onChange={(event) => onRangeChange({ ...range, source: event.target.value })}><option value="all">Tất cả nguồn tạo số</option><option value="priority-one">Ưu tiên 1 số</option><option value="priority-two">Đề xuất ưu tiên 2 số</option><option value="bac-nho">Bạc nhớ D+1</option><option value="bong-am-duong">Bóng âm – dương</option><option value="ghep-g7">Ghép giải bảy</option><option value="ghep-gdb-g4-g5">Ghép GĐB – G4 – G5</option></select></label><button onClick={onLoad}>Lọc kết quả đã về</button></section>;
}

function InternalBacktest({report,onRefresh,loading}) {
  const percent=value=>`${(Number(value||0)*100).toFixed(1)}%`;
  return <section className="cms-panel"><div className="cms-panel-title"><div><p className="cms-kicker">BẢNG ĐỐI CHỨNG DUY NHẤT</p><h2>Lô gan & lô rơi</h2><p className="cms-muted">Tỷ lệ theo từng lượt số, khác tỷ lệ trúng ít nhất một trong hai số. Không tự đưa vào VIP.</p></div><button onClick={onRefresh} disabled={loading}>{loading?'Đang tính…':'Làm mới đối chứng'}</button></div>{report ? <><p className="cms-muted">{formatDate(report.sourceFrom)}–{formatDate(report.sourceThrough)} · Nền {percent(report.baselineRate)}</p><div className="cms-table-wrap"><table><thead><tr><th>Phương pháp</th><th>Trúng / lượt số</th><th>Tỷ lệ</th><th>365 kỳ gần</th><th>Cận dưới gần</th></tr></thead><tbody>{report.methods?.map(method=><tr key={method.key}><td>{method.name}</td><td>{method.wins}/{method.samples}</td><td>{percent(method.rate)}</td><td>{percent(method.recentRate)}</td><td>{percent(method.recentLowerBound)}</td></tr>)}</tbody></table></div></> : <p>Chưa có báo cáo đối chứng.</p>}<p className="cms-muted">Đã lưu trữ khỏi giao diện chính: Balanced Distinct, Prequential, Ensemble và các công thức tài liệu. Báo cáo cũ được giữ nguyên.</p></section>;
}

export default function AdminApp() {
  const [token, setToken] = useState(() => sessionStorage.getItem('xsmbCmsToken') || '');
  const [page, setPage] = useState('overview');
  const [data, setData] = useState({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [credentials, setCredentials] = useState({ username: 'admin', password: '' });
  const [resultRange, setResultRange] = useState({ from: '2005-01-01', to: new Date().toISOString().slice(0, 10) });
  const [vipResultRange, setVipResultRange] = useState({ from: '2026-01-01', to: new Date().toISOString().slice(0, 10), window: '3', numberSize: '2', source: 'all' });
  const active = useMemo(() => menu.find(([key]) => key === page), [page]);

  async function load(target = page) {
    if (!token) return;
    setLoading(true); setError('');
    try {
      const endpoint = target === 'overview' ? '/overview' : target === 'api' ? '/api-status' : target === 'payments' ? '/payments' : target === 'notifications' ? '/notifications' : target === 'users' ? '/users' : target === 'plans' ? '/plans' : target === 'vip-results' ? `/vip-results?from=${vipResultRange.from}&to=${vipResultRange.to}&window=${vipResultRange.window}&numberSize=${vipResultRange.numberSize}&source=${vipResultRange.source}` : target === 'research' ? '/research-backtest' : `/results?from=${resultRange.from}&to=${resultRange.to}`;
      const next = await request(endpoint, token);
      const plans = target === 'users' ? await request('/plans', token) : null;
      setData((current) => ({ ...current, [target]: next, ...(plans ? { plans } : {}) }));
    } catch (err) {
      if (/phiên quản trị/i.test(err.message)) { sessionStorage.removeItem('xsmbCmsToken'); setToken(''); }
      setError(err.message);
    } finally { setLoading(false); }
  }

  useEffect(() => { load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, page]);

  useEffect(() => {
    if (!token || !['overview','database','vip-results'].includes(page)) return;
    let cancelled = false, refreshing = false;
    const refresh = async () => {
      if (refreshing || document.visibilityState === 'hidden') return;
      refreshing = true;
      try {
        const endpoint = page === 'overview' ? '/overview' : page === 'database' ? `/results?from=${resultRange.from}&to=${resultRange.to}` : `/vip-results?from=${vipResultRange.from}&to=${vipResultRange.to}&window=${vipResultRange.window}&numberSize=${vipResultRange.numberSize}&source=${vipResultRange.source}`;
        const next = await request(endpoint, token, {cache:'no-store'});
        if (!cancelled) setData(current => ({...current,[page]:next}));
      } catch { /* The explicit reload retains normal error handling. */ }
      finally { refreshing = false; }
    };
    const timer = setInterval(refresh,30000);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return () => {cancelled=true;clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  }, [token,page,resultRange.from,resultRange.to,vipResultRange.from,vipResultRange.to,vipResultRange.window,vipResultRange.numberSize,vipResultRange.source]);

  async function handleLogin(event) {
    event.preventDefault(); setLoading(true); setError('');
    try {
      const result = await request('/login', '', { method: 'POST', body: JSON.stringify(credentials) });
      sessionStorage.setItem('xsmbCmsToken', result.token); setToken(result.token);
    } catch (err) { setError(err.message); } finally { setLoading(false); }
  }
  function logout() { sessionStorage.removeItem('xsmbCmsToken'); setToken(''); setData({}); }

  async function createUser(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await request('/users', token, { method: 'POST', body: JSON.stringify({ username: form.get('username'), fullName: form.get('fullName'), role: form.get('role'), membershipPlanId: form.get('plan') || null }) });
      event.currentTarget.reset(); await load('users');
    } catch (err) { setError(err.message); }
  }
  async function updateUser(user, field, value) {
    try { await request(`/users/${user.id}`, token, { method: 'PATCH', body: JSON.stringify({ role: field === 'role' ? value : user.role, status: field === 'status' ? value : user.status, membershipPlanId: field === 'plan' ? (value || null) : user.membership_plan_id }) }); await load('users'); } catch (err) { setError(err.message); }
  }
  async function deleteUser(user) {
    if (!window.confirm(`Xoá vĩnh viễn user “${user.username}”? Hành động này không thể hoàn tác.`)) return;
    try { await request(`/users/${user.id}`, token, { method: 'DELETE' }); await load('users'); } catch (err) { setError(err.message); }
  }
  async function createPlan(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await request('/plans', token, { method: 'POST', body: JSON.stringify({ name: form.get('name'), price: Number(form.get('price')), discountPercent: Number(form.get('discountPercent') || 0), discountEndsOn: form.get('discountEndsOn') || null, durationDays: Number(form.get('durationDays')), features: String(form.get('features')).split(',').map((item) => item.trim()).filter(Boolean) }) });
      event.currentTarget.reset(); await load('plans');
    } catch (err) { setError(err.message); }
  }
  async function togglePlan(plan) {
    try { await request(`/plans/${plan.id}`, token, { method: 'PATCH', body: JSON.stringify({ status: plan.status === 'active' ? 'inactive' : 'active' }) }); await load('plans'); } catch (err) { setError(err.message); }
  }
  async function saveCrawler(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      setError(''); setNotice('');
      await request('/settings/crawler', token, { method: 'PUT', body: JSON.stringify({ settingValue: { source: form.get('source'), schedule: form.get('schedule'), enabled: form.get('enabled') === 'on' } }) });
      await load('api');
      setNotice('Đã lưu lịch quét. Server sẽ áp dụng giờ mới trong tối đa 1 phút.');
    } catch (err) { setError(err.message); }
  }
  async function runManualCrawl(date) {
    try {
      setLoading(true); setError(''); setNotice('');
      const result = await request('/crawl', token, { method: 'POST', body: JSON.stringify({ date }) });
      await load('overview');
      await load('api');
      setNotice(result.message || 'Đã crawl dữ liệu và bắt đầu cập nhật các thống kê.');
    } catch (err) { setError(err.message); } finally { setLoading(false); }
  }
  async function savePayments(settings) {
    try {
      await request('/payments', token, { method: 'PUT', body: JSON.stringify({ settings }) });
      await load('payments');
    } catch (err) { setError(err.message); throw err; }
  }
  async function saveTelegram(values) {
    try {
      await request('/notifications/telegram', token, { method: 'PUT', body: JSON.stringify(values) });
      await load('notifications');
    } catch (err) { setError(err.message); throw err; }
  }
  async function resetPassword(user, newPassword) {
    await request(`/users/${user.id}/reset-password`, token, {method:'POST',body:JSON.stringify({newPassword})});
    setNotice(`Đã đặt lại mật khẩu cho ${user.username}. Các phiên đăng nhập đã được thu hồi.`);
  }
  async function unlockDevices(user) {
    if (!window.confirm(`Mở khóa thiết bị cho ${user.username}? Danh sách thiết bị và phiên đăng nhập sẽ được xóa; gói VIP giữ nguyên.`)) return;
    try { await request(`/users/${user.id}/unlock-devices`, token, {method:'POST'}); await load('users'); } catch(error) { setError(error.message); }
  }
  async function resolvePaymentRequest(id, status, isApipay = false) {
    const label = status === 'approved' ? 'xác nhận đã thanh toán và nâng gói' : 'từ chối yêu cầu';
    if (!window.confirm(isApipay && status === 'approved' ? 'Bạn đã kiểm tra tiền thực nhận, đúng số tiền và mã đơn trong ngân hàng/APIpay? Duyệt tay sẽ cấp VIP ngay; webhook đến sau không cấp thêm lần nữa.' : `Bạn có chắc muốn ${label}?`)) return;
    try {
      await request(`/payment-requests/${id}`, token, { method: 'PATCH', body: JSON.stringify({ status }) });
      await load('notifications');
    } catch (err) { setError(err.message); }
  }
  async function refreshResearch() {
    try {
      setLoading(true); setError('');
      const result = await request('/research-backtest/refresh', token, { method: 'POST', body: '{}' });
      setData((current) => ({ ...current, research: result }));
      setNotice('Đã cập nhật báo cáo backtest nội bộ.');
    } catch (err) { setError(err.message); } finally { setLoading(false); }
  }
  if (!token) return <main className="cms-login-page"><NoticePopup message={error} type="error" onClose={() => setError('')} /><section className="cms-login-card"><a className="cms-login-brand" href="/">Kết quả <b>XSMB</b><span>CMS</span></a><p className="cms-kicker">KHU VỰC QUẢN TRỊ</p><h1>Đăng nhập quản trị</h1><p>Quản lý vận hành ketquaxsmb.online.</p><form onSubmit={handleLogin}><label>Tên đăng nhập<input autoComplete="username" value={credentials.username} onChange={(event) => setCredentials({ ...credentials, username: event.target.value })} /></label><label>Mật khẩu<input type="password" autoComplete="current-password" value={credentials.password} onChange={(event) => setCredentials({ ...credentials, password: event.target.value })} /></label><button disabled={loading}>{loading ? 'Đang kiểm tra…' : 'Vào CMS'}</button></form><a className="cms-back" href="/">← Quay lại website</a></section></main>;

  const content = () => {
    if (page === 'plans') return <PlanManager plans={data.plans?.plans} onCreate={createPlan} onToggle={togglePlan} onSave={async (plan, values) => {
      try {
        await request(`/plans/${plan.id}`, token, { method: 'PATCH', body: JSON.stringify({ ...values, status: plan.status }) });
        await load('plans');
      } catch (err) { setError(err.message); throw err; }
    }} />;
    if (page === 'overview') {
      const overview = data.overview;
      return <><div className="cms-stat-grid"><Card label="Kỳ quay đã lưu" value={overview?.draws.total?.toLocaleString('vi-VN')} note={`Từ ${formatDate(overview?.draws.first_date)} đến ${formatDate(overview?.draws.latest_date)}`} /><Card label="User đang hoạt động" value={overview?.users.active} note={`${overview?.users.total ?? 0} user trong CMS`} /><Card label="Gói đang mở bán" value={overview?.plans.active} note={`${overview?.plans.total ?? 0} gói đã cấu hình`} /></div><section className="cms-panel"><div className="cms-panel-title"><div><p className="cms-kicker">NHẬT KÝ QUÉT DỮ LIỆU</p><h2>Lần vận hành gần nhất</h2></div><span className="cms-badge">PostgreSQL local</span></div><div className="cms-table-wrap"><table><thead><tr><th>Nguồn</th><th>Khoảng dữ liệu</th><th>Thành công</th><th>Lỗi</th><th>Hoàn tất</th></tr></thead><tbody>{overview?.crawlRuns?.map((run, index) => <tr key={index}><td>{run.source_name}</td><td>{formatDate(run.from_date)} — {formatDate(run.to_date)}</td><td><b className="cms-success">{run.successful_days}</b> ngày</td><td>{run.failed_days}</td><td>{run.finished_at ? new Date(run.finished_at).toLocaleString('vi-VN') : 'Đang chạy'}</td></tr>) || <tr><td colSpan="5">Chưa có nhật ký.</td></tr>}</tbody></table></div></section></>;
    }
    if (page === 'crawl') return <ManualCrawlPanel onRun={runManualCrawl} running={loading} />;
    if (page === 'api') {
      const crawlerSetting = data.api?.settings?.find((setting) => setting.setting_key === 'crawler');
      const crawler = crawlerSetting?.setting_value || {};
      return <>
        <section className="cms-service-grid">{data.api?.services?.map((service) => <article className="cms-service" key={service.name}><span className={`cms-state ${service.status}`}></span><div><b>{service.name}</b><small>{service.path}</small></div><em>{service.detail || 'Đang hoạt động'}</em></article>)}</section>
        <section className="cms-panel cms-form-panel">
          <div><p className="cms-kicker">CẤU HÌNH QUÉT</p><h2>Nguồn và lịch cập nhật</h2><p className="cms-muted">Giờ đã lưu được server đọc tự động, theo múi giờ Việt Nam.</p></div>
          <form className="cms-inline-form" key={crawlerSetting?.updated_at || 'crawler-default'} onSubmit={saveCrawler}>
            <label>Nguồn dữ liệu<input name="source" defaultValue={crawler.source || 'Minh Ngọc'} /></label>
            <label>Lịch quét<input name="schedule" type="time" defaultValue={crawlerTime(crawler.schedule)} required /></label>
            <label className="cms-checkbox"><input name="enabled" type="checkbox" defaultChecked={crawler.enabled !== false} /> Bật quét tự động</label>
            <button>Lưu cấu hình</button>
          </form>
        </section>
      </>;
    }
    if (page === 'payments') return <PaymentSettings settings={data.payments?.settings} updatedAt={data.payments?.updatedAt} onSave={savePayments} />;
    if (page === 'notifications') return <NotificationCenter data={data.notifications} onSaveTelegram={saveTelegram} onResolve={resolvePaymentRequest} />;
    if (page === 'vip-results') return <><VipResultSourceFilter range={vipResultRange} onRangeChange={setVipResultRange} onLoad={() => load('vip-results')} /><VipResults data={data['vip-results']} range={vipResultRange} onRangeChange={setVipResultRange} onLoad={() => load('vip-results')} /></>;
    if (page === 'research') return <div className="cms-reports-visible"><Hot14Backtest token={token} maxDate={data.research?.report?.sourceThrough} /><SalemBacktest token={token} maxDate={data.research?.report?.sourceThrough} /><CmsVip2Backtest token={token} maxDate={data.research?.report?.sourceThrough} /><InternalBacktest report={data.research?.report} onRefresh={refreshResearch} loading={loading} /></div>;
    if (page === 'users') return <><section className="cms-panel cms-form-panel"><div><p className="cms-kicker">THÊM TÀI KHOẢN</p><h2>Tạo user mới</h2></div><form className="cms-inline-form cms-user-form" onSubmit={createUser}><label>Tên đăng nhập<input name="username" required placeholder="vd: thanhnguyen" /></label><label>Họ tên<input name="fullName" placeholder="Không bắt buộc" /></label><label>Vai trò<select name="role"><option value="member">Member</option><option value="admin">Admin</option></select></label><label>Gói<select name="plan"><option value="">Chưa có gói</option>{data.plans?.plans?.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}</select></label><button>Tạo user</button></form></section><UserTable users={data.users?.users} plans={data.plans?.plans} onUpdate={updateUser} onDelete={deleteUser} onUnlockDevices={unlockDevices} onResetPassword={resetPassword} /></>;
    if (page === 'plans') return <><section className="cms-plan-grid">{data.plans?.plans?.map((plan) => <article className="cms-plan" key={plan.id}><div><span className={`cms-badge ${plan.status}`}>{plan.status === 'active' ? 'Đang mở' : 'Tạm ẩn'}</span><h2>{plan.name}</h2><strong>{plan.purchase_state === 'coming_soon' ? 'Coming soon' : plan.purchase_state === 'trial' ? 'Miễn phí' : formatMoney(plan.price)}</strong>{plan.discount_percent > 0 && <small>Giảm {plan.discount_percent}% · đến {formatDate(plan.discount_ends_on)}{plan.discount_active ? ` · Còn ${formatMoney(plan.payable_price)}` : ' · Chưa áp dụng hoặc đã hết hạn'}</small>}<small>{plan.duration_months ? `${plan.duration_months} tháng` : `${plan.duration_days} ngày`}{!plan.plan_key ? ' · Gói cũ, không hiển thị ngoài site' : ''}</small></div><ul>{plan.features?.map((feature) => <li key={feature}>{feature}</li>)}</ul><button className="cms-text-button" onClick={() => togglePlan(plan)}>{plan.status === 'active' ? 'Tạm ẩn gói' : 'Mở lại gói'}</button></article>)}</section><section className="cms-panel cms-form-panel"><div><p className="cms-kicker">GÓI MỚI</p><h2>Thêm gói thành viên</h2></div><form className="cms-inline-form" onSubmit={createPlan}><label>Tên gói<input name="name" required /></label><label>Giá (VNĐ)<input name="price" type="number" min="0" required /></label><label>Chiết khấu (%)<input name="discountPercent" type="number" min="0" max="99" step="1" defaultValue="0" /></label><label>Ngày kết thúc ưu đãi<input name="discountEndsOn" type="date" /></label><label>Số ngày<input name="durationDays" type="number" min="1" required /></label><label>Tính năng<input name="features" placeholder="Cách nhau bằng dấu phẩy" /></label><button>Tạo gói</button></form></section></>;
    return <><section className="cms-panel cms-form-panel"><div><p className="cms-kicker">POSTGRESQL</p><h2>Tra cứu kết quả đã lưu</h2><p className="cms-muted">Hiển thị giải đặc biệt để kiểm tra nhanh dữ liệu kỳ quay.</p></div><form className="cms-inline-form cms-results-filter" onSubmit={(event) => { event.preventDefault(); load('database'); }}><label>Từ ngày<DateInput value={resultRange.from} onChange={(value) => setResultRange({ ...resultRange, from: value })} /></label><label>Đến ngày<DateInput value={resultRange.to} onChange={(value) => setResultRange({ ...resultRange, to: value })} /></label><button>Tải kết quả</button></form></section><section className="cms-panel"><div className="cms-panel-title"><div><p className="cms-kicker">KẾT QUẢ XSMB</p><h2>{data.database?.total?.toLocaleString('vi-VN') || 0} kỳ trong khoảng chọn</h2></div></div><div className="cms-table-wrap"><table><thead><tr><th>Ngày quay</th><th>Giải đặc biệt</th><th>Thời gian lưu</th></tr></thead><tbody>{data.database?.results?.map((row) => <tr key={row.draw_date}><td><b>{formatDate(row.draw_date)}</b></td><td className="cms-special">{row.special_prize?.join(' · ')}</td><td>{new Date(row.crawled_at).toLocaleString('vi-VN')}</td></tr>) || <tr><td colSpan="3">Đang tải dữ liệu…</td></tr>}</tbody></table></div></section></>;
  };

  return <div className="cms-app"><NoticePopup message={error || notice} type={error ? 'error' : 'success'} onClose={() => { setError(''); setNotice(''); }} /><header className="cms-topbar"><a href="/" className="cms-site-link">← Website</a><div><span className="cms-kicker">KEQUAXSMB.ONLINE</span><strong>Control room</strong></div><button className="cms-logout" onClick={logout}>Đăng xuất</button></header><label className="cms-mobile-nav">Chức năng quản trị<select value={page} onChange={event=>setPage(event.target.value)}>{menu.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><div className="cms-layout"><aside className="cms-sidebar"><a className="cms-brand" href="/admin"><span>KS</span><b>Kết quả <em>XSMB</em></b></a><p className="cms-sidebar-label">QUẢN TRỊ HỆ THỐNG</p><nav>{menu.map(([key, label]) => <button className={page === key ? 'active' : ''} key={key} onClick={() => setPage(key)}>{label}</button>)}</nav><div className="cms-sidebar-note"><b>PostgreSQL</b><span>Đang kết nối dữ liệu XSMB local.</span></div></aside><main className="cms-workspace"><div className="cms-heading"><div><p className="cms-kicker">CMS WORKSPACE</p><h1>{active?.[1]}</h1><p>{active?.[2]}</p></div>{loading && <span className="cms-loading">Đang cập nhật…</span>}</div>{content()}</main></div></div>;
}

const DEFAULT_PAYMENT_SETTINGS = {
  vietqr: { enabled: false, bankCode: '', accountNumber: '', accountName: '', transferContent: '', accounts: [] },
  momo: { enabled: false, partnerCode: '', endpoint: 'https://test-payment.momo.vn/v2/gateway/api/create' },
  zalopay: { enabled: false, appId: '', endpoint: 'https://sb-openapi.zalopay.vn/v2/create' },
  viettelpay: { enabled: false, merchantCode: '', endpoint: '' },
};

const PAYMENT_GATEWAYS = [
  { key: 'vietqr', name: 'Chuyển khoản ngân hàng · VietQR', description: 'Hiện mã thanh toán qua ngân hàng trên trang nạp gói.', fields: [['bankCode', 'Mã ngân hàng', 'VD: VCB'], ['accountNumber', 'Số tài khoản', ''], ['accountName', 'Tên chủ tài khoản', ''], ['transferContent', 'Nội dung chuyển khoản', 'VD: XSMB {username}']] },
  { key: 'momo', name: 'MoMo', description: 'Sẵn sàng lưu định danh đối tác; khóa bí mật sẽ cấu hình bằng biến môi trường khi tích hợp API thật.', fields: [['partnerCode', 'Partner code', ''], ['endpoint', 'API endpoint', '']] },
  { key: 'zalopay', name: 'ZaloPay', description: 'Sẵn sàng lưu App ID và endpoint sandbox/production.', fields: [['appId', 'App ID', ''], ['endpoint', 'API endpoint', '']] },
  { key: 'viettelpay', name: 'Viettel Money', description: 'Sẵn sàng lưu mã merchant và endpoint tích hợp.', fields: [['merchantCode', 'Merchant code', ''], ['endpoint', 'API endpoint', '']] },
];

function PaymentSettings({ settings, updatedAt, onSave }) {
  const [form, setForm] = useState(DEFAULT_PAYMENT_SETTINGS);
  const [saving, setSaving] = useState(false);
  useEffect(() => setForm(Object.fromEntries(Object.keys(DEFAULT_PAYMENT_SETTINGS).map((key) => [key, { ...DEFAULT_PAYMENT_SETTINGS[key], ...(settings?.[key] || {}) }]))), [settings]);
  const change = (gateway, field, value) => setForm((current) => ({ ...current, [gateway]: { ...current[gateway], [field]: value } }));
  const bankRows = [form.vietqr,...(form.vietqr.accounts || [])];
  function changeBank(index, field, value) {
    if (index === 0) return change('vietqr',field,value);
    change('vietqr','accounts',form.vietqr.accounts.map((row,i) => i === index-1 ? {...row,[field]:value} : row));
  }
  function removeBank(index) {
    const rows = bankRows.filter((_,i) => i !== index);
    setForm(current => ({...current,vietqr:{...current.vietqr,...rows[0],accounts:rows.slice(1)}}));
  }
  async function submit(event) {
    event.preventDefault(); setSaving(true);
    try { await onSave(form); } finally { setSaving(false); }
  }
  return <form className="cms-payment-form" onSubmit={submit}><section className="cms-panel cms-payment-intro"><div><p className="cms-kicker">THIẾT LẬP CỔNG</p><h2>Phương thức thanh toán</h2><p className="cms-muted">Bật phương thức sau khi đã có thông tin merchant. VietQR chọn ngẫu nhiên một tài khoản nhận khi tạo yêu cầu thanh toán.</p></div>{updatedAt && <small>Cập nhật: {new Date(updatedAt).toLocaleString('vi-VN')}</small>}</section><div className="cms-payment-grid">{PAYMENT_GATEWAYS.map((gateway) => <section className="cms-panel cms-payment-card" key={gateway.key}><header><div><p className="cms-kicker">CỔNG THANH TOÁN</p><h2>{gateway.name}</h2></div><label className="cms-gateway-toggle"><input type="checkbox" checked={form[gateway.key].enabled} onChange={(event) => change(gateway.key, 'enabled', event.target.checked)} /><span>{form[gateway.key].enabled ? 'Đang bật' : 'Chưa bật'}</span></label></header><p className="cms-muted">{gateway.description}</p>{gateway.key === 'vietqr' ? <div className="cms-bank-accounts">{bankRows.map((account,index) => <section className="cms-bank-account" key={index}><header><b>Tài khoản {index+1}</b>{bankRows.length > 1 && <button type="button" onClick={() => removeBank(index)}>Xóa STK</button>}</header><div className="cms-payment-fields">{gateway.fields.map(([field,label,placeholder]) => <label key={field}>{label}<input value={account[field] || ''} placeholder={placeholder} onChange={event => changeBank(index,field,event.target.value)} /></label>)}</div></section>)}<button type="button" onClick={() => change('vietqr','accounts',[...(form.vietqr.accounts || []),{bankCode:'',accountNumber:'',accountName:'',transferContent:''}])}>+ Thêm STK</button></div> : <div className="cms-payment-fields">{gateway.fields.map(([field, label, placeholder]) => <label key={field}>{label}<input value={form[gateway.key][field]} placeholder={placeholder} onChange={(event) => change(gateway.key, field, event.target.value)} /></label>)}</div>}</section>)}</div><div className="cms-payment-actions"><button disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu cấu hình cổng thanh toán'}</button></div></form>;
}

function NotificationCenter({ data, onSaveTelegram, onResolve }) {
  const canReview = (item) => item.payment_method === 'apipay' ? ['draft', 'pending'].includes(item.status) && item.apipay_sandbox === false && Boolean(item.apipay_provider_id) : item.status === 'pending';
  const [telegram, setTelegram] = useState({ token: '', chatId: '' });
  const [saving, setSaving] = useState(false);
  useEffect(() => setTelegram({ token: '', chatId: data?.telegram?.chatId || '' }), [data?.telegram?.chatId]);
  async function save(event) { event.preventDefault(); setSaving(true); try { await onSaveTelegram(telegram); } finally { setSaving(false); } }
  const method = { vietqr: 'VietQR', momo: 'MoMo', zalopay: 'ZaloPay', viettelpay: 'Viettel Money' };
  return <><section className="cms-panel cms-telegram-panel"><div><p className="cms-kicker">THÔNG BÁO TELEGRAM</p><h2>Nhận đăng ký mới & yêu cầu nạp gói</h2><p className="cms-muted">Hai ô để trống khi chưa cấu hình. Khi bật, bot thông báo đăng ký mới và yêu cầu nạp gói đã gửi đối soát; đây chưa phải xác nhận tiền đã vào tài khoản. Bot cần quyền gửi tin trong nhóm/channel.</p></div><p className="cms-muted">{data?.telegram?.enabled ? 'Đang bật thông báo Telegram' : 'Chưa bật thông báo Telegram'}</p><form onSubmit={save}><label>Bot token<input type="password" value={telegram.token} placeholder={data?.telegram?.tokenConfigured ? 'Đã lưu token — để trống nếu không đổi' : 'Chưa cấu hình — nhập sau'} onChange={(event) => setTelegram({ ...telegram, token: event.target.value })} /></label><label>Chat ID / tên channel<input value={telegram.chatId} placeholder="Nhập Chat ID nhóm hoặc @channel khi cấu hình" onChange={(event) => setTelegram({ ...telegram, chatId: event.target.value })} /></label><button disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu Telegram'}</button></form></section><section className="cms-panel"><div className="cms-panel-title"><div><p className="cms-kicker">YÊU CẦU THANH TOÁN</p><h2>{data?.requests?.filter((item) => canReview(item)).length || 0} yêu cầu chờ xử lý</h2></div></div><div className="cms-table-wrap"><table><thead><tr><th>Mã giao dịch</th><th>Thành viên</th><th>Gói</th><th>Phương thức</th><th>Số tiền</th><th>Thời điểm</th><th>Trạng thái</th><th>Xử lý</th></tr></thead><tbody>{data?.requests?.map((item) => <tr key={item.id}><td><b className="cms-special">{item.apipay_content || item.transaction_code || '—'}</b></td><td><b>{item.username}</b><small>{item.email || '—'}</small></td><td>{item.plan_name}</td><td>{item.payment_method === 'apipay' ? item.apipay_sandbox ? 'APIpay · Sandbox' : 'APIpay' : method[item.payment_method] || item.payment_method}{item.payment_instructions && <small>{item.payment_instructions.bankCode} · {item.payment_instructions.accountNumber}<br />{item.payment_instructions.accountName}</small>}</td><td>{formatMoney(item.amount)}</td><td>{new Date(item.created_at).toLocaleString('vi-VN')}</td><td><span className={`cms-badge ${item.status === 'pending' ? '' : item.status === 'rejected' ? 'inactive' : ''}`}>{item.status === 'draft' ? 'Chờ thanh toán' : item.status === 'pending' ? 'Chờ xác nhận' : item.status === 'approved' ? 'Đã duyệt' : 'Đã từ chối'}</span>{item.reviewed_by && <small>{item.reviewed_by === 'apipay-webhook' ? 'Tự động · APIpay' : `Duyệt tay · ${item.reviewed_by}`}</small>}</td><td>{canReview(item) ? <div className="cms-payment-request-actions"><button onClick={() => onResolve(item.id, 'approved', item.payment_method === 'apipay')}>Duyệt tay</button><button onClick={() => onResolve(item.id, 'rejected', item.payment_method === 'apipay')}>Từ chối</button></div> : item.payment_method === 'apipay' && item.apipay_sandbox ? 'Sandbox — không cấp VIP' : '—'}</td></tr>) || <tr><td colSpan="8">Chưa có yêu cầu thanh toán.</td></tr>}</tbody></table></div></section></>;
}

function UserTable({ users, plans, onUpdate, onDelete, onUnlockDevices, onResetPassword }) {
  const [editingPassword,setEditingPassword]=useState(null);
  const [password,setPassword]=useState('');
  const [confirmation,setConfirmation]=useState('');
  const [passwordError,setPasswordError]=useState('');
  const [savingPassword,setSavingPassword]=useState(false);
  function openPassword(user){setPassword('');setConfirmation('');setPasswordError('');setEditingPassword(user);}
  async function savePassword(event){
    event.preventDefault();if(savingPassword)return;
    if(password!==confirmation){setPasswordError('Hai mật khẩu không khớp.');return;}
    setSavingPassword(true);setPasswordError('');
    try{await onResetPassword(editingPassword,password);setEditingPassword(null);setPassword('');setConfirmation('');}catch(error){setPasswordError(error.message);}finally{setSavingPassword(false);}
  }

  return <><section className="cms-panel"><div className="cms-panel-title"><div><p className="cms-kicker">DANH SÁCH USER</p><h2>{users?.length || 0} tài khoản</h2></div></div><div className="cms-table-wrap"><table><thead><tr><th>User</th><th>Vai trò</th><th>Gói thành viên</th><th>Trạng thái</th><th>Thao tác</th><th>Ngày tạo</th></tr></thead><tbody>{users?.map((user) => <tr key={user.id}><td><b>{user.username}</b><small>{user.full_name || '—'}</small><details><summary>{user.devices?.length || 0}/3 thiết bị{user.device_locked_at ? ' · Đã khóa' : ''}</summary>{user.devices?.map((device,index) => { const summary=summarizeDevice(device.userAgent); return <small className="cms-device-line" key={index}>{summary.browser} · {summary.type} · IP {displayDeviceIp(device.lastIp)} · {displayDeviceTime(device.lastSeen)}</small>; })}</details></td><td><select value={user.role} onChange={(event) => onUpdate(user, 'role', event.target.value)}><option value="member">Member</option><option value="admin">Admin</option></select></td><td><MembershipPlanEditor user={user} plans={plans} onSave={onUpdate} /></td><td><button className={`cms-status ${user.status}`} onClick={() => onUpdate(user, 'status', user.status === 'active' ? 'inactive' : 'active')}>{user.status === 'active' ? 'Đang hoạt động' : 'Đình chỉ'}</button></td><td>{(user.device_locked_at || user.devices?.length > 0) && <button onClick={() => onUnlockDevices(user)}>{user.device_locked_at ? 'Mở khóa thiết bị' : 'Đặt lại thiết bị'}</button>}{user.role === 'member' && <button onClick={() => openPassword(user)}>Sửa mật khẩu</button>}{user.role === 'member' ? <button className="cms-delete-user" onClick={() => onDelete(user)}>Xoá user</button> : <small>Admin được bảo vệ</small>}</td><td>{formatDate(user.created_at)}</td></tr>) || <tr><td colSpan="6">Đang tải user…</td></tr>}</tbody></table></div></section>{editingPassword && <div className="cms-password-modal" role="dialog" aria-modal="true" aria-label="Đặt lại mật khẩu thành viên"><section className="cms-panel"><h2>Đặt lại mật khẩu</h2><p>{editingPassword.username}</p><form onSubmit={savePassword}><label>Mật khẩu mới<input autoFocus type="password" autoComplete="new-password" minLength="10" maxLength="128" required value={password} onChange={event=>setPassword(event.target.value)} /></label><label>Nhập lại mật khẩu<input type="password" autoComplete="new-password" minLength="10" maxLength="128" required value={confirmation} onChange={event=>setConfirmation(event.target.value)} /></label><small>10–128 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt. Phiên đăng nhập cũ sẽ bị thu hồi.</small>{passwordError && <p role="alert">{passwordError}</p>}<div><button disabled={savingPassword}>{savingPassword?'Đang lưu…':'Lưu mật khẩu'}</button><button type="button" disabled={savingPassword} onClick={()=>{setEditingPassword(null);setPassword('');setConfirmation('');}}>Hủy</button></div></form></section></div>}</>;
}

function MembershipPlanEditor({ user, plans, onSave }) {
  const [planId, setPlanId] = useState(String(user.membership_plan_id || ''));
  useEffect(() => setPlanId(String(user.membership_plan_id || '')), [user.membership_plan_id]);
  const changed = planId !== String(user.membership_plan_id || '');
  return <div className="cms-plan-editor"><select value={planId} onChange={(event) => setPlanId(event.target.value)}><option value="">Chưa cấp gói</option>{plans?.map((plan) => <option key={plan.id} value={plan.id}>{plan.name} · {formatMoney(plan.price)}</option>)}</select><button className="cms-save-plan" disabled={!changed} onClick={() => onSave(user, 'plan', planId)}>Lưu gói</button><small>{user.membership_plan_name ? 'Gói hiện tại có thể thay đổi.' : 'Chọn gói rồi bấm Lưu gói.'}</small></div>;
}

function PlanManager({ plans, onCreate, onToggle, onSave }) {
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (editing) document.querySelector('.cms-edit-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [editing]);

  function openEdit(plan) {
    setEditing(plan);
  }

  async function submitEdit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    try {
      await onSave(editing, {
        name: form.get('name'),
        price: Number(form.get('price')),
        discountPercent: Number(form.get('discountPercent') || 0),
        discountEndsOn: form.get('discountEndsOn') || null,
        durationDays: Number(form.get('durationDays')),
        features: String(form.get('features')).split('\n').map((item) => item.trim()).filter(Boolean),
      });
      setEditing(null);
    } catch { /* The parent displays the request error; keep the form open. */ } finally { setSaving(false); }
  }

  return <>
    <section className="cms-plan-grid">{plans?.map((plan) => <article className="cms-plan" key={plan.id}><div><span className={`cms-badge ${plan.status}`}>{plan.status === 'active' ? 'Đang hiển thị' : 'Tạm ẩn'}</span><h2>{plan.name}</h2><strong>{plan.purchase_state === 'coming_soon' ? 'Coming soon' : plan.purchase_state === 'trial' ? 'Miễn phí' : formatMoney(plan.price)}</strong>{plan.discount_percent > 0 && <small>Giảm {plan.discount_percent}% · đến {formatDate(plan.discount_ends_on)}{plan.discount_active ? ` · Còn ${formatMoney(plan.payable_price)}` : ' · Chưa áp dụng hoặc đã hết hạn'}</small>}<small>{plan.duration_months ? `${plan.duration_months} tháng` : `${plan.duration_days} ngày`}{!plan.plan_key ? ' · Gói cũ, không hiển thị ngoài site' : ''}</small></div><ul>{plan.features?.map((feature) => <li key={feature}>{feature}</li>)}</ul><div className="cms-plan-actions"><button className="cms-text-button" onClick={() => openEdit(plan)}>Sửa gói</button><button className="cms-text-button" onClick={() => onToggle(plan)}>{plan.status === 'active' ? 'Ẩn ngoài site' : 'Hiển thị ngoài site'}</button></div></article>)}</section>
    {editing && <section className="cms-panel cms-edit-panel"><div><p className="cms-kicker">CHỈNH SỬA GÓI</p><h2>{editing.name}</h2><p className="cms-muted">Mô tả được dùng chung với trang chủ. Quyền truy cập và thời hạn theo tháng của gói được giữ nguyên. Đổi % hoặc ngày kết thúc sẽ tạo đợt ưu đãi mới; mỗi user được hưởng một lần mỗi đợt.</p></div><form key={editing.id} className="cms-edit-plan-form" onSubmit={submitEdit}><div className="cms-edit-fields"><label>Tên gói<input name="name" required defaultValue={editing.name} /></label><label>Giá (VNĐ)<input name="price" type="number" min="0" required defaultValue={editing.price} /></label><label>Chiết khấu (%)<input name="discountPercent" type="number" min="0" max="99" step="1" defaultValue={editing.discount_percent || 0} /></label><label>Ngày kết thúc ưu đãi<input name="discountEndsOn" type="date" defaultValue={editing.discount_ends_on || ''} /></label><label>{editing.duration_months ? `Thời hạn: ${editing.duration_months} tháng lịch (số ngày quy đổi)` : 'Số ngày'}<input name="durationDays" type="number" min="1" required readOnly={Boolean(editing.duration_months)} defaultValue={editing.duration_days} /></label></div><label>Mô tả quyền lợi (mỗi dòng một mục)<textarea name="features" rows="7" required defaultValue={(editing.features || []).join('\n')} style={{ width: '100%', boxSizing: 'border-box' }} /></label><div className="cms-edit-actions"><button disabled={saving}>{saving ? 'Đang lưu…' : 'Lưu thay đổi'}</button><button type="button" className="cms-cancel-button" onClick={() => setEditing(null)}>Hủy</button></div></form></section>}
    <section className="cms-panel cms-form-panel"><div><p className="cms-kicker">GÓI MỚI</p><h2>Thêm gói thành viên</h2><p className="cms-muted">Gói mới mặc định được hiển thị trên site.</p></div><form className="cms-inline-form cms-plan-form" onSubmit={onCreate}><label>Tên gói<input name="name" required /></label><label>Giá (VNĐ)<input name="price" type="number" min="0" required /></label><label>Chiết khấu (%)<input name="discountPercent" type="number" min="0" max="99" step="1" defaultValue="0" /></label><label>Ngày kết thúc ưu đãi<input name="discountEndsOn" type="date" /></label><label>Số ngày<input name="durationDays" type="number" min="1" required /></label><label>Tính năng<input name="features" placeholder="Cách nhau bằng dấu phẩy" /></label><button>Tạo và hiển thị</button></form></section>
  </>;
}

function FeatureSwitches({ selected, onToggle }) {
  return <div className="cms-feature-switches">{['Tính toán thường', 'Quyền Lợi VIP 1', 'Quyền Lợi VIP 2'].map((group) => <section className="cms-feature-group" key={group}><h3>{group}</h3>{PLAN_FEATURES.filter((item) => item.group === group).map((item) => <label className="cms-feature-switch" key={item.label}><span>{item.label.replace(/^(Thường|VIP 1|VIP 2) · /, '')}</span><input type="checkbox" checked={selected.includes(item.label)} onChange={() => onToggle(item.label)} /><i aria-hidden="true"></i></label>)}</section>)}</div>;
}
