import { notifyTelegram } from './telegram.mjs';
import { accountLockedMessage } from './telegram-messages.mjs';
import crypto from 'node:crypto';
export const DEVICE_LIMIT_MESSAGE = 'Tài khoản đã bị khóa do vượt quá 3 thiết bị. Liên hệ admin Telegram @ketquaXSMBadmin để mở khóa.';
export const tokenHash = value => crypto.createHash('sha256').update(value).digest('hex');
const cookieName = 'xsmb_member_device';
export function deviceHash(req) {
  const value = String(req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  return /^[a-f0-9]{64}$/.test(value || '') ? tokenHash(value) : null;
}
const locked = () => Object.assign(new Error(DEVICE_LIMIT_MESSAGE), {status:403,code:'DEVICE_LIMIT'});
export async function issueMemberSession(pool, req, res, memberId, expectedPasswordHash, notify = notifyTelegram) {
  let device = deviceHash(req);
  if (!device) {
    const cookie = crypto.randomBytes(32).toString('hex');
    device = tokenHash(cookie);
    res.cookie(cookieName,cookie,{httpOnly:true,sameSite:'lax',secure:req.secure,maxAge:365*86400000,path:'/'});
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const user=(await client.query('SELECT id,status,password_hash,device_locked_at,username,email,phone FROM cms_users WHERE id=$1 FOR UPDATE',[memberId])).rows[0];
    if (!user || user.status!=='active' || (expectedPasswordHash!==undefined && user.password_hash!==expectedPasswordHash)) throw Object.assign(new Error('Thông tin đăng nhập đã thay đổi. Vui lòng đăng nhập lại.'),{status:401});
    if (user.device_locked_at) throw locked();
    const known=await client.query('SELECT 1 FROM member_devices WHERE member_id=$1 AND device_hash=$2',[memberId,device]);
    if (!known.rowCount) {
      const count=(await client.query('SELECT COUNT(*)::int AS count FROM member_devices WHERE member_id=$1',[memberId])).rows[0].count;
      if (count>=3) {
        await client.query('UPDATE cms_users SET device_locked_at=NOW(),device_lock_ip=$2,updated_at=NOW() WHERE id=$1',[memberId,String(req.ip || '').slice(0,80)]);
        await client.query('COMMIT');
        void Promise.resolve().then(() => notify(accountLockedMessage({id:memberId,username:user.username,email:user.email,phone:user.phone,reason:'Vượt giới hạn 3 thiết bị; đăng nhập từ thiết bị thứ 4',ip:req.ip}))).catch(() => {});
        throw locked();
      }
    }
    await client.query(`INSERT INTO member_devices(member_id,device_hash,first_ip,last_ip,user_agent) VALUES($1,$2,$3,$3,$4)
      ON CONFLICT(member_id,device_hash) DO UPDATE SET last_ip=EXCLUDED.last_ip,last_seen=NOW(),user_agent=EXCLUDED.user_agent`,[memberId,device,String(req.ip || '').slice(0,80),String(req.get('user-agent') || '').slice(0,300)]);
    const token=crypto.randomBytes(32).toString('hex');
    await client.query(`INSERT INTO member_sessions(member_id,token_hash,device_hash,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '30 days')
      ON CONFLICT(member_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,device_hash=EXCLUDED.device_hash,expires_at=EXCLUDED.expires_at`,[memberId,tokenHash(token),device]);
    await client.query('COMMIT');return token;
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
}
