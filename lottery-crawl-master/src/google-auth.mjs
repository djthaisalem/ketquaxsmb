import { registrationMessage } from './telegram-messages.mjs';
import crypto from 'node:crypto';
import { issueMemberSession, tokenHash, deviceHash } from './member-devices.mjs';
import { allowLoginAttempt, recordLoginFailure } from './auth-security.mjs';
const attemptCookie = 'xsmb_google_attempt';
const loginCookie = 'xsmb_google_login';
const cookie = (req,name) => String(req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
const options = req => ({httpOnly:true,secure:req.secure,sameSite:'lax',path:'/'});
const fail = (status,message) => Object.assign(new Error(message),{status});
export function googleConfig(env=process.env) {
  const url=env.SUPABASE_URL || '';
  const valid=/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url);
  const origins=(env.GOOGLE_AUTH_ORIGINS || '').split(',').map(x=>x.trim()).filter(Boolean);
  return {enabled:env.GOOGLE_AUTH_ENABLED==='true' && valid && Boolean(env.SUPABASE_PUBLISHABLE_KEY) && origins.length>0,url,key:env.SUPABASE_PUBLISHABLE_KEY,origins};
}
export function googleIdentity(user) {
  const identity=user?.identities?.find(i=>i.provider==='google');
  const details=identity?.identity_data;
  const email=typeof details?.email==='string' ? details.email.trim().toLowerCase() : '';
  if(!/^[a-f0-9-]{36}$/i.test(user?.id || '') || !user.email_confirmed_at || details?.email_verified!==true || !details.sub || !/^\S+@\S+\.\S+$/.test(email) || email!==String(user.email || '').toLowerCase()) throw fail(401,'Google chưa xác minh email hoặc danh tính không hợp lệ.');
  return {subject:user.id,googleSubject:String(details.sub),email};
}
export async function resolveGoogleMember(pool,identity,issuer,attempt,req) {
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[issuer+identity.subject]);
    const linked=(await client.query('SELECT member_id FROM member_google_identities WHERE issuer=$1 AND (subject=$2 OR google_subject=$3)',[issuer,identity.subject,identity.googleSubject])).rows[0];
    let memberId=linked?.member_id,created=false;
    if(attempt.member_id) {
      const member=(await client.query("SELECT id,email,role,status FROM cms_users WHERE id=$1 FOR UPDATE",[attempt.member_id])).rows[0];
      const session=(await client.query('SELECT 1 FROM member_sessions WHERE member_id=$1 AND token_hash=$2 AND device_hash=$3 AND expires_at>NOW()',[attempt.member_id,attempt.session_hash,deviceHash(req)])).rowCount;
      if(!member || member.status!=='active' || member.role!=='member' || !session) throw fail(401,'Phiên xác nhận liên kết đã hết hạn.');
      if(member.email?.toLowerCase()!==identity.email) throw fail(409,'Email Google phải trùng email tài khoản đang liên kết.');
      if(linked && String(memberId)!==String(member.id)) throw fail(409,'Google này đã liên kết với tài khoản khác.');
      const other=(await client.query('SELECT subject FROM member_google_identities WHERE member_id=$1',[member.id])).rows[0];
      if(other && other.subject!==identity.subject) throw fail(409,'Tài khoản đã liên kết với Google khác.');
      memberId=member.id;
    } else if(!linked) {
      const duplicate=await client.query('SELECT 1 FROM cms_users WHERE LOWER(email)=$1 OR LOWER(username)=$1',[identity.email]);
      if(duplicate.rowCount) throw fail(409,'Email đã có tài khoản. Đăng nhập bằng mật khẩu rồi chọn Liên kết Google trong Tài khoản.');
      const row=(await client.query("INSERT INTO cms_users(username,email,role,status) VALUES($1,$1,'member','active') RETURNING id",[identity.email])).rows[0];
      memberId=row.id;created=true;
    }
    const member=(await client.query('SELECT role,status,device_locked_at FROM cms_users WHERE id=$1 FOR UPDATE',[memberId])).rows[0];
    if(!member || member.role!=='member' || member.status!=='active' || member.device_locked_at) throw fail(403,'Tài khoản đang bị khóa. Liên hệ admin Telegram @ketquaXSMBadmin.');
    await client.query('INSERT INTO member_google_identities(member_id,issuer,subject,google_subject,email) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[memberId,issuer,identity.subject,identity.googleSubject,identity.email]);
    await client.query('COMMIT');return {memberId,created};
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
}
export function createGoogleHandlers({pool,memberRecord,notify=()=>{},env=process.env,fetcher=fetch}) {
  const config=()=>googleConfig(env);
  const checkOrigin=req=>config().origins.includes(req.get('origin'));
  const request=async (path,init={})=>{
    const response=await fetcher(config().url+'/auth/v1'+path,{...init,redirect:'error',signal:AbortSignal.timeout(10000),headers:{apikey:config().key,'Content-Type':'application/json',...init.headers}});
    if(!response.ok) throw fail(401,'Không thể xác minh Google. Kiểm tra cấu hình provider.');
    return response.json();
  };
  return {
    config:(_req,res)=>res.set('Cache-Control','no-store').json({enabled:config().enabled}),
    start:async(req,res,next)=>{
      try {
        res.set('Cache-Control','no-store');
        if(!config().enabled) throw fail(503,'Đăng nhập Google chưa được bật.');
        if(!checkOrigin(req)) throw fail(403,'Nguồn đăng nhập không hợp lệ.');
        if(!allowLoginAttempt('google',req,res)) return;
        recordLoginFailure('google',req);
        const state=crypto.randomBytes(32).toString('hex'),verifier=crypto.randomBytes(48).toString('base64url');
        const origin=req.get('origin');
        await pool.query('DELETE FROM member_google_attempts WHERE expires_at<NOW()');
        await pool.query('INSERT INTO member_google_attempts(state_hash,verifier,origin,member_id,session_hash) VALUES($1,$2,$3,$4,$5)',[tokenHash(state),verifier,origin,req.memberId || null,req.memberToken ? tokenHash(req.memberToken) : null]);
        res.cookie(attemptCookie,state,{...options(req),maxAge:600000});
        const url=new URL(config().url+'/auth/v1/authorize');
        url.search=new URLSearchParams({provider:'google',redirect_to:origin+'/api/lottery/member/google/callback',code_challenge:crypto.createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'s256',scopes:'openid email profile',prompt:'select_account'}).toString();
        return res.json({url:url.toString()});
      }catch(error){if(error.status)return res.status(error.status).json({error:error.message});return next(error);}
    },
    callback:async(req,res)=>{
      res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');
      const state=cookie(req,attemptCookie);
      res.clearCookie(attemptCookie,options(req));
      let destination='/app/vip';
      try {
        if(!config().enabled || !/^[a-f0-9]{64}$/.test(state || '')) throw fail(401,'Phiên Google đã hết hạn.');
        const attempt=(await pool.query('DELETE FROM member_google_attempts WHERE state_hash=$1 AND expires_at>NOW() RETURNING *',[tokenHash(state)])).rows[0];
        if(!attempt || !config().origins.includes(attempt.origin)) throw fail(401,'Phiên Google đã hết hạn.');
        destination=attempt.origin+(attempt.member_id ? '/app/account' : '/app/vip');
        if(req.query.error || typeof req.query.code!=='string' || req.query.code.length>2048) throw fail(401,'Google chưa xác nhận đăng nhập.');
        const session=await request('/token?grant_type=pkce',{method:'POST',body:JSON.stringify({auth_code:req.query.code,code_verifier:attempt.verifier})});
        if(!session.access_token) throw fail(401,'Thiếu xác nhận Google.');
        const user=await request('/user',{headers:{Authorization:'Bearer '+session.access_token}});
        const identity=googleIdentity(user);
        const result=await resolveGoogleMember(pool,identity,config().url,attempt,req);
        const token=await issueMemberSession(pool,req,res,result.memberId,undefined,notify);
        res.cookie(loginCookie,token,{...options(req),maxAge:120000});
        if(result.created) void Promise.resolve(notify(registrationMessage({id:result.memberId,username:identity.email,email:identity.email,fullName:user.user_metadata?.full_name,method:'Google'}))).catch(()=>{});
        return res.redirect(303,destination+'?google=success');
      }catch(error){
        const code=error.code==='23505' ? 'existing_account' : error.status===409 ? 'link_required' : error.status===403 ? 'blocked' : 'failed';
        return res.redirect(303,destination+'?google='+code);
      }
    },
    complete:async(req,res,next)=>{
      try {
        res.set('Cache-Control','no-store');
        if(!checkOrigin(req)) throw fail(403,'Nguồn đăng nhập không hợp lệ.');
        const token=cookie(req,loginCookie);res.clearCookie(loginCookie,options(req));
        if(!/^[a-f0-9]{64}$/.test(token || '')) throw fail(401,'Phiên Google đã hết hạn.');
        const row=(await pool.query("SELECT s.member_id FROM member_sessions s JOIN cms_users u ON u.id=s.member_id WHERE s.token_hash=$1 AND s.device_hash=$2 AND s.expires_at>NOW() AND u.status='active' AND u.device_locked_at IS NULL",[tokenHash(token),deviceHash(req)])).rows[0];
        if(!row) throw fail(401,'Phiên Google đã hết hạn.');
        return res.json({token,member:await memberRecord(row.member_id)});
      }catch(error){if(error.status)return res.status(error.status).json({error:error.message});return next(error);}
    },
  };
}
