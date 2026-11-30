import { useEffect, useState } from 'react';
const API = `${(process.env.REACT_APP_API_URL || '/api').replace(/\/$/, '')}/lottery`;
export default function GoogleConnect({ token, onError }) {
  const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false);
  useEffect(()=>{let cancelled=false;fetch(API+'/member/google/config',{cache:'no-store'}).then(r=>r.json()).then(data=>{if(!cancelled)setEnabled(data.enabled===true);}).catch(()=>{});return()=>{cancelled=true;};},[]);
  async function start(){
    setBusy(true);
    try {
      const response=await fetch(API+'/member/google/'+(token?'link':'start'),{method:'POST',credentials:'include',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:'{}'});
      const data=await response.json();
      if(!response.ok)throw Error(data.error || 'Không thể đăng nhập Google.');
      const url=new URL(data.url);
      if(url.protocol!=='https:' || !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname) || url.pathname!=='/auth/v1/authorize')throw Error('Địa chỉ Google không hợp lệ.');
      window.location.assign(url.toString());
    }catch(error){onError(error.message);setBusy(false);}
  }
  return <button type="button" className="google-connect" disabled={!enabled || busy} onClick={start} style={{marginTop:12,padding:'12px 18px',borderRadius:10,border:'1px solid #64748b',background:'#fff',color:'#172554',fontWeight:700}}><span aria-hidden="true" style={{color:'#4285f4',marginRight:8}}>G</span>{busy?'Đang chuyển đến Google…':enabled?(token?'Liên kết Google':'Tiếp tục với Google'):'Google đang thiết lập'}</button>;
}
