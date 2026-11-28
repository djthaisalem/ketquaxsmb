import { useEffect, useMemo, useState } from 'react';
import DateInput from './DateInput';
import { adminApi } from './adminApi';
import './ensemble-backtest.css';

const API = adminApi('/research-backtest/ensemble');
const formatDate = (value) => value ? value.split('-').reverse().join('/') : '—';

export default function EnsembleBacktest({ token, maxDate }) {
  const latest = useMemo(() => maxDate || new Date().toISOString().slice(0, 10), [maxDate]);
  const [from, setFrom] = useState('2026-01-01');
  const [to, setTo] = useState('2026-08-19');
  const [report, setReport] = useState(null);
  const [sources, setSources] = useState(['vip1', 'vip2', 'salem', 'hot14', 'gan', 'roi3']);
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
      const response = await fetch(`${API}?${new URLSearchParams({ from, to, sources: sources.join(',') })}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Không thể chạy Ensemble thực chiến.');
      setReport(body.report); setPage(1);
    } catch (requestError) { setReport(null); setError(requestError.message); } finally { setLoading(false); }
  }

  const rows = report?.rows || [];
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const visible = rows.slice((page - 1) * pageSize, page * pageSize);
  return <section className="cms-panel ensemble-panel">
    <header><div><p className="cms-kicker">ENSEMBLE — LOCAL ONLY</p><h2>Chọn một cặp số bằng trọng số thực chiến</h2><p>Kết hợp VIP 1/VIP 2 ở cả ba khung. Mỗi nguồn chỉ được tăng hoặc giảm trọng số sau khi kết quả ngày trước đã có.</p></div><span>CHỈ BACKTEST</span></header>
    <form className="ensemble-controls" onSubmit={run}>
      <label>Từ ngày<DateInput min="2026-01-01" max={to || latest} value={from} onChange={setFrom} /></label>
      <label>Đến ngày<DateInput min={from || '2026-01-01'} max={latest} value={to} onChange={setTo} /></label>
      <button disabled={loading}>{loading ? 'Đang mô phỏng…' : 'Chạy Ensemble walk-forward'}</button>
    </form>
    <div className="ensemble-sources">{[['vip1', 'VIP 1'], ['vip2', 'VIP 2'], ['salem', 'Salem'], ['hot14', 'Tần suất 14 kỳ'], ['gan', 'Lô gan'], ['roi3', 'Lô rơi 3 kỳ']].map(([key, label]) => <label key={key}><input type="checkbox" checked={sources.includes(key)} onChange={(event) => setSources((current) => event.target.checked ? [...current, key] : current.filter((item) => item !== key))} /> {label}</label>)}</div>
    {error && <div className="ensemble-error"><span>⚠ {error}</span><button type="button" onClick={() => setError('')}>Đóng</button></div>}
    {report && <div className="ensemble-results">
      <p className="ensemble-policy">{report.meta.policy}</p>
      <section className="ensemble-summary">
        <article><span>Kỳ đã chấm</span><b>{report.summary.signals}</b><small>{formatDate(from)} — {formatDate(to)}</small></article>
        <article><span>Cặp có ít nhất 1 số về D+1</span><b>{report.summary.wins}/{report.summary.signals} · {report.summary.hitRate}%</b><small>Baseline ngẫu nhiên: {report.summary.baseline}%</small></article>
        <article><span>Lift D+1</span><b className={report.summary.lift > 100 ? 'ensemble-positive' : 'ensemble-neutral'}>{report.summary.lift}%</b><small>Chỉ đáng tin khi vượt 100% ở nhiều giai đoạn.</small></article>
        <article><span>Số về trung bình / cặp</span><b>{report.summary.averageMatched}</b><small>Tối đa 2 số; không dùng để phát hành VIP.</small></article>
      </section>
      {report.future && <section className="ensemble-future"><div><p className="cms-kicker">CẶP KỲ MỚI — THEO DÕI</p><h3>{formatDate(report.future.date)}</h3><small>Chỉ học dữ liệu đến {formatDate(report.future.sourceThrough)}</small></div><strong>{report.future.targets.join(' · ')}</strong><small>Nguồn trọng số cao: {report.future.leaders.map((item) => `${item.key} (${item.weight})`).join(', ')}</small></section>}
      <div className="ensemble-table"><table><thead><tr><th>Ngày dự đoán</th><th>Cặp đã khóa</th><th>Kết quả về</th><th>Nguồn trọng số cao</th><th>Trạng thái</th></tr></thead><tbody>{visible.map((row) => <tr key={row.date}><td>{formatDate(row.date)}</td><td><b>{row.targets.join(' · ')}</b></td><td className={row.hit ? 'ensemble-hit' : ''}>{row.matched.length ? row.matched.join(' · ') : 'Chưa về'}</td><td>{row.leaders.map((item) => `${item.key} (${item.weight})`).join(', ')}</td><td>{row.hit ? 'Có số về' : 'Không về'}</td></tr>)}</tbody></table></div>
      <div className="ensemble-pages"><button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>← Trang trước</button><span>Trang {page}/{pages}</span><button type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Trang sau →</button></div>
    </div>}
  </section>;
}
