import { useState } from 'react';
import DateInput from './DateInput';
import './manual-crawl.css';

const today = () => new Date().toISOString().slice(0, 10);

export default function ManualCrawlPanel({ onRun, running }) {
  const [date, setDate] = useState(today);

  return <section className="cms-panel cms-manual-crawl">
    <div>
      <p className="cms-kicker">VẬN HÀNH THỦ CÔNG</p>
      <h2>Crawl dữ liệu ngay</h2>
      <p className="cms-muted">Dùng khi máy tắt đúng giờ quét hoặc cần nạp lại một kỳ quay. Sau khi crawl thành công, trang chủ được cập nhật ngay; dữ liệu VIP và backtest tiếp tục chạy nền.</p>
    </div>
    <form onSubmit={(event) => { event.preventDefault(); onRun(date); }}>
      <label>Ngày cần crawl
        <DateInput value={date} onChange={setDate} />
      </label>
      <button disabled={running}>{running ? 'Đang crawl…' : 'Crawl và cập nhật'}</button>
    </form>
    <small>Chỉ chạy một ngày mỗi lần để tránh làm treo server. Nếu lỡ nhiều ngày, hãy chạy lần lượt từ ngày cũ đến ngày mới.</small>
  </section>;
}
