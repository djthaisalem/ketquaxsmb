import DateInput from './DateInput';
import MemberGuide from './MemberGuide';
import MemberTour from './MemberTour';
import MembershipBenefits, { PlanCards } from './MembershipBenefits';
import { createContext, memo, useContext, useEffect, useState } from 'react';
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

export default function StrategyAccess({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(STORAGE_KEY) || '');
  const [member, setMember] = useState(null);
  const [mode, setMode] = useState(() => new URLSearchParams(window.location.search).get('auth') === 'register' ? 'register' : 'login');
  const [form, setForm] = useState({ username: '', password: '' });
  const [message, setMessage] = useState('');
  const [tourOpen,setTourOpen]=useState(false);

  useEffect(() => {
    if (!token) return;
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

  async function submit(event) {
    event.preventDefault(); setMessage('');
    try {
      const payload = mode === 'login' ? { username: form.username, password: form.password } : { identity: form.username, password: form.password };
      const result = await api(`/member/${mode}`, '', { method: 'POST', body: JSON.stringify(payload) });
      setTourOpen(true);
      localStorage.setItem(STORAGE_KEY, result.token); setToken(result.token); setMember(result.member);
    } catch (error) { setMessage(error.message); }
  }

  if (!member) return <><NoticePopup message={message} type="error" onClose={() => setMessage('')} /><section className="strategy-access panel"><p className="eyebrow">KHU VỰC THÀNH VIÊN</p><h2>Mở khóa Chiến lược</h2><p>Đăng nhập để xem các công thức, kiểm thử lịch sử và quản lý gói thành viên.</p><div className="access-tabs"><button className={mode === 'login' ? 'active' : ''} onClick={() => { setMode('login'); setMessage(''); }}>Đăng nhập</button><button className={mode === 'register' ? 'active' : ''} onClick={() => { setMode('register'); setMessage(''); }}>Đăng ký</button></div><form onSubmit={submit}><label>Email hoặc SĐT<input autoComplete="username" maxLength="254" value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} required /></label><label>Mật khẩu<input type="password" maxLength="128" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} minLength="10" title="Ít nhất 10 ký tự gồm chữ hoa, chữ thường, số và ký tự đặc biệt" required /></label>{mode === 'register' && <small>Dùng email hoặc SĐT di động Việt Nam làm tên đăng nhập; thông tin trùng không tạo được tài khoản mới. Chỉ admin và tài khoản test dùng username. Mật khẩu: 10–128 ký tự gồm chữ hoa, chữ thường, số và ký tự đặc biệt. Tạo tài khoản chưa kích hoạt VIP; nhấn Dùng thử để bắt đầu 3 ngày, một lần mỗi tài khoản.</small>}<button type="submit">{mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}</button></form></section></>;

  return <MemberDashboard tourOpen={tourOpen} setTourOpen={setTourOpen} member={member} token={token} setMember={setMember} logout={() => { localStorage.removeItem(STORAGE_KEY); setToken(''); setMember(null); }} strategy={children} />;
}

export function MemberStatisticsGate({ children }) {
  const member = useContext(MemberContext);
  return member?.canUseVip ? children : <section className="membership-benefits compact"><h3>Thống kê và VIP đang khóa</h3><p>Hết thời gian thử nghiệm, hãy đăng ký gói để tiếp tục xem thống kê chi tiết.</p><button onClick={() => member?.openPlans()}>Xem gói thành viên</button></section>;
}

const MemoVipHistorySummary = memo(VipHistorySummary);

