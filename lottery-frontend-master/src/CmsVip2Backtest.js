import { useEffect, useMemo, useState } from 'react';
import DateInput from './DateInput';
import { StrategyResult } from './StrategyPanel';
import { adminApi } from './adminApi';
import './cms-vip2-backtest.css';

const API = adminApi('/research-backtest/vip2-strategy');
const sampleLabels = {
  1: '01/07/2019',
  2: 'Tự chọn như VIP 2 hiện tại',
  3: '01/01/2025',
};

const formatDate = (value) => value ? value.split('-').reverse().join('/') : '—';

export default function CmsVip2Backtest({ token, maxDate }) {
  const latestDate = useMemo(() => maxDate || new Date().toISOString().slice(0, 10), [maxDate]);
  const [date, setDate] = useState(latestDate);
  const [windowSize, setWindowSize] = useState('1');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setDate((current) => !current || current > latestDate ? latestDate : current);
  }, [latestDate]);

  async function loadVip2() {
    if (!date) return setError('Hãy chọn ngày nguồn cần kiểm tra.');
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ date, window: windowSize });
      const response = await fetch(`${API}?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Không thể tải kết quả VIP 2 nội bộ.');
      setReport(body.report);
    } catch (requestError) {
      setReport(null);
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  return <section className="cms-panel cms-vip2-backtest">
    <div className="cms-vip2-title">
      <div>
        <p className="cms-kicker">BACKTEST VIP 2 · 2 SỐ</p>
        <h2>Tra cứu đề xuất theo mốc mẫu</h2>
        <p>Ngày chọn là kỳ dùng để tạo số; kết quả dự đoán áp dụng từ ngày kế tiếp. Chức năng này chỉ chạy nội bộ và không ghi snapshot VIP.</p>
      </div>
      <span className="cms-vip2-badge">NỘI BỘ</span>
    </div>

    <div className="cms-vip2-controls">
      <label>Ngày nguồn
        <DateInput min="2005-01-01" max={latestDate} value={date} onChange={setDate} />
      </label>
      <label>Khung kiểm tra
        <select value={windowSize} onChange={(event) => { setWindowSize(event.target.value); setReport(null); setError(''); }}>
          <option value="1">Khung 1 ngày</option>
          <option value="2">Khung 2 ngày</option>
          <option value="3">Khung 3 ngày</option>
        </select>
      </label>
      <label>Mốc mẫu đề xuất
        <span className="cms-vip2-sample">{sampleLabels[Number(windowSize)]}</span>
      </label>
      <div className="cms-vip2-action" style={{ display: 'flex', flexDirection: 'column', gap: 8, color: '#94a3b8', fontSize: 12, fontWeight: 800 }}><span>Thao tác</span>
        <button type="button" onClick={loadVip2} disabled={loading}>
          <span className="cms-vip2-icon">2</span>
          <span><b>{loading ? 'Đang lấy kết quả…' : 'VIP 2 · Tối ưu Mẫu'}</b><small>Khung {windowSize} ngày đã chọn</small></span>
        </button>
      </div>
    </div>

    {error && <div className="cms-vip2-error" role="alert"><span>{error}</span><button type="button" onClick={() => setError('')}>Đóng</button></div>}

    {report && <div className="cms-vip2-result">
      <div className="cms-vip2-summary">
        <span>Nguồn: <b>{formatDate(report.sourceDate)}</b></span>
        <span>Dự đoán từ: <b>{formatDate(report.date)}</b></span>
        <span>Mốc thống kê: <b>{formatDate(report.from)}</b></span>
        <span>Khung: <b>{report.window} ngày</b></span>
      </div>
      <p className="cms-vip2-policy">{report.policy}</p>
      <StrategyResult title="CHIẾN LƯỢC 2 SỐ · VIP 2" description="Hiển thị như dashboard user, nhưng chỉ dùng mốc mẫu đang được kiểm chứng nội bộ." report={{ ...report, auto: false }} />
    </div>}
  </section>;
}
