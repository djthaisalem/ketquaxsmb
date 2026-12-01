import GoogleConnect from './GoogleConnect';
import { currentTab, tabUrl } from './tabRoutes.mjs';
import { applySeo } from './seo';
import DateInput from './DateInput';
import MemberGuide from './MemberGuide';
import MemberTour from './MemberTour';
import MembershipBenefits, { PlanCards } from './MembershipBenefits';
import { createContext, memo, useContext, useEffect, useRef, useState } from 'react';
import './member-dashboard.css';
import './member-vip-summary.css';
import './member-vip-history.css';
import './member-payments.css';
import './member-payments-qr.css';
import NoticePopup from './NoticePopup';

const STORAGE_KEY = 'kequaxsmb-member-token';
const API = `${(process.env.REACT_APP_API_URL || '/api').replace(/\/$/, '')}/lottery`;
const money = (value) => `${new Intl.NumberFormat('vi-VN').format(Number(value || 0))}đ`;
const formatDate = (value) => value ? new Date(value).toLocaleDateString('vi-VN') : '—';
const previousDate = (value) => value ? new Date(new Date(`${value}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10) : '';
const formatDateTime = (value) => value ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value)) : '—';
export const MemberContext = createContext(null);

async function api(path, token, options = {}) {
  const response = await fetch(`${API}${path}`, { ...options, credentials: 'include', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.error || 'Không thể xử lý yêu cầu.';
    if (token && (response.status === 401 || data.code === 'DEVICE_LIMIT')) window.dispatchEvent(new CustomEvent('member-session-ended', { detail: { token, message } }));
    throw new Error(message);
  }
  return data;
}

export default function StrategyAccess({ children, statisticsOnly = false }) {
  const [token, setToken] = useState(() => localStorage.getItem(STORAGE_KEY) || '');
  const [member, setMember] = useState(null);
  const [mode, setMode] = useState(() => new URLSearchParams(window.location.search).get('auth') === 'register' ? 'register' : 'login');
  const [form, setForm] = useState({ username: '', password: '' });
  const [registrationMethod, setRegistrationMethod] = useState('phone');
  const [message, setMessage] = useState('');
  const [tourOpen,setTourOpen]=useState(false);

  useEffect(() => {
    if (!token || new URLSearchParams(window.location.search).get('google') === 'success') return;
    let cancelled = false;
    api('/member/account', token).then(({ member: account }) => { if (!cancelled) setMember(account); }).catch(error => { if (!cancelled) { if (localStorage.getItem(STORAGE_KEY) === token) localStorage.removeItem(STORAGE_KEY); setToken(''); setMember(null); setMessage(error.message); } });
    return () => { cancelled = true; };
  }, [token]);

  useEffect(() => {
    const ended = event => { if (event.detail.token !== token) return; if (localStorage.getItem(STORAGE_KEY) === token) localStorage.removeItem(STORAGE_KEY); setToken(''); setMember(null); setMessage(event.detail.message); };
    const storage = event => { if (event.key === STORAGE_KEY) { setToken(event.newValue || ''); setMember(null); } };
    window.addEventListener('member-session-ended', ended); window.addEventListener('storage', storage);
    return () => { window.removeEventListener('member-session-ended', ended); window.removeEventListener('storage', storage); };
  }, [token]);

  useEffect(() => {
    const url = new URL(window.location.href), outcome = url.searchParams.get('google');
    if (!outcome) return;
    const clear = () => { url.searchParams.delete('google'); window.history.replaceState(null, '', url); };
    if (outcome !== 'success') {
      setMessage(outcome === 'link_required' || outcome === 'existing_account' ? 'Email đã có tài khoản. Đăng nhập bằng mật khẩu, vào Tài khoản và chọn Liên kết Google.' : outcome === 'blocked' ? 'Tài khoản đang bị khóa. Liên hệ admin Telegram @ketquaXSMBadmin.' : 'Chưa đăng nhập Google được. Kiểm tra cấu hình Google hoặc thử lại.');
      clear(); return;
    }
    let cancelled = false;
    api('/member/google/complete', '', { method: 'POST', body: '{}' }).then(result => {
      if (cancelled) return;
      clear(); localStorage.setItem(STORAGE_KEY, result.token); setToken(result.token); setMember(result.member); setTourOpen(true);
    }).catch(error => { if (!cancelled) { clear(); setMessage(error.message); } });
    return () => { cancelled = true; };
  }, []);

  async function submit(event) {
    event.preventDefault(); setMessage('');
    try {
      const payload = mode === 'login' ? { username: form.username, password: form.password } : { identity: form.username, password: form.password };
      const result = await api(`/member/${mode}`, '', { method: 'POST', body: JSON.stringify(payload) });
      setTourOpen(true);
      localStorage.setItem(STORAGE_KEY, result.token); setToken(result.token); setMember(result.member);
    } catch (error) { setMessage(error.message); }
  }

  if (!member) return <><NoticePopup message={message} type="error" onClose={() => setMessage('')} /><section className="strategy-access panel"><p className="eyebrow">KHU VỰC THÀNH VIÊN</p><h2>{statisticsOnly ? 'Mở khóa Thống kê' : 'Mở khóa Chiến lược'}</h2><p>{statisticsOnly ? 'Đăng nhập với gói còn hiệu lực để xem thống kê chi tiết.' : 'Đăng nhập để xem các công thức, kiểm thử lịch sử và quản lý gói thành viên.'}</p><div className="access-tabs"><button className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setMessage(''); }}>Đăng nhập</button><button className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setMessage(''); }}>Đăng ký</button></div>{mode === 'register' && <div className="access-tabs" role="group" aria-label="Cách đăng ký"><button type="button" aria-pressed={registrationMethod === 'phone'} className={registrationMethod === 'phone' ? 'active' : ''} onClick={() => { setRegistrationMethod('phone'); setForm({ ...form, username: '' }); setMessage(''); }}>Số điện thoại</button><button type="button" aria-pressed={registrationMethod === 'email'} className={registrationMethod === 'email' ? 'active' : ''} onClick={() => { setRegistrationMethod('email'); setForm({ ...form, username: '' }); setMessage(''); }}>Email</button></div>}<form onSubmit={submit}><label>{mode === 'login' ? 'Email hoặc SĐT' : registrationMethod === 'phone' ? 'Số điện thoại' : 'Email'}<input type={mode === 'register' ? registrationMethod === 'phone' ? 'tel' : 'email' : 'text'} inputMode={mode === 'register' && registrationMethod === 'phone' ? 'tel' : undefined} autoComplete={mode === 'register' ? registrationMethod === 'phone' ? 'tel' : 'email' : 'username'} placeholder={mode === 'register' ? registrationMethod === 'phone' ? '0912345678 hoặc +84912345678' : 'ban@gmail.com' : 'Email hoặc số điện thoại'} maxLength={mode === 'register' && registrationMethod === 'phone' ? 24 : 254} value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} required /></label><label>Mật khẩu<input type="password" maxLength="128" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} minLength="10" title="Ít nhất 10 ký tự gồm chữ hoa, chữ thường, số và ký tự đặc biệt" required /></label>{mode === 'register' && <small>Dùng email hoặc SĐT di động Việt Nam làm tên đăng nhập; thông tin trùng không tạo được tài khoản mới. Chỉ admin và tài khoản test dùng username. Mật khẩu: 10–128 ký tự gồm chữ hoa, chữ thường, số và ký tự đặc biệt. Tạo tài khoản chưa kích hoạt VIP; nhấn Dùng thử để bắt đầu 3 ngày, một lần mỗi tài khoản.</small>}<button type="submit">{mode === 'login' ? 'Đăng nhập' : registrationMethod === 'phone' ? 'Đăng ký bằng SĐT' : 'Đăng ký bằng email'}</button></form><GoogleConnect onError={setMessage} /></section></>;

  if (statisticsOnly) return <StatisticsAccess member={member}>{children}</StatisticsAccess>;

  return <MemberDashboard tourOpen={tourOpen} setTourOpen={setTourOpen} member={member} token={token} setMember={setMember} logout={() => { localStorage.removeItem(STORAGE_KEY); setToken(''); setMember(null); }} strategy={children} />;
}

function StatisticsAccess({ member, children }) {
  const [clock, setClock] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const canUseVip = Boolean((member.membership_active && new Date(member.membership_expires_at).getTime() > clock) || (member.trial_active && new Date(member.trial_ends_at).getTime() > clock));
  return <MemberContext.Provider value={{ canUseVip, openPlans: () => { window.location.href = '/app/plans'; } }}><MemberStatisticsGate>{children}</MemberStatisticsGate></MemberContext.Provider>;
}

export function MemberStatisticsGate({ children }) {
  const member = useContext(MemberContext);
  return member?.canUseVip ? children : <section className="membership-benefits compact"><h3>Thống kê và VIP đang khóa</h3><p>Hết thời gian thử nghiệm, hãy đăng ký gói để tiếp tục xem thống kê chi tiết.</p><button onClick={() => member?.openPlans()}>Xem gói thành viên</button></section>;
}

const MemoVipHistorySummary = memo(VipHistorySummary);

function MemberDashboard({ tourOpen, setTourOpen, member, token, setMember, logout, strategy }) {
  const readTab = () => { const selected = currentTab(); return ['plans','account'].includes(selected) ? selected : 'strategy'; };
  const [tab, setActiveTab] = useState(readTab);
  useEffect(() => { const sync = () => setActiveTab(readTab()); window.addEventListener('popstate', sync); return () => window.removeEventListener('popstate', sync); }, []);
  const setTab = value => {
    setActiveTab(value);
    const url = tabUrl(value);
    window.history.pushState(null, '', url); applySeo();
  };
  const [plans, setPlans] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [numberSize, setNumberSize] = useState('2');
  const [vipWindow, setVipWindow] = useState('2');
  const [selectedPeriod,setSelectedPeriod]=useState(member.trial_active ? '3d' : '');
  const availablePeriods=member.statistic_periods || [];
  const period=availablePeriods.some(item=>item.key===selectedPeriod) ? selectedPeriod : availablePeriods.at(-1)?.key || '';
  const [vipHistory, setVipHistory] = useState([]);
  const [vipLoading, setVipLoading] = useState(true);
  const [historyFilter, setHistoryFilter] = useState({ from: '', to: '', window: '', numberSize: '' });
  const [historyBounds, setHistoryBounds] = useState(null);
  const [historyReload, setHistoryReload] = useState(0);
  const historyWindow = historyFilter.window || vipWindow;
  const historyNumberSize = historyFilter.numberSize || numberSize;
  useEffect(() => { setHistoryFilter({ from: '', to: '', window: '', numberSize: '' }); setHistoryBounds(null); }, [period, member.id]);
  const [clock, setClock] = useState(Date.now());
  const [trialBusy, setTrialBusy] = useState(false);
  const paidActive = Boolean(member.membership_active && new Date(member.membership_expires_at).getTime() > clock);
  const trialActive = !paidActive && Boolean(member.trial_active && new Date(member.trial_ends_at).getTime() > clock);
  const vipActive = paidActive || trialActive;
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => { const refresh = () => api('/member/account', token).then(({member: account}) => setMember(account)).catch(() => {}); const timer = setInterval(refresh, 15000); window.addEventListener('focus', refresh); return () => { clearInterval(timer); window.removeEventListener('focus', refresh); }; }, [token, setMember]);
  const [notice, setNotice] = useState(() => member.trial_active ? `Đăng ký thành công: bạn được dùng thử toàn bộ chức năng VIP đến ${formatDateTime(member.trial_ends_at)}.` : '');
  const [email, setEmail] = useState(member.email || '');
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });

  useEffect(() => { if (tab !== 'plans') return; let cancelled = false; const load = () => Promise.all([api('/member/plans', token), api('/payment-methods')]).then(([{ plans: items }, { methods }]) => { if (!cancelled) { setPlans(items); setPaymentMethods(methods); } }).catch(error => { if (!cancelled) setNotice(error.message); }); load(); const timer = setInterval(load, 60000); return () => { cancelled = true; clearInterval(timer); }; }, [tab, member.membership_expires_at, member.pending_membership_plan_id]);
  useEffect(() => {
    if (!vipActive) { setVipHistory([]); setVipLoading(false); return; }
    let cancelled = false;
    setVipLoading(true); setVipHistory([]);
    const query = new URLSearchParams({ numberSize: historyNumberSize, window: historyWindow, period });
    if (historyFilter.from) query.set('from', historyFilter.from);
    if (historyFilter.to) query.set('to', historyFilter.to);
    api(`/member/vip-history?${query}`, token).then(({ days, bounds }) => { if (!cancelled) { setVipHistory(days); setHistoryBounds(bounds); } }).catch((error) => { if (!cancelled) setNotice(error.message); }).finally(() => { if (!cancelled) setVipLoading(false); });
    return () => { cancelled = true; };
  }, [token, historyNumberSize, historyWindow, vipActive, member.history_from, period, historyFilter.from, historyFilter.to, historyReload]);
  async function updateEmail(event) { event.preventDefault(); try { const { member: account } = await api('/member/email', token, { method: 'PUT', body: JSON.stringify({ email }) }); setMember(account); setNotice('Đã cập nhật email.'); } catch (error) { setNotice(error.message); } }
  async function updatePassword(event) { event.preventDefault(); try { await api('/member/password', token, { method: 'PUT', body: JSON.stringify(passwords) }); setPasswords({ currentPassword: '', newPassword: '' }); setNotice('Đã đổi mật khẩu.'); } catch (error) { setNotice(error.message); } }
  async function activateTrial() { if (trialBusy) return; setTrialBusy(true); try { const {member: account} = await api('/member/trial', token, {method: 'POST'}); setMember(account); setNotice(`Đã kích hoạt thử nghiệm VIP 1 và VIP 2 đến ${formatDateTime(account.trial_ends_at)}.`); } catch (error) { setNotice(error.message); } finally { setTrialBusy(false); } }
  function choosePlan(plan) { if (!paymentMethods.length) return setNotice('Hiện chưa có phương thức thanh toán nào được mở. Vui lòng liên hệ quản trị viên.'); setSelectedPlan(plan); }
  async function submitPayment(paymentMethod, paymentRequestId = null) { try { if (paymentMethod === 'apipay') { if (paymentRequestId) { const { paymentRequest } = await api(`/member/apipay/orders/${paymentRequestId}`, token); if (paymentRequest.status !== 'approved') { setNotice(paymentRequest.sandbox ? 'Đơn thử nghiệm không cấp quyền VIP thật.' : 'Chưa nhận xác nhận thanh toán. Vui lòng kiểm tra lại sau.'); return null; } const { member: account } = await api('/member/account', token); setMember(account); setSelectedPlan(null); setNotice('Đã xác nhận thanh toán và kích hoạt gói.'); return null; } const { paymentRequest } = await api('/member/apipay/checkout', token, { method: 'POST', body: JSON.stringify({ planId: selectedPlan.id }) }); return paymentRequest; } if (paymentRequestId) { await api(`/member/payment-requests/${paymentRequestId}/submit`, token, { method: 'POST' }); const { member: account } = await api('/member/account', token); setMember(account); setSelectedPlan(null); setNotice('Đã thông báo thanh toán cho quản trị viên. Gói sẽ được kích hoạt sau khi đối soát.'); return null; } const { member: account, paymentRequest } = await api('/member/plan-request', token, { method: 'POST', body: JSON.stringify({ planId: selectedPlan.id, paymentMethod }) }); setMember(account); return paymentRequest; } catch (error) { setNotice(error.message); return null; } }
  const trialExpired = Boolean(member.trial_ends_at) && !trialActive && !paidActive;
  const membership = { canUseVip: vipActive, token, numberSize, setNumberSize, vipWindow, setVipWindow, openPlans: () => { setNotice(trialExpired ? `Thời gian dùng thử VIP đã kết thúc lúc ${formatDateTime(member.trial_ends_at)}. Hãy chọn gói phù hợp để tiếp tục dùng VIP.` : 'Tính năng VIP cần gói thành viên. Hãy chọn gói phù hợp để kích hoạt.'); setTab('plans'); } };

  return <MemberContext.Provider value={membership}><NoticePopup message={notice} type={/đã |thành công|dùng thử/i.test(notice) ? 'success' : 'info'} onClose={() => setNotice('')} /><section className="member-dashboard"><header className="member-dashboard-head"><div><p className="eyebrow">TÀI KHOẢN THÀNH VIÊN</p><h2>Xin chào, {member.username}</h2>{member.is_test_account && <p>Tài khoản kiểm thử · Tự gia hạn khi hết hạn</p>}<span>{paidActive ? `Gói hiện tại: ${member.plan_name} · Hết hạn: ${formatDateTime(member.membership_expires_at)}` : trialActive ? `Gói thử nghiệm 3 ngày · Hết hạn: ${formatDateTime(member.trial_ends_at)}` : member.membership_expires_at ? `Gói ${member.plan_name || 'VIP'} · Hạn gói: ${formatDateTime(member.membership_expires_at)} · VIP đang khóa` : trialExpired ? `Dùng thử VIP đã kết thúc ${formatDateTime(member.trial_ends_at)}.` : 'Miễn phí — VIP đang khóa. Vào Gói & nạp để kích hoạt thử nghiệm 3 ngày.'}</span></div><button className="member-logout" onClick={logout}>Đăng xuất</button></header><MemberGuide key={member.id} memberId={member.id} /><MemberTour active={tourOpen} onClose={()=>setTourOpen(false)} /><nav className="member-tabs"><button className={tab === 'strategy' ? 'active' : ''} onClick={() => setTab('strategy')}>Chiến lược</button><button className={tab === 'plans' ? 'active' : ''} onClick={() => setTab('plans')}>Gói & nạp</button><button className={tab === 'account' ? 'active' : ''} onClick={() => setTab('account')}>Tài khoản</button></nav>{tab === 'strategy' && <><MemberStatisticsGate>{strategy}</MemberStatisticsGate>{vipActive && <label className="member-stat-period">Khung thống kê <select value={period} onChange={event=>setSelectedPeriod(event.target.value)}>{availablePeriods.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}</select><small>Gói lớn bao gồm các khung của gói nhỏ. Áp dụng cho winrate, tần suất số/giải và lịch sử VIP.</small></label>}<MembershipBenefits onUpgrade={() => setTab('plans')} period={period} token={token} numberSize={numberSize} window={vipWindow} active={vipActive} accessKey={`${member.membership_plan_id}-${member.membership_expires_at}-${member.trial_ends_at}`} /><section className="member-vip-history-fold"><h4>Lịch sử đối chiếu VIP · {availablePeriods.find(item=>item.key===period)?.label} · {vipHistory.length} ngày</h4>{historyBounds && <p className="member-compare-note">{formatDate(historyBounds.from)}–{formatDate(historyBounds.to)} · Chỉ đối chiếu ngày đã đủ kết quả; không chấm ngày chưa quay.</p>}{vipActive && <form className="member-vip-history-filter" onSubmit={event => { event.preventDefault(); setHistoryReload(value => value + 1); }}><label>Từ ngày<DateInput min={historyBounds?.min} max={historyFilter.to || historyBounds?.max} value={historyFilter.from || historyBounds?.from || ''} onChange={from => setHistoryFilter(value => ({ ...value, from }))} /></label><label>Đến ngày<DateInput min={historyFilter.from || historyBounds?.min} max={historyBounds?.max} value={historyFilter.to || historyBounds?.to || ''} onChange={to => setHistoryFilter(value => ({ ...value, to }))} /></label><label>Khung đối chiếu<select value={historyWindow} onChange={event => setHistoryFilter(value => ({ ...value, window: event.target.value }))}><option value="1">1 ngày</option><option value="2">2 ngày</option><option value="3">3 ngày</option></select></label><label>Kiểu số<select value={historyNumberSize} onChange={event => setHistoryFilter(value => ({ ...value, numberSize: event.target.value }))}><option value="2">Lô 2 số</option><option value="3">Lô 3 số</option></select></label><button disabled={vipLoading}>{vipLoading ? 'Đang tải…' : 'Tải kết quả VIP'}</button></form>}<MemoVipHistorySummary days={vipActive ? vipHistory : []} loading={vipLoading} numberSize={historyNumberSize} window={historyWindow} /></section></>}{tab === 'plans' && <><PlanCards plans={plans} member={{...member, membership_active: paidActive, trial_active: trialActive}} onChoose={choosePlan} onTrial={activateTrial} busy={trialBusy} />{selectedPlan && <PaymentChooser key={selectedPlan.id} plan={selectedPlan} methods={paymentMethods} username={member.username} onClose={() => setSelectedPlan(null)} onSubmit={submitPayment} />}</>}{tab === 'account' && <div className="member-account-grid"><article className="panel"><h3>Liên kết Google</h3><p>Dùng Google có cùng email tài khoản để đăng nhập, giữ nguyên gói và lịch sử.</p><GoogleConnect token={token} onError={setNotice} /></article><article><p className="eyebrow">THÔNG TIN TÀI KHOẢN</p><h3>{member.username}</h3><p>Gói đang dùng: <b>{paidActive ? member.plan_name : trialActive ? 'Thử nghiệm' : 'Miễn phí — VIP đang khóa'}</b></p>{member.membership_expires_at && <p>Hạn gói: <b>{formatDateTime(member.membership_expires_at)}</b>{!paidActive && <span> · Đã hết hạn hoặc ngừng hoạt động</span>}</p>}{!paidActive && member.trial_ends_at && <p>Hạn thử nghiệm: <b>{formatDateTime(member.trial_ends_at)}</b>{trialExpired && <span> · Đã hết hạn</span>}</p>}{member.pending_plan_name && <p>Đang chờ nạp: <b>{member.pending_plan_name}</b></p>}<form onSubmit={updateEmail}><label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label><button>Lưu email</button></form></article><article><p className="eyebrow">BẢO MẬT</p><h3>Đổi mật khẩu</h3><form onSubmit={updatePassword}><label>Mật khẩu hiện tại<input type="password" value={passwords.currentPassword} onChange={(event) => setPasswords({ ...passwords, currentPassword: event.target.value })} required /></label><label>Mật khẩu mới<input type="password" minLength="10" title="Ít nhất 10 ký tự gồm chữ hoa, chữ thường, số và ký tự đặc biệt" value={passwords.newPassword} onChange={(event) => setPasswords({ ...passwords, newPassword: event.target.value })} required /></label><small>Mật khẩu mới cần ít nhất 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.</small><button>Đổi mật khẩu</button></form></article></div>}</section></MemberContext.Provider>;
}

function PaymentChooser({ plan, methods, onClose, onSubmit }) {
  const [method, setMethod] = useState(() => methods.find(item => item.key === 'apipay')?.key || methods.find(item => item.key === 'vietqr')?.key || methods[0]?.key || '');
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const initialRequest = useRef(null);
  useEffect(() => {
    let cancelled = false;
    if (!initialRequest.current) initialRequest.current = onSubmit(method);
    Promise.resolve(initialRequest.current).then(created => {
      if (!cancelled) { setReceipt(created); if (!created) setError('Chưa tạo được mã thanh toán. Vui lòng thử lại.'); }
    }).catch(() => { if (!cancelled) setError('Chưa tạo được mã thanh toán. Vui lòng thử lại.'); }).finally(() => { if (!cancelled) setBusy(false); });
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const escape = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', escape);
    return () => { cancelled = true; document.body.style.overflow = previous; window.removeEventListener('keydown', escape); };
  }, []);
  async function createReceipt(nextMethod = method) {
    if (busy) return;
    setMethod(nextMethod); setBusy(true); setReceipt(null); setError('');
    try { const created = await onSubmit(nextMethod); setReceipt(created); if (!created) setError('Chưa tạo được mã thanh toán. Vui lòng thử lại.'); }
    catch (_) { setError('Chưa tạo được mã thanh toán. Vui lòng thử lại.'); }
    finally { setBusy(false); }
  }
  async function confirmPaid() {
    if (busy || !receipt) return;
    setBusy(true);
    try { await onSubmit(method, receipt.id); } finally { setBusy(false); }
  }
  const info = receipt?.instructions;
  const qrUrl = receipt?.method === 'apipay' ? receipt.qrUrl : info?.bankCode && info?.accountNumber ? `https://img.vietqr.io/image/${encodeURIComponent(info.bankCode)}-${encodeURIComponent(info.accountNumber)}-compact2.png?amount=${receipt.amount}&addInfo=${encodeURIComponent(receipt.code)}&accountName=${encodeURIComponent(info.accountName || '')}` : '';
  return <div className="member-payment-modal" role="dialog" aria-modal="true" aria-label="Thanh toán gói thành viên"><section className="member-payment-chooser">
    <header><div><p className="eyebrow">THANH TOÁN GÓI</p><h3>{plan.name} · {money(receipt?.amount ?? plan.price)}</h3></div><button onClick={onClose} autoFocus>Đóng</button></header>
    {methods.length > 1 && <div className="member-payment-methods">{methods.map(item => <button disabled={busy} className={method === item.key ? 'active' : ''} key={item.key} onClick={() => item.key !== method && createReceipt(item.key)}>{item.label}</button>)}</div>}
    {busy && !receipt ? <p role="status">Đang tạo mã QR thanh toán…</p> : error ? <><p role="alert">{error}</p><button className="member-payment-submit" onClick={() => createReceipt()}>Thử tạo lại</button></> : receipt && <>
      <div className="member-payment-code"><span>Mã giao dịch / nội dung chuyển khoản</span><b>{receipt.code}</b></div>
      <div className="member-transfer-details"><div><b>Chuyển đúng số tiền: {money(receipt.amount)}</b>{info && <><span>Ngân hàng: {info.bankCode}</span><span>Số tài khoản: {info.accountNumber}</span><span>Chủ tài khoản: {info.accountName}</span></>}<span>Nội dung: <strong>{receipt.code}</strong></span></div>{qrUrl && <img src={qrUrl} alt="Mã QR thanh toán gói" />}</div>
      {receipt.method === 'apipay' ? <><a href={receipt.payUrl} target="_blank" rel="noopener noreferrer">Mở trang thanh toán APIpay</a><p className="member-payment-note">{receipt.sandbox ? 'Đơn thử nghiệm không cấp VIP thật.' : 'Gói tự kích hoạt sau khi APIpay xác nhận tiền vào tài khoản.'}</p></> : <p className="member-payment-note">Sau khi chuyển khoản, bấm bên dưới để gửi yêu cầu đối soát cho quản trị viên.</p>}
      <button className="member-payment-submit" disabled={busy} onClick={confirmPaid}>{busy ? 'Đang kiểm tra…' : receipt.method === 'apipay' ? 'Kiểm tra thanh toán' : 'Tôi đã thanh toán'}</button>
    </>}
  </section></div>;
}

function VipHistorySummary({ days, loading, numberSize, window }) {
  const label = { vip1: 'VIP 1 · Win Rate', vip2: 'VIP 2 · Tối ưu Mẫu' };
  const totals = (item) => ({
    matched: item.matchedCount ?? item.matched?.length ?? 0,
    predicted: item.totalPredicted ?? item.predicted?.length ?? 0,
  });
  return <section className="member-vip-summary"><div className="member-vip-summary-heading"><div><p className="eyebrow">LỊCH SỬ KẾT QUẢ VIP</p><h3>Đối chiếu khung {window} ngày · VIP {numberSize} số</h3></div></div>{loading ? <p className="member-vip-empty">Đang kiểm tra kết quả thực tế…</p> : days.length ? <div className="member-vip-history">{days.map((day) => { const total = day.items.reduce((sum, item) => sum + totals(item).matched, 0); const predicted = day.items.reduce((sum, item) => sum + totals(item).predicted, 0); return <article className="vip-day-fold" key={day.date}><header><b>Dự báo cho {formatDate(day.date)} · tạo từ kỳ {formatDate(previousDate(day.date))}</b><span>{total}/{predicted || '—'} số đã về</span></header>{day.items.map((item) => { const result = totals(item); return <div key={`${item.vipMode}-${item.numberSize}`}><small>{label[item.vipMode]} · {item.numberSize} số · Khung {window} ngày · toàn bộ tín hiệu đã quét</small><strong>{item.numbers.join(' · ') || 'Chưa có số về'}</strong><b>{result.matched}/{result.predicted || '—'} số đã về</b><section className="vip-history-window">{item.byDay.map((entry) => <span className={entry.hits ? 'hit' : ''} key={entry.day}>Ngày {entry.day} · {formatDate(entry.date)}: <b>{!entry.available ? 'chờ kết quả' : entry.hits ? `${entry.hits} lần` : 'chưa về'}</b>{entry.matched.length ? ` · ${entry.matched.join(' · ')}` : ''}{entry.evidence?.length ? <small className="vip-history-proof"> · {entry.evidence.map((proof) => `${proof.number} ← ${proof.sources.join(', ')}`).join(' | ')}</small> : null}</span>)}</section></div>; })}</article>; })}</div> : <p className="member-vip-empty">Chưa có dữ liệu đối chiếu VIP {numberSize} số trong khoảng ngày đã chọn.</p>}</section>;
}