function MemberDashboard({ tourOpen, setTourOpen, member, token, setMember, logout, strategy }) {
  const [tab, setTab] = useState('strategy');
  const [plans, setPlans] = useState([]);
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [numberSize, setNumberSize] = useState('2');
  const [vipWindow, setVipWindow] = useState('2');
  const [selectedPeriod,setSelectedPeriod]=useState('');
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

  useEffect(() => { if (tab !== 'plans') return; let cancelled = false; const load = () => Promise.all([api('/membership-plans'), api('/payment-methods')]).then(([{ plans: items }, { methods }]) => { if (!cancelled) { setPlans(items); setPaymentMethods(methods); } }).catch(error => { if (!cancelled) setNotice(error.message); }); load(); const timer = setInterval(load, 60000); return () => { cancelled = true; clearInterval(timer); }; }, [tab]);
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

  return <MemberContext.Provider value={membership}><NoticePopup message={notice} type={/đã |thành công|dùng thử/i.test(notice) ? 'success' : 'info'} onClose={() => setNotice('')} /><section className="member-dashboard"><header className="member-dashboard-head"><div><p className="eyebrow">TÀI KHOẢN THÀNH VIÊN</p><h2>Xin chào, {member.username}</h2>{member.is_test_account && <p>Tài khoản kiểm thử · Tự gia hạn khi hết hạn</p>}<span>{paidActive ? `Gói hiện tại: ${member.plan_name}` : trialActive ? `Dùng thử toàn bộ VIP đến ${formatDateTime(member.trial_ends_at)}` : trialExpired ? `Dùng thử VIP đã kết thúc ${formatDateTime(member.trial_ends_at)}.` : 'Miễn phí — VIP đang khóa. Vào Gói & nạp để kích hoạt thử nghiệm 3 ngày.'}</span></div><button className="member-logout" onClick={logout}>Đăng xuất</button></header><MemberGuide key={member.id} memberId={member.id} /><MemberTour active={tourOpen} onClose={()=>setTourOpen(false)} /><nav className="member-tabs"><button className={tab === 'strategy' ? 'active' : ''} onClick={() => setTab('strategy')}>Chiến lược</button><button className={tab === 'plans' ? 'active' : ''} onClick={() => setTab('plans')}>Gói & nạp</button><button className={tab === 'account' ? 'active' : ''} onClick={() => setTab('account')}>Tài khoản</button></nav>{tab === 'strategy' && <><MemberStatisticsGate>{strategy}</MemberStatisticsGate>{vipActive && <label className="member-stat-period">Khung thống kê <select value={period} onChange={event=>setSelectedPeriod(event.target.value)}>{availablePeriods.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}</select><small>Gói lớn bao gồm các khung của gói nhỏ. Áp dụng cho winrate, tần suất số/giải và lịch sử VIP.</small></label>}<MembershipBenefits onUpgrade={() => setTab('plans')} period={period} token={token} numberSize={numberSize} window={vipWindow} active={vipActive} accessKey={`${member.membership_plan_id}-${member.membership_expires_at}-${member.trial_ends_at}`} /><section className="member-vip-history-fold"><h4>Lịch sử đối chiếu VIP · {availablePeriods.find(item=>item.key===period)?.label} · {vipHistory.length} ngày</h4>{vipActive && <form className="member-vip-history-filter" onSubmit={event => { event.preventDefault(); setHistoryReload(value => value + 1); }}><label>Từ ngày<DateInput min={historyBounds?.min} max={historyFilter.to || historyBounds?.max} value={historyFilter.from || historyBounds?.from || ''} onChange={from => setHistoryFilter(value => ({ ...value, from }))} /></label><label>Đến ngày<DateInput min={historyFilter.from || historyBounds?.min} max={historyBounds?.max} value={historyFilter.to || historyBounds?.to || ''} onChange={to => setHistoryFilter(value => ({ ...value, to }))} /></label><label>Khung đối chiếu<select value={historyWindow} onChange={event => setHistoryFilter(value => ({ ...value, window: event.target.value }))}><option value="1">1 ngày</option><option value="2">2 ngày</option><option value="3">3 ngày</option></select></label><label>Kiểu số<select value={historyNumberSize} onChange={event => setHistoryFilter(value => ({ ...value, numberSize: event.target.value }))}><option value="2">Lô 2 số</option><option value="3">Lô 3 số</option></select></label><button disabled={vipLoading}>{vipLoading ? 'Đang tải…' : 'Tải kết quả VIP'}</button></form>}<MemoVipHistorySummary days={vipActive ? vipHistory : []} loading={vipLoading} numberSize={historyNumberSize} window={historyWindow} /></section></>}{tab === 'plans' && <><PlanCards plans={plans} member={{...member, membership_active: paidActive, trial_active: trialActive}} onChoose={choosePlan} onTrial={activateTrial} busy={trialBusy} />{selectedPlan && <PaymentChooser plan={selectedPlan} methods={paymentMethods} username={member.username} onClose={() => setSelectedPlan(null)} onSubmit={submitPayment} />}</>}{tab === 'account' && <div className="member-account-grid"><article><p className="eyebrow">THÔNG TIN TÀI KHOẢN</p><h3>{member.username}</h3><p>Gói đang dùng: <b>{paidActive ? member.plan_name : trialActive ? 'Thử nghiệm' : 'Miễn phí — VIP đang khóa'}</b></p>{member.membership_expires_at && <p>Hạn gói: <b>{formatDateTime(member.membership_expires_at)}</b>{!paidActive && <span> · Đã hết hạn hoặc ngừng hoạt động</span>}</p>}{member.pending_plan_name && <p>Đang chờ nạp: <b>{member.pending_plan_name}</b></p>}<form onSubmit={updateEmail}><label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label><button>Lưu email</button></form></article><article><p className="eyebrow">BẢO MẬT</p><h3>Đổi mật khẩu</h3><form onSubmit={updatePassword}><label>Mật khẩu hiện tại<input type="password" value={passwords.currentPassword} onChange={(event) => setPasswords({ ...passwords, currentPassword: event.target.value })} required /></label><label>Mật khẩu mới<input type="password" minLength="10" title="Ít nhất 10 ký tự gồm chữ hoa, chữ thường, số và ký tự đặc biệt" value={passwords.newPassword} onChange={(event) => setPasswords({ ...passwords, newPassword: event.target.value })} required /></label><small>Mật khẩu mới cần ít nhất 10 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt.</small><button>Đổi mật khẩu</button></form></article></div>}</section></MemberContext.Provider>;
}

