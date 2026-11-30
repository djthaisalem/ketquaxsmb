(() => {
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date=value=>value?value.split('-').reverse().join('/'):'—';
  const rate=value=>Number(value).toLocaleString('vi-VN',{maximumFractionDigits:2})+'%';
  const prize=code=>({db:'ĐB',g1:'G1',g2:'G2',g3:'G3',g4:'G4',g5:'G5',g6:'G6',g7:'G7'}[code]||code);
  class VipShowcase extends HTMLElement {
    connectedCallback(){if(this.started)return;this.started=true;this.refresh();this.timer=setInterval(()=>{if(!document.hidden)this.refresh();},30000);this.focus=()=>this.refresh();window.addEventListener('focus',this.focus);}
    disconnectedCallback(){clearInterval(this.timer);window.removeEventListener('focus',this.focus);this.started=false;}
    async refresh(){if(this.loading)return;this.loading=true;try{const r=await fetch('/api/lottery/homepage-vip-showcase',{cache:'no-store'});if(!r.ok)throw Error();const data=await r.json();if(this.isConnected)this.render(data);}catch{if(!this.rendered)this.innerHTML='<p class="vs-note">Chưa tải được dữ liệu đối chiếu VIP.</p>';}finally{this.loading=false;}}
    render(data){
      const rows=data.previous||[],next=data.upcoming||{};
      const counter=document.getElementById('vipShowcaseCount');if(counter)counter.textContent=rows.length;
      this.innerHTML=`<p class="vs-note">Đối chiếu ${date(data.date)} · ${rows.length}/5 cặp đủ điều kiện · WR D1 là tỷ lệ lịch sử trước kỳ được dự báo</p><div class="vs-grid">${rows.map(row=>`<article class="vs-card"><header><b>${row.numbers.map(escape).join(' · ')}</b><span class="vs-rate">${rate(row.winrate)}</span></header><p class="vs-hit">Đã về · ${row.hits} nháy · ${date(row.date)}</p><p>${escape(row.evidence.map(e=>`${e.number}: ${e.hits} nháy (${e.prizes.map(prize).join(', ')})`).join(' · '))}</p><p>${escape(row.planName)} · ${escape(row.vipMode.toUpperCase())} · Nuôi ${row.window} ngày</p><p>${escape(row.source)} · WR D1 ${row.wins}/${row.samples} kỳ / ${escape(row.period)}</p></article>`).join('')}<article class="vs-card vs-locked"><header><b>•• · ••</b><span class="vs-rate">${next.pending?'Đang cập nhật':rate(next.winrate)}</span></header><p class="vs-hit">Khóa VIP · Kỳ ${date(next.date)}</p><p>${next.pending?'Chưa có snapshot đúng kỳ để xếp hạng.':`${escape(next.planName)} · ${escape(next.vipMode.toUpperCase())} · Nuôi ${next.window} ngày`}</p>${next.pending?'':`<p>Lô 2 số · tất cả giải · WR D1 ${next.wins}/${next.samples} kỳ / ${escape(next.period)}</p>`}<a href="/app?tab=strategy">Mở lựa chọn VIP →</a></article></div><p class="vs-note">${escape(data.note)}</p>`;
      this.rendered=true;
    }
  }
  if(!customElements.get('vip-prediction-showcase'))customElements.define('vip-prediction-showcase',VipShowcase);
})();
