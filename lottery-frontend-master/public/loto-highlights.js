(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const percent = value => Number(value).toLocaleString('vi-VN');
  const date = value => value ? value.split('-').reverse().join('/') : '—';
  class LotoHighlights extends HTMLElement {
    connectedCallback() {
      if (this.started) return;
      this.started = true; this.period = 7;
      this.onClick = event => {
        const button = event.target.closest('button');
        if (!button || !this.contains(button)) return;
        if (button.dataset.range) { this.period = Number(button.dataset.range); this.render(); }
        if (button.dataset.retry) this.refresh();
      };
      this.onFocus = () => this.refresh();
      this.addEventListener('click', this.onClick);
      window.addEventListener('focus', this.onFocus);
      this.timer = setInterval(() => { if (document.visibilityState !== 'hidden') this.refresh(); }, 30000);
      this.innerHTML = '<section class="lh-shell"><p class="lh-muted" role="status">Đang tải thống kê lô từ kết quả đã lưu…</p></section>';
      this.refresh();
    }
    disconnectedCallback() {
      clearInterval(this.timer); this.started = false;
      this.removeEventListener('click',this.onClick); window.removeEventListener('focus',this.onFocus);
    }
    async refresh() {
      if (this.loading) return;
      this.loading = true;
      try {
        const response = await fetch('/api/lottery/homepage-highlights',{cache:'no-store'});
        if (!response.ok) throw new Error('Không tải được thống kê.');
        this.data = await response.json();
        const first=this.data.history?.first_date,last=this.data.history?.last_date;
        if (/^\d{4}-\d{2}-\d{2}$/.test(first || '') && /^\d{4}-\d{2}-\d{2}$/.test(last || '')) {
          const years=Number(last.slice(0,4))-Number(first.slice(0,4))-(last.slice(5)<first.slice(5)?1:0);
          document.querySelectorAll('[data-history-years]').forEach(element=>{
            element.textContent=years>0 ? `${years}+` : '<1';
            element.title=`Dữ liệu đã lưu: ${date(first)}–${date(last)}`;
          });
        }
        if (!this.hasInitialRange && this.data.bestPerformance) { this.period=this.data.bestPerformance.days; this.hasInitialRange=true; }
        if (this.isConnected) this.render();
      } catch {
        if (!this.data && this.isConnected) this.innerHTML='<section class="lh-shell"><p class="lh-muted">Chưa tải được thống kê thực tế.</p><button class="lh-tab" data-retry="1">Tải lại</button></section>';
      } finally { this.loading=false; }
    }
    render() {
      const data=this.data;
      if (!data?.latestDate) { this.innerHTML='<section class="lh-shell"><p class="lh-muted">Chưa có kỳ quay đủ kết quả để thống kê.</p></section>'; return; }
      const period=data.periods.find(row=>row.days===this.period) || data.periods[0];
      const month=data.periods.find(row=>row.days===30);
      const top=data.bestPerformance;
      const peak=document.getElementById('lotoPeakRate'); if(peak)peak.textContent=top ? `${percent(top.rate)}%` : '—';
      const caption=document.getElementById('lotoPeakCaption'); if(caption)caption.textContent=top ? `${top.numbers.length===2 ? 'Cặp' : 'Lô'} ${top.numbers.join(' · ')} · ${top.prizeLabel} · ${top.hitDays}/${top.drawDays} kỳ · Khung ${top.days} ngày · Đến ${date(top.to)} · ${top.rule}` : 'Chưa đủ 5 kỳ để chọn mục cao nhất';
      const repeated=document.getElementById('lotoRepeatedCount'); if(repeated)repeated.textContent=data.repeated.length;
      this.innerHTML=`<section class="lh-shell" aria-label="Thống kê lô từ dữ liệu thực tế">
        <header class="lh-heading"><div><span class="lh-kicker">DỮ LIỆU THỰC TẾ</span><h2>Nhịp lô vừa về</h2><p>Chốt kỳ ${date(data.latestDate)} · 2 số cuối của tất cả các giải</p></div><span class="lh-date">${date(data.latestDate)}</span></header>
        ${top ? `<p class="lh-muted"><b>Cao nhất khung 7/30 ngày: ${percent(top.rate)}%</b> · ${top.numbers.length===2?'Cặp':'Lô'} ${escape(top.numbers.join(' · '))} · ${escape(top.prizeLabel)} · ${top.hitDays}/${top.drawDays} kỳ · Khung ${top.days} ngày · Đến ${date(top.to)}. ${escape(top.rule)}. Chọn từ số/cặp đã xuất hiện ở kỳ mới nhất; đây là thống kê quá khứ.</p>` : ''}
        <div class="lh-grid">
          <article class="lh-card lh-repeat"><span class="lh-kicker">KỲ MỚI NHẤT</span><h3>Lô nhiều nháy</h3><div class="lh-repeat-list">${data.repeated.length?data.repeated.map(row=>`<div class="lh-big-number"><b>${escape(row.number)}</b><span>${row.hits} nháy</span></div>`).join(''):'<p class="lh-muted">Kỳ này không có số xuất hiện từ 2 lần.</p>'}</div><p class="lh-muted">${data.uniqueNumbers} số khác nhau trong 27 kết quả.</p><a class="lh-link" href="/app?tab=result">Xem đủ bảng giải →</a></article>
          <article class="lh-card"><div class="lh-card-heading"><h3>Lô về nhiều</h3><div class="lh-tabs" aria-label="Khoảng thống kê">${[7,30].map(days=>`<button class="lh-tab ${this.period===days?'active':''}" data-range="${days}" aria-pressed="${this.period===days}">${days} ngày</button>`).join('')}</div></div><p class="lh-muted">${date(period.from)}–${date(period.to)} · ${period.drawDays}/${period.days} kỳ có dữ liệu</p><div class="lh-ranking">${period.top.map((row,index)=>`<div class="lh-rank-row"><span class="lh-rank">${index+1}</span><b class="lh-ball">${escape(row.number)}</b><div class="lh-track"><span style="width:${row.rate}%"></span></div><div class="lh-rank-count"><b>${row.occurrences} nháy</b><small>${row.hitDays}/${period.drawDays} kỳ · ${percent(row.rate)}%</small></div></div>`).join('')}</div>${period.missingDays?`<small class="lh-muted">${period.missingDays} ngày thiếu kết quả không tính là trượt.</small>`:''}</article>
          <article class="lh-card"><span class="lh-kicker">CÙNG XUẤT HIỆN</span><h3>Cặp nổi bật trong 30 ngày</h3><p class="lh-muted">${month.drawDays} kỳ đủ kết quả · không phải dự báo xiên</p><div class="lh-pairs">${data.pairs.map(row=>`<div class="lh-pair"><div><b>${escape(row.numbers[0])}</b><span>+</span><b>${escape(row.numbers[1])}</b></div><p><strong>${row.hitDays}/${row.samples} kỳ</strong><span>${percent(row.rate)}% cùng về</span></p></div>`).join('')}</div><a class="lh-link" href="/app?tab=strategy">Khám phá thống kê VIP →</a></article>
        </div><footer class="lh-note">${escape(data.note)}</footer>
      </section>`;
    }
  }
  if(!customElements.get('loto-highlights'))customElements.define('loto-highlights',LotoHighlights);
})();