function PaymentChooser({ plan, methods, onClose, onSubmit }) {
  const [method, setMethod] = useState(methods[0]?.key || '');
  const [receipt, setReceipt] = useState(null);
  const [busy, setBusy] = useState(false);
  async function createReceipt() { if (busy) return; setBusy(true); try { const created = await onSubmit(method); if (created) setReceipt(created); } finally { setBusy(false); } }
  async function confirmPaid() { if (busy) return; setBusy(true); try { await onSubmit(method, receipt.id); } finally { setBusy(false); } }
  if (receipt?.method === 'apipay') return <div className="member-payment-modal"><section className="member-payment-chooser"><header><h3>Thanh toán APIpay{receipt.sandbox ? ' · Thử nghiệm' : ''}</h3><button onClick={onClose}>Đóng</button></header><p>{plan.name} · {money(receipt.amount)} · Mã {receipt.code}</p><a className="member-payment-submit" href={receipt.payUrl} target="_blank" rel="noopener noreferrer">Mở trang thanh toán / mã QR</a><p>Quyền VIP được cập nhật sau khi hệ thống xác nhận tiền vào tài khoản. Đơn thử nghiệm không cấp VIP thật.</p><button className="member-payment-submit" disabled={busy} onClick={confirmPaid}>Kiểm tra thanh toán</button></section></div>;
  if (receipt) {
    const info = receipt.instructions;
    const qrUrl = info?.bankCode && info?.accountNumber ? `https://img.vietqr.io/image/${encodeURIComponent(info.bankCode)}-${encodeURIComponent(info.accountNumber)}-compact2.png?amount=${receipt.amount}&addInfo=${encodeURIComponent(receipt.code)}&accountName=${encodeURIComponent(info.accountName || '')}` : '';
    return <div className="member-payment-modal"><section className="member-payment-chooser"><header><div><p className="eyebrow">THÔNG TIN THANH TOÁN</p><h3>{receipt.label}</h3></div><button onClick={onClose}>Đóng</button></header><div className="member-payment-code"><span>Mã giao dịch / nội dung chuyển khoản</span><b>{receipt.code}</b></div>{info && <div className="member-transfer-details"><div><b>Chuyển đúng số tiền: {money(receipt.amount)}</b><span>Ngân hàng: {info.bankCode}</span><span>Số tài khoản: {info.accountNumber}</span><span>Chủ tài khoản: {info.accountName}</span><span>Nội dung: <strong>{receipt.code}</strong></span></div>{qrUrl && <img src={qrUrl} alt="Mã thanh toán VietQR" />}</div>}<p className="member-payment-note">Sau khi hoàn tất thanh toán, bấm nút bên dưới để gửi yêu cầu đối soát cho quản trị viên.</p><button className="member-payment-submit" disabled={busy} onClick={confirmPaid}>Tôi đã thanh toán</button></section></div>;
  }
  return <section className="member-payment-chooser"><header><div><p className="eyebrow">THANH TOÁN GÓI</p><h3>{plan.name} · {money(plan.price)}</h3></div><button onClick={onClose}>Đóng</button></header><p>Chọn phương thức để tạo mã giao dịch riêng và hiển thị thông tin thanh toán.</p><div className="member-payment-methods">{methods.map((item) => <button className={method === item.key ? 'active' : ''} key={item.key} onClick={() => setMethod(item.key)}>{item.label}</button>)}</div><button className="member-payment-submit" disabled={!method || busy} onClick={createReceipt}>Tạo mã thanh toán</button></section>;
}

