import { useEffect, useMemo, useState } from 'react';
import DateInput from './DateInput';
import { adminApi } from './adminApi';
import './hot14-backtest.css';

const API = adminApi('/research-backtest/hot14');
const formatDate = (value) => value ? value.split('-').reverse().join('/') : '—';
const formatPoints = value => Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 });
const formatRate = (value) => `${Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`;

function Metric({ label, item, total }) {
  return <article className="hot14-metric"><span>{label}</span><strong>{item.wins}/{total}</strong><b>{formatRate(item.rate)}</b><small>Nền {formatRate(item.baseline)} · chênh {item.lift > 0 ? '+' : ''}{formatPoints(item.lift)} điểm %</small><small>{item.excessConfidence ? `CI chênh lệch: ${formatPoints(item.excessConfidence.lower)} đến ${formatPoints(item.excessConfidence.upper)} điểm %` : 'Chưa đủ mẫu để lập khoảng tin cậy'}</small><small>{item.status === 'insufficient' ? 'Chưa đủ 100 kỳ' : item.status === 'candidate' ? 'Ứng viên replay, cần kiểm chứng mới' : 'Chưa vượt nền đủ rõ'}</small></article>;
}

function DayResult({ day, label }) {
  if (!day.available) return <span className="hot14-pending">{label}: chờ kết quả</span>;
  return <span className={day.hit ? 'hot14-hit' : 'hot14-miss'}>{label}: {day.hit ? `về ${day.matched.join(' · ')}` : 'chưa về'}</span>;
}

export default function Hot14Backtest({ token, maxDate }) {
  const latestDate = useMemo(() => maxDate || new Date().toISOString().slice(0, 10), [maxDate]);
  const [from, setFrom] = useState('2024-01-01');
  const [to, setTo] = useState(latestDate);
  const [windowSize, setWindowSize] = useState('1');
  const [page, setPage] = useState(1);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const pageSize = 31;

  useEffect(() => setTo((value) => !value || value > latestDate ? latestDate : value), [latestDate]);

  async function run(event) {
    event.preventDefault();
    if (!from || !to || from > to) return setError('Khoảng ngày không hợp lệ.');
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API}?${new URLSearchParams({ from, to })}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Không thể chạy backtest Tần suất 14 kỳ.');
      setReport(body.report); setPage(1);
    } catch (requestError) { setReport(null); setError(requestError.message); } finally { setLoading(false); }
  }

  const summary = report?.summary;
  const selectedMetric = windowSize === '1' ? summary?.day1 : windowSize === '2' ? summary?.throughDay2 : summary?.throughDay3;
  const filteredRows = report?.rows?.filter((row) => windowSize === '1' ? row.day1.available : windowSize === '2' ? row.day2.available : row.day3.available) || [];
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const visibleRows = filteredRows.slice((page - 1) * pageSize, page * pageSize);

  return <section className="cms-panel hot14-panel">
    <header className="hot14-heading"><div><p className="cms-kicker">ĐỐI CHỨNG · NGHIÊN CỨU</p><h2>Tần suất 14 kỳ · 2 số</h2><p>{report?.meta.description || 'Dự đoán 2 số từ 14 kỳ trước; mỗi kết quả được khóa trước khi đối chiếu ngày 1, ngày 2 và ngày 3.'}</p></div><span>CHỈ BACKTEST</span></header>
    <form className="hot14-controls" onSubmit={run}>
      <label>Từ ngày<DateInput min="2005-01-01" max={to || latestDate} value={from} onChange={setFrom} /></label>
      <label>Đến ngày<DateInput min={from || '2005-01-01'} max={latestDate} value={to} onChange={setTo} /></label>
      <label>Khung xem kết quả<select value={windowSize} onChange={(event) => { setWindowSize(event.target.value); setPage(1); }}><option value="1">Khung 1 ngày</option><option value="2">Khung 2 ngày</option><option value="3">Khung 3 ngày</option></select></label>
      <button disabled={loading}>{loading ? 'Đang mô phỏng…' : 'Chạy Tần suất 14 kỳ'}</button>
    </form>
    {error && <div className="hot14-error" role="alert"><span>⚠ {error}</span><button type="button" onClick={() => setError('')}>Đóng</button></div>}
    {report && <div className="hot14-results">
      <p className="hot14-policy">{report.meta.policy} {report.meta.inference}</p>
      <div className="hot14-metrics"><Metric label="Ngày 1" item={summary.day1} total={summary.evaluated} /><Metric label="Cộng dồn 2 ngày" item={summary.throughDay2} total={summary.throughDay2.total} /><Metric label="Cộng dồn 3 ngày" item={summary.throughDay3} total={summary.throughDay3.total} /></div>
      {report.future && <section className="hot14-future"><div><p className="cms-kicker">DỰ ĐOÁN KỲ KẾ TIẾP · THEO DÕI</p><h3>{formatDate(report.future.date)}</h3><small>Dữ liệu nguồn đến {formatDate(report.future.sourceDate)} · đúng {report.future.history} kỳ trước</small></div><strong>{report.future.targets.join(' · ')}</strong></section>}
      <div className="hot14-filter-summary"><b>Khung {windowSize} ngày</b><span>{selectedMetric?.wins}/{selectedMetric?.total || summary.evaluated} kỳ có ít nhất một số về · {formatRate(selectedMetric?.rate)}</span><span>{filteredRows.length} kỳ đủ dữ liệu</span></div>
      <div className="hot14-table-wrap"><table><thead><tr><th>Ngày dự đoán</th><th>2 số từ lịch sử</th><th>Kết quả trong khung {windowSize} ngày</th></tr></thead><tbody>{visibleRows.map((row) => { const days = windowSize === '1' ? [row.day1] : windowSize === '2' ? [row.day1, row.day2] : [row.day1, row.day2, row.day3]; return <tr key={row.date}><td><b>{formatDate(row.date)}</b><small>Dựa trên 14 kỳ trước</small></td><td><strong className="hot14-targets">{row.targets.join(' · ')}</strong></td><td>{days.map((day, index) => <DayResult key={day.date} day={day} label={`Ngày ${index + 1} · ${formatDate(day.date)}`} />)}</td></tr>; })}</tbody></table></div>
      <div className="hot14-pagination"><button type="button" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>← Trang trước</button><span>Trang {page}/{totalPages}</span><button type="button" disabled={page === totalPages} onClick={() => setPage((value) => value + 1)}>Trang sau →</button></div>
    </div>}
  </section>;
}
