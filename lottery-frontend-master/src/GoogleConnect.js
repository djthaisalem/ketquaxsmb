import './google-connect.css';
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
  return <div className="google-connect-wrap">
    {!token && <div className="google-connect-divider"><span>hoặc</span></div>}
    <button type="button" className="google-connect" disabled={!enabled || busy} aria-busy={busy} onClick={start}>
      <span className="google-connect-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.36Z"/><path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.04.97-3.38.97-2.6 0-4.8-1.76-5.59-4.13H3.07v2.59A10 10 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.41 13.92a6 6 0 0 1 0-3.84V7.49H3.07a10 10 0 0 0 0 9.02l3.34-2.59Z"/><path fill="#EA4335" d="M12 5.95c1.47 0 2.78.51 3.82 1.5l2.86-2.86A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.93 5.49l3.34 2.59C7.2 7.71 9.4 5.95 12 5.95Z"/></svg></span>
      <span className="google-connect-label">{busy?'Đang chuyển đến Google…':enabled?(token?'Liên kết Google':'Tiếp tục với Google'):'Google đang thiết lập'}</span>
      <span className={busy?'google-connect-spinner':'google-connect-arrow'} aria-hidden="true">{!busy && '→'}</span>
    </button>
  </div>;
}