function VipHistorySummary({ days, loading, numberSize, window }) {
  const label = { vip1: 'VIP 1 · Win Rate', vip2: 'VIP 2 · Tối ưu Mẫu' };
  const totals = (item) => ({
    matched: item.matchedCount ?? item.matched?.length ?? 0,
    predicted: item.totalPredicted ?? item.predicted?.length ?? 0,
  });
  return <section className="member-vip-summary"><div className="member-vip-summary-heading"><div><p className="eyebrow">LỊCH SỬ KẾT QUẢ VIP</p><h3>Đối chiếu khung {window} ngày · VIP {numberSize} số</h3></div></div>{loading ? <p className="member-vip-empty">Đang kiểm tra kết quả thực tế…</p> : days.length ? <div className="member-vip-history">{days.map((day) => { const total = day.items.reduce((sum, item) => sum + totals(item).matched, 0); const predicted = day.items.reduce((sum, item) => sum + totals(item).predicted, 0); return <article className="vip-day-fold" key={day.date}><header><b>Dự báo cho {formatDate(day.date)} · tạo từ kỳ {formatDate(previousDate(day.date))}</b><span>{total}/{predicted || '—'} số đã về</span></header>{day.items.map((item) => { const result = totals(item); return <div key={`${item.vipMode}-${item.numberSize}`}><small>{label[item.vipMode]} · {item.numberSize} số · Khung {window} ngày · toàn bộ tín hiệu đã quét</small><strong>{item.numbers.join(' · ') || 'Chưa có số về'}</strong><b>{result.matched}/{result.predicted || '—'} số đã về</b><section className="vip-history-window">{item.byDay.map((entry) => <span className={entry.hits ? 'hit' : ''} key={entry.day}>Ngày {entry.day} · {formatDate(entry.date)}: <b>{!entry.available ? 'chờ kết quả' : entry.hits ? `${entry.hits} lần` : 'chưa về'}</b>{entry.matched.length ? ` · ${entry.matched.join(' · ')}` : ''}{entry.evidence?.length ? <small className="vip-history-proof"> · {entry.evidence.map((proof) => `${proof.number} ← ${proof.sources.join(', ')}`).join(' | ')}</small> : null}</span>)}</section></div>; })}</article>; })}</div> : <p className="member-vip-empty">Trong các khung {window} ngày đã hoàn tất chưa có lựa chọn VIP {numberSize} số nào về.</p>}</section>;
}
