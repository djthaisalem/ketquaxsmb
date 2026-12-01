(() => {
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const date=value=>value?value.split('-').reverse().join('/'):'—';
  const rate=value=>Number(value).toLocaleString('vi-VN',{maximumFractionDigits:1})+'%';
  const prize=code=>({db:'ĐB',g1:'G1',g2:'G2',g3:'G3',g4:'G4',g5:'G5',g6:'G6',g7:'G7'}[code]||code);
  class VipShowcase extends HTMLElement {
    connectedCallback(){if(this.started)return;this.started=true;this.refresh();this.timer=setInterval(()=>{if(!document.hidden)this.refresh();},30000);this.focus=()=>this.refresh();this.session=()=>{if(this.publicData)this.render(this.publicData);this.refresh();};window.addEventListener('focus',this.focus);window.addEventListener('storage',this.session);window.addEventListener('member-session-ended',this.session);}
    disconnectedCallback(){clearInterval(this.timer);clearTimeout(this.expiryTimer);window.removeEventListener('focus',this.focus);window.removeEventListener('storage',this.session);window.removeEventListener('member-session-ended',this.session);this.started=false;}
    async refresh(){
      if(this.loading)return;this.loading=true;
      const token=localStorage.getItem('kequaxsmb-member-token');
      if(this.memberToken!==token && this.publicData)this.render(this.publicData);
      this.memberToken=token;
      try{
        const r=await fetch('/api/lottery/homepage-vip-showcase',{cache:'no-store',credentials:'include'});
        if(!r.ok)throw Error();
        const publicData=await r.json();this.publicData=publicData;
        let data=publicData;
        if(token){
          const response=await fetch('/api/lottery/member/homepage-vip-showcase',{cache:'no-store',credentials:'include',headers:{Authorization:'Bearer '+token}});
          if(response.ok)data=await response.json();
        }
        if(!this.isConnected)return;
        clearTimeout(this.expiryTimer);
        if(localStorage.getItem('kequaxsmb-member-token')!==token)data=publicData;
        const remaining=new Date(data.accessExpiresAt).getTime()-Date.now();
        if(data.upcoming?.locked===false){
          if(!(remaining>0))data=publicData;
          else this.expiryTimer=setTimeout(()=>{if(this.isConnected)this.render(this.publicData);},Math.min(remaining,2147483647));
        }
        this.render(data);
      }catch{
        if(this.isConnected){if(this.publicData)this.render(this.publicData);else if(!this.rendered)this.innerHTML='<p class="vs-note">Chưa tải được dữ liệu đối chiếu VIP.</p>';}
      }finally{this.loading=false;}
    }
    render(data){
      const rows=data.previous||[],next=data.upcoming||{};
      const top=data.highlight;
      const peak=document.getElementById('lotoPeakRate');if(peak)peak.textContent=top?rate(top.winrate):'—';
      const caption=document.getElementById('lotoPeakCaption');if(caption)caption.textContent=top?`${top.kind==='upcoming'?'Dự đoán kỳ mới':'Cặp đã về'} ${date(top.date)} · ${top.numbers?top.numbers.join(' · '):'Lựa chọn VIP'} · ${top.planName} · ${top.vipMode.toUpperCase()} · Nuôi ${top.window} ngày · WR D1 ${top.wins}/${top.samples} kỳ · Khung ${top.period} · Đối chiếu đến ${date(top.dataThrough)}`:'Chưa đủ dữ liệu đối chiếu VIP';

      const counter=document.getElementById('vipShowcaseCount');if(counter)counter.textContent=rows.length;
      this.innerHTML=`<p class="vs-note">Đối chiếu ${date(data.date)} · ${rows.length}/5 cặp đủ điều kiện · WR D1 là tỷ lệ lịch sử trước kỳ được dự báo</p><div class="vs-grid">${rows.map(row=>`<article class="vs-card"><header><b>${row.numbers.map(escape).join(' · ')}</b><span class="vs-rate">${rate(row.winrate)}</span></header><p class="vs-hit">Đã về · ${row.hits} nháy · ${date(row.date)}</p><p>${escape(row.evidence.map(e=>`${e.number}: ${e.hits} nháy (${e.prizes.map(prize).join(', ')})`).join(' · '))}</p><p>${escape(row.planName)} · ${escape(row.vipMode.toUpperCase())} · Nuôi ${row.window} ngày</p><p>${escape(row.source)} · WR D1 ${row.wins}/${row.samples} kỳ / ${escape(row.period)}</p></article>`).join('')}<article class="vs-card ${next.locked===false?'vs-member':'vs-locked'}"><header><b>${next.locked===false && next.numbers?next.numbers.map(escape).join(' · '):'•• · ••'}</b><span class="vs-rate">${next.pending?'Đang cập nhật':rate(next.winrate)}</span></header><p class="vs-hit">${next.locked===false?'Đề xuất VIP':'Khóa VIP'} · Kỳ ${date(next.date)}</p><p>${next.pending?'Chưa có snapshot đúng kỳ để xếp hạng.':`${escape(next.planName)} · ${escape(next.vipMode.toUpperCase())} · Nuôi ${next.window} ngày`}</p>${next.pending?'':`<p>Lô 2 số · tất cả giải · WR D1 ${next.wins}/${next.samples} kỳ / ${escape(next.period)}</p>`}${next.locked===false?`<p>${escape(next.source)}</p>`:''}<a href="/app/vip">${next.locked===false?'Xem chiến lược VIP':'Mở lựa chọn VIP'} →</a></article></div><p class="vs-note">${escape(data.note)}</p>`;
      this.rendered=true;
    }
  }
  if(!customElements.get('vip-prediction-showcase'))customElements.define('vip-prediction-showcase',VipShowcase);
})();
