import { researchJob } from './researchJob';
import { useEffect, useMemo, useState } from 'react';
import DateInput from './DateInput';
import { adminApi } from './adminApi';
import './salem-backtest.css';

const API = adminApi('/research-backtest/salem');
const formatDate = (value) => value ? value.split('-').reverse().join('/') : '—';
const formatNumber = (value) => Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 });

export default function SalemBacktest({ token, maxDate }) {
  const latest = useMemo(() => maxDate || new Date().toISOString().slice(0, 10), [maxDate]);
  const [from, setFrom] = useState('2026-01-01');
  const [to, setTo] = useState(latest);
  const [windowDays, setWindowDays] = useState('1');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  useEffect(() => setTo((value) => !value || value > latest ? latest : value), [latest]);

  async function run(event) {
    event.preventDefault();
    if (!from || !to || from > to) return setError('Khoảng ngày không hợp lệ.');
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ from, to, windowDays });
      const body = await researchJob(`${API}?${params}`,token);
      setReport(body.report); setPage(1);
    } catch (requestError) { setReport(null); setError(requestError.message); } finally { setLoading(false); }
  }

  const rows = report?.rows || [];
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const visible = rows.slice((page - 1) * pageSize, page * pageSize);
  const liftLower = report?.holdout?.liftConfidence95?.lower || 0;
  const verdict = liftLower > 100 ? 'Replay có chênh lệch dương — cần forward-test mới' : 'Chưa vượt baseline đủ rõ — chỉ theo dõi nội bộ';

  return <section className="cms-panel salem-panel">
    <header><div><p className="cms-kicker">SALEM — CẤU HÌNH CỐ ĐỊNH</p><h2>Salem · nghiên cứu theo thời gian</h2><p>Salem chỉ giữ 5 số có điểm cao nhất. Mỗi dự đoán replay dùng dữ liệu trước ngày kết quả; có thể đối chiếu theo khung 1, 2 hoặc 3 ngày.</p></div><span>CHỈ BACKTEST</span></header>
    <form onSubmit={run} className="salem-controls">
      <label>Từ ngày<DateInput min="2005-01-01" max={to || latest} value={from} onChange={setFrom} /></label>
      <label>Đến ngày<DateInput min={from || '2005-01-01'} max={latest} value={to} onChange={setTo} /></label>
      <label>Khung đối chiếu<select value={windowDays} onChange={(event) => setWindowDays(event.target.value)}><option value="1">Khung 1 ngày</option><option value="2">Khung 2 ngày</option><option value="3">Khung 3 ngày</option></select></label>
      <button disabled={loading}>{loading ? 'Đang tính nền…' : 'Chạy Salem walk-forward'}</button>
    </form>
    {error && <div className="salem-error"><span>⚠ {error}</span><button type="button" onClick={() => setError('')}>Đóng</button></div>}
    {report && <div className="salem-results">
      <p className="salem-policy">{report.meta.policy}</p>
      <section className="salem-summary">
        <article><span>Cấu hình đã chọn</span><b>{report.selected.name}</b><small>Cố định Bảo thủ, không chọn lại</small></article>
        <article><span>Khung / số chọn</span><b>{report.windowDays} ngày / Top {report.topK}</b><small>So sánh đúng khung đã chọn</small></article>
        <article><span>Đoạn kiểm tra mô tả</span><b>{report.holdout.evaluated} kỳ</b><small>30% cuối đã xem; chưa phải forward-test</small></article>
        <article><span>Hit@{report.topK} trung bình</span><b>{formatNumber(report.holdout.averageHits)}</b><small>Baseline {formatNumber(report.holdout.baseline)} · Lift {formatNumber(report.holdout.lift)}%</small></article>
        <article><span>Lift · CI theo khối</span><b>{report.holdout.liftConfidence95 ? `${formatNumber(report.holdout.liftConfidence95.lower)}–${formatNumber(report.holdout.liftConfidence95.upper)}%` : 'Chưa đủ mẫu'}</b><small>Khối 7 ngày · hiệu chỉnh đồng thời 3 khung</small></article>
        <article><span>Kết luận</span><b className={liftLower > 100 ? 'salem-positive' : 'salem-neutral'}>{verdict}</b><small>Không tự đưa vào VIP</small></article>
      </section>
      <section className="salem-configs">{report.configurations.map((item) => <article key={item.key} className={item.key === report.selected.key ? 'active' : ''}><b>{item.name}</b><span>Hit@{report.topK} {formatNumber(item.summary.averageHits)} / nền {formatNumber(item.summary.baseline)}</span><small>Lift {formatNumber(item.summary.lift)}% · ≥3 số: {formatNumber(item.summary.atLeastThree)}%</small></article>)}</section>
      {report.future && <section className="salem-future"><div><p className="cms-kicker">DỰ ĐOÁN KỲ KẾ TIẾP — THEO DÕI</p><h3>{formatDate(report.future.targetDate)} · Khung {report.future.windowDays} ngày</h3><small>Chỉ dùng số liệu đến {formatDate(report.future.sourceDate)}</small></div><strong>{report.future.targets.map((item) => item.number).join(' · ')}</strong></section>}
      <div className="salem-table-wrap"><table><thead><tr><th>Ngày nguồn</th><th>Khung đối chiếu</th><th>Top {report.topK} từ lịch sử</th><th>Số đã về theo ngày</th></tr></thead><tbody>{visible.map((row) => <tr key={row.targetDate}><td>{formatDate(row.sourceDate)}</td><td>{row.byDay?.map((day, index) => <div key={day.date}>N{index + 1}: <b>{formatDate(day.date)}</b></div>)}</td><td>{row.targets.map((item) => item.number).join(' · ')}</td><td className={row.matched.length ? 'salem-hit' : ''}>{row.byDay?.map((day, index) => <div key={day.date}>N{index + 1}: {day.matched.length ? day.matched.join(' · ') : 'Chưa về'}</div>)}</td></tr>)}</tbody></table></div>
      <div className="salem-pagination"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>← Trang trước</button><span>Trang {page}/{pageCount}</span><button type="button" disabled={page >= pageCount} onClick={() => setPage((value) => value + 1)}>Trang sau →</button></div>
    </div>}
  </section>;
}
