import { useEffect, useMemo, useState } from 'react';
import DateInput from './DateInput';
import { adminApi } from './adminApi';
import './prequential-vip-backtest.css';

const API = adminApi('/research-backtest/prequential');
const PAGE_SIZE = 31;
const formatDate = (value) => value ? value.split('-').reverse().join('/') : '—';
const formatPercent = (value) => `${Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`;
const expertName = (key) => key.replace('vip1', 'VIP 1').replace('vip2', 'VIP 2').replace('-w', ' · khung ');

function Stat({ label, value, note, tone = '' }) {
  return <article className={`prequential-stat ${tone}`}><span>{label}</span><strong>{value}</strong>{note && <small>{note}</small>}</article>;
}

export default function PrequentialVipBacktest({ token, maxDate }) {
  const latestDate = useMemo(() => maxDate || new Date().toISOString().slice(0, 10), [maxDate]);
  const [from, setFrom] = useState('2026-07-01');
  const [to, setTo] = useState(latestDate);
  const [scope, setScope] = useState('global');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => setTo((current) => !current || current > latestDate ? latestDate : current), [latestDate]);

  async function run(event) {
    event.preventDefault();
    if (!from || !to || from > to) return setError('Khoảng ngày không hợp lệ.');
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ from, to, scope });
      const response = await fetch(`${API}?${params}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Không thể chạy backtest thực chiến.');
      setReport(body.report);
      setPage(1);
    } catch (requestError) {
      setReport(null);
      setError(requestError.message);
    } finally { setLoading(false); }
  }

  const summary = report?.summary;
  const totalPages = Math.max(1, Math.ceil((report?.rows?.length || 0) / PAGE_SIZE));
  const visibleRows = report?.rows?.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) || [];
  const future = report?.nextForecast;

  return <section className="cms-panel prequential-panel">
    <header className="prequential-heading">
      <div>
        <p className="cms-kicker">BACKTEST THỰC CHIẾN · ONLINE LEARNING</p>
        <h2>Dự đoán trước, khóa số, rồi mới học từ kết quả</h2>
        <p>Mỗi ngày được mô phỏng như chưa biết tương lai. Hệ thống chỉ phát hành khi hiệu quả ngày 1 vượt xác suất nền đủ tin cậy; còn lại là số theo dõi, không được xem là khuyến nghị.</p>
      </div>
      <span className="prequential-local-badge">LOCAL · KHÔNG ẢNH HƯỞNG VIP</span>
    </header>

    <form className="prequential-controls" onSubmit={run}>
      <label>Từ ngày<DateInput min="2026-01-01" max={to || latestDate} value={from} onChange={setFrom} /></label>
      <label>Đến ngày<DateInput min={from || '2026-01-01'} max={latestDate} value={to} onChange={setTo} /></label>
      <label>Khung kiểm chứng<select value={scope} onChange={(event) => setScope(event.target.value)}><option value="global">Tất cả khung</option><option value="w1">Chỉ khung 1 ngày</option><option value="w2">Chỉ khung 2 ngày</option><option value="w3">Chỉ khung 3 ngày</option></select></label>
      <button disabled={loading}>{loading ? 'Đang mô phỏng tuần tự…' : 'Chạy backtest thực chiến'}</button>
    </form>

    {error && <div className="prequential-error" role="alert"><span>⚠ {error}</span><button type="button" onClick={() => setError('')}>Đóng</button></div>}

    {report && <div className="prequential-results">
      {future && <section className={`prequential-next-forecast ${future.issued ? 'issued' : 'monitor'}`}>
        <div><p className="cms-kicker">DỰ ĐOÁN KỲ KẾ TIẾP · KHÓA TRƯỚC KẾT QUẢ</p><h3>{formatDate(future.date)}</h3><small>Chỉ dùng dữ liệu đến {formatDate(future.sourceThrough)}</small></div>
        <strong>{future.targets.join(' · ') || 'Chưa đủ tín hiệu'}</strong>
        <div><span>{future.issued ? 'PHÁT HÀNH THEO NGƯỠNG' : 'THEO DÕI, CHƯA ĐẠT NGƯỠNG'}</span><small>{future.leaders.map((leader) => expertName(leader.key)).join(' · ') || 'Chưa có chuyên gia phù hợp'}</small></div>
      </section>}
      <div className={`prequential-verdict ${summary.status}`}><strong>{summary.verdict}</strong><span>{report.meta.warning}</span></div>
      <div className="prequential-stats">
        <Stat label="Kỳ đủ dữ liệu" value={summary.evaluated} note={`${formatDate(report.meta.from)} – ${formatDate(report.meta.to)}`} />
        <Stat label="Được phát hành" value={`${summary.issued}/${summary.evaluated}`} note={`${summary.skipped} kỳ chủ động bỏ qua`} />
        <Stat label="Trúng ngày 1" value={`${summary.issuedWins}/${summary.issued}`} note="Chỉ tính các kỳ đã phát hành" tone={summary.status} />
        <Stat label="Hiệu quả thực tế" value={formatPercent(summary.issuedRate)} note={`Nền thực tế ${formatPercent(summary.issuedBaseline)}`} tone={summary.status} />
        <Stat label="Chênh lệch so với nền" value={formatPercent(summary.issuedExcess)} note="Không dùng winrate trang trí" tone={summary.issuedExcess > 0 ? 'positive' : summary.issuedExcess < 0 ? 'negative' : ''} />
        <Stat label="Số bóng nếu luôn đánh" value={`${summary.shadowWins}/${summary.evaluated}`} note={`${formatPercent(summary.shadowRate)} · nền ${formatPercent(summary.shadowBaseline)}`} />
      </div>
      <div className="prequential-method"><b>Nguyên tắc chống nhìn trước:</b> {report.meta.policy} Ngưỡng tối thiểu {report.meta.minimumHistory} kỳ; tỷ lệ chỉ được duyệt khi cận dưới Wilson 95%, 30 kỳ gần nhất và xu hướng 14 kỳ đều không thua nền.</div>

      <div className="prequential-table-wrap"><table><thead><tr><th>Ngày dự đoán</th><th>2 số khóa trước giờ quay</th><th>Quyết định trước kết quả</th><th>Đối chiếu ngày 1</th><th>Bằng chứng tại thời điểm dự đoán</th><th>Bài học cho ngày sau</th></tr></thead><tbody>
        {visibleRows.map((row) => <tr key={row.date} className={row.issued ? row.hit ? 'issued-hit' : 'issued-miss' : 'skipped'}>
          <td><b>{formatDate(row.date)}</b><small>{row.leaders.map(expertName).join(' · ')}</small></td>
          <td><span className="prequential-numbers">{row.targets.join(' · ')}</span></td>
          <td><span className={`prequential-decision ${row.issued ? 'issued' : 'skipped'}`}>{row.issued ? 'PHÁT HÀNH' : 'KHÔNG PHÁT HÀNH'}</span><small>{row.confidence.reason}</small></td>
          <td>{row.hit ? <b className="prequential-hit">Về: {row.matched.join(', ')}</b> : <b className="prequential-miss">Không về</b>}<small>Nền ngày đó: {formatPercent(row.baseline)}</small></td>
          <td><b>{formatPercent(row.confidence.trailingRate)}</b><small>Cận 95% {formatPercent(row.confidence.wilsonLower)} · nền {formatPercent(row.confidence.baseline)}<br />Lift 30 kỳ {formatPercent(row.confidence.recentLift)} · drift 14 kỳ {formatPercent(row.confidence.drift)}</small></td>
          <td><span className="prequential-lesson">{row.lesson}</span></td>
        </tr>)}
      </tbody></table></div>
      {totalPages > 1 && <div className="prequential-pagination"><button type="button" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>← Trước</button><span>Trang {page}/{totalPages} · {report.rows.length} kỳ</span><button type="button" disabled={page === totalPages} onClick={() => setPage((value) => value + 1)}>Sau →</button></div>}
    </div>}
  </section>;
}
