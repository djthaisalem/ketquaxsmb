import { planSavings } from './planSavings.mjs';
import { memo, useEffect, useState } from 'react';
import './membership-benefits.css';
const API = `${(process.env.REACT_APP_API_URL || '/api').replace(/\/$/, '')}/lottery`;
const money = price => `${Number(price).toLocaleString('vi-VN')}đ`;
const duration = plan => plan.duration_months === 12 ? '1 năm' : plan.duration_months ? `${plan.duration_months} tháng` : `${plan.duration_days} ngày`;
export function PlanCards({ plans, member, onChoose, onTrial, busy }) {
  return <div className="member-plan-grid">{plans.map(plan => {
    const saving = planSavings(plan, plans);
    const soon = plan.purchase_state === 'coming_soon';
    const trial = plan.purchase_state === 'trial';
    const current = member.membership_active && plan.id === member.membership_plan_id;
    const pending = plan.id === member.pending_membership_plan_id;
    return <article key={plan.id} className={plan.plan_key === 'quarter' ? 'plan-value' : ''}><span>{soon ? 'SẮP RA MẮT' : duration(plan)}</span><h3>{plan.name}</h3><b>{soon ? 'Coming soon' : trial ? 'Miễn phí' : money(plan.price)}</b>{plan.discount_active && <del className="plan-original-price">{money(plan.original_price)}</del>}{plan.discount_active ? <span className="plan-promo-badge">−{plan.discount_percent}% <small>· đến {displayDate(plan.discount_ends_on)}</small></span> : saving && <span className="plan-savings">Tiết kiệm ~{saving.percent}%</span>}<ul>{plan.features?.map(feature => <li key={feature}>{feature}</li>)}</ul><button disabled={busy || soon || (trial && !member.trial_available)} onClick={() => trial ? onTrial() : onChoose(plan)}>{soon ? 'Coming soon' : trial ? member.trial_active ? 'Đang dùng thử' : member.trial_available ? 'Dùng thử 3 ngày' : 'Đã sử dụng lượt thử' : current ? 'Gia hạn / Mua thêm' : pending ? 'Mua thêm gói' : 'Đăng ký gói'}</button></article>;
  })}</div>;
}
function StatFold({ title, children }) {
  return <section className="member-stat-visible"><h4>{title}</h4>{children()}</section>;
}
const displayDate = value => value ? value.slice(0,10).split('-').reverse().join('/') : '—';
const rate = value => value == null ? '—' : `${Number(value).toLocaleString('vi-VN',{maximumFractionDigits:1})}%`;
function MembershipBenefits({ period, token, numberSize, window: vipWindow = '1', active, accessKey, onUpgrade }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState('vip1');
  const [picks, setPicks] = useState(2);
  useEffect(() => {
    let cancelled = false, loading = false;
    setData(null); setError('');
    if (!active) return;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const [response, highlightResponse] = await Promise.all([
          fetch(`${API}/member/statistics?numberSize=${numberSize}&window=${vipWindow}&period=${period}`, {cache:'no-store',credentials:'include',headers:{Authorization:`Bearer ${token}`}}),
          fetch(`${API}/member/homepage-vip-showcase`, {cache:'no-store',credentials:'include',headers:{Authorization:`Bearer ${token}`}}).catch(() => null),
        ]);
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Không tải được thống kê.');
        const highlights = highlightResponse?.ok ? await highlightResponse.json().catch(() => ({})) : {};
        if (!cancelled) { setData({...body, dailyHighlight: highlights.highlight}); setError(''); }
      } catch(reason) { if (!cancelled) { setData(null); setError(reason.message); } }
      finally { loading = false; }
    };
    load();
    const refresh = () => { if (document.visibilityState !== 'hidden') load(); };
    const timer = setInterval(refresh,30000);
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    return () => {cancelled=true;clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  }, [token,numberSize,vipWindow,active,accessKey,period]);
  if (!active) return <section className="membership-benefits compact"><h3>Thống kê theo gói đang khóa</h3><p>Kích hoạt thử nghiệm hoặc mua gói để dùng VIP 1 và VIP 2.</p></section>;
  if (!data) return <section className="membership-benefits compact"><p role="status">{error || 'Đang đối chiếu hiệu suất VIP…'}</p></section>;
  const visibleMethods = data.methods.filter(row => row.winrate != null && Number(row.winrate) >= 30);
  const visibleSummary = (data.vipSummary?.methods || []).filter(row => row.winrate != null && Number(row.winrate) >= 30);
  const visibleNumbers = data.numbers.filter(row => row.winrate != null && Number(row.winrate) >= 30);
  const visiblePrizes = (data.prizes || []).filter(row => row.winrate != null && Number(row.winrate) >= 30);
  const filtered = visibleMethods.filter(row => row.vipMode === mode && row.picks === picks);
  const eligible = filtered.filter(row => row.comparisonEligible);
  const leaders = (eligible.length ? eligible : filtered).slice(0,2);
  const selection = data.selection;
  const ready = selection?.readyModes.includes(mode);
  return <section className="membership-benefits compact">
    {data.dailyHighlight && data.dailyHighlight.winrate >= 30 && <div className="vip-upgrade-ticker" tabIndex="0"><button onClick={onUpgrade}><span>VIP nổi bật: {rate(data.dailyHighlight.winrate)} D1 · {data.dailyHighlight.kind === 'upcoming' ? 'Dự đoán kỳ mới' : 'Cặp đã về'} {displayDate(data.dailyHighlight.date)} · Cặp {data.dailyHighlight.numbers?.join(' · ') || 'VIP'} · {data.dailyHighlight.planName} · {data.dailyHighlight.vipMode.toUpperCase()} · Nuôi {data.dailyHighlight.window} ngày · {data.dailyHighlight.wins}/{data.dailyHighlight.samples} kỳ · Khung thống kê {data.dailyHighlight.period} · Đối chiếu đến {displayDate(data.dailyHighlight.dataThrough)} · Cùng nguồn với các thẻ dự đoán VIP trang chủ · Hiệu suất quá khứ không bảo đảm kỳ tiếp theo.</span></button></div>}
    <header className="member-compare-heading"><div><h3>Hiệu suất lịch sử & tín hiệu kỳ mới</h3><p>{data.periodLabel} · {data.drawDays} kỳ có kết quả · Chấm ngày đầu của khung {vipWindow} ngày</p></div><div className="member-compare-controls"><div aria-label="Chọn VIP">{['vip1','vip2'].map(value => <button key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>VIP {value.slice(-1)}</button>)}</div><div aria-label="Số lượng lựa chọn">{[1,2].map(value => <button key={value} aria-pressed={picks === value} onClick={() => setPicks(value)}>{value} số</button>)}</div></div></header>
    {error && <p role="alert">{error}</p>}
    {!ready && <p className="member-data-notice">VIP {displayDate(selection?.target_date)} chưa có số mới ở khung này. Snapshot gần nhất: {displayDate(selection?.latest_snapshot_date)}. <a href="#vip-strategy-panel">Mở nút VIP ở trên để yêu cầu tính</a>.</p>}
    {ready && <p className="member-compare-note">Snapshot VIP {displayDate(selection.target_date)} đã cập nhật · Chỉ chấm kỳ có kết quả; không phát tín hiệu không tính trượt.</p>}
    <div className="member-method-cards">{leaders.map((row,index) => {
      const current = selection?.candidates.find(item => item.vipMode === mode && item.method === row.method && item.picks === picks);
      return <article key={row.method}><header><span>{row.comparisonEligible ? `SO SÁNH #${index+1}` : 'MẪU CÒN ÍT'}</span><small>Lịch sử đã chấm gần nhất: {displayDate(row.lastDate)}</small></header><h4>{row.method === 'Ưu tiên' ? 'Tổng hợp ưu tiên VIP' : row.method}</h4><div className="member-method-numbers">{ready && current ? current.targets.join(' · ') : ready ? `Không có tín hiệu ${picks} số cho kỳ ${displayDate(selection.target_date)}` : 'Chưa có snapshot đúng kỳ'}</div><small>{ready ? `Dự báo ${displayDate(selection.target_date)} · ${current ? 'Chưa đối chiếu khi chưa có kết quả' : 'Phương pháp này chỉ có kết quả lịch sử; không lấy số kỳ cũ làm dự báo mới'}` : 'Đang chờ snapshot mới'}</small><div className="member-method-metrics"><b>{rate(row.winrate)} <small>D1</small></b><span>{row.wins}/{row.samples} kỳ trúng</span><span>Miss {rate(row.missRate)}</span><span>Chuỗi trượt cuối: {row.missStreak} tín hiệu</span></div></article>;
    })}</div>
    {!leaders.length ? <p className="member-data-notice">Chưa có phương pháp đạt winrate từ 30% trong khung đang chọn.</p> : <p className="member-compare-note">{eligible.length ? 'Xếp hạng hiệu suất lịch sử có xét số mẫu, từ 5 kỳ; không phải danh sách phương pháp đang phát tín hiệu.' : 'Chưa đủ 5 kỳ để xếp ưu tiên; tỷ lệ trên là lịch sử, không có nghĩa kỳ mới có tín hiệu.'} Hiệu suất quá khứ; 2 số tính trúng ít nhất 1 số, không phải xiên.</p>}
    <p className="member-compare-note">Chỉ liệt kê winrate/tỷ lệ xuất hiện từ 30% trở lên; các mục thấp hơn được ẩn. Đây là dữ liệu lịch sử, không phải xác suất trúng kỳ tới.</p>
    <StatFold title={`Phương pháp đạt từ 30% · ${visibleMethods.length} lựa chọn`}>{() => <div className="membership-stat-scroll"><table><thead><tr><th>VIP</th><th>Phương pháp</th><th>Nuôi</th><th>Trúng / Kỳ chấm</th><th>Winrate D1</th><th>Miss</th><th>Chuỗi trượt hiện tại</th></tr></thead><tbody>{visibleMethods.map(row => <tr key={`${row.vipMode}-${row.method}-${row.picks}`}><td>{row.vipMode.toUpperCase()}</td><td>{row.method}</td><td>{row.picks} số</td><td>{row.wins}/{row.samples}</td><td>{rate(row.winrate)}</td><td>{rate(row.missRate)}</td><td>{row.missStreak} tín hiệu</td></tr>)}</tbody></table></div>}</StatFold>
    <StatFold title={`Tổng kết VIP theo gói · ${displayDate(data.vipSummary?.from)}–${displayDate(data.vipSummary?.to)}`}>{() => <div className="membership-stat-scroll"><table><thead><tr><th>VIP</th><th>Đề xuất</th><th>Trúng / Kỳ chấm</th><th>Winrate D1</th><th>Miss</th></tr></thead><tbody>{visibleSummary.map(row => <tr key={`${row.vipMode}-${row.picks}`}><td>{row.vipMode.toUpperCase()}</td><td>{row.picks} số</td><td>{row.wins}/{row.samples}</td><td>{rate(row.winrate)}</td><td>{rate(row.missRate)}</td></tr>)}</tbody></table></div>}</StatFold>
    <StatFold title={`Tần suất số / từng giải · ${displayDate(data.from)}–${displayDate(data.to)}`}>{() => <><p>Tần suất mô tả kết quả đã xảy ra, không dùng để chọn số mới.</p><div className="membership-stat-scroll"><table><thead><tr><th>Số</th><th>Nháy</th><th>Kỳ xuất hiện</th><th>Tỷ lệ xuất hiện</th><th>Miss</th></tr></thead><tbody>{visibleNumbers.map(row => <tr key={row.number}><td>{row.number}</td><td>{row.occurrences}</td><td>{row.wins}/{row.samples}</td><td>{rate(row.winrate)}</td><td>{rate(row.missRate)}</td></tr>)}</tbody></table></div><div className="membership-stat-scroll"><table><thead><tr><th>Giải</th><th>Số</th><th>Nháy</th><th>Kỳ xuất hiện</th><th>Tỷ lệ xuất hiện</th></tr></thead><tbody>{visiblePrizes.map(row => <tr key={`${row.prizeCode}-${row.number}`}><td>{row.prizeCode === 'db' ? 'Đặc biệt' : row.prizeCode.toUpperCase()}</td><td>{row.number}</td><td>{row.occurrences}</td><td>{row.wins}/{row.samples}</td><td>{rate(row.winrate)}</td></tr>)}</tbody></table></div></>}</StatFold>
  </section>;
}
export default memo(MembershipBenefits);
