const text = value => String(value ?? '').replace(/[\r\n\t]/g,' ').trim().slice(0,200);
const time = date => new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'}).format(date);
const identityLines = ({username,email,phone,fullName}) => [
  username && `👤 Tài khoản: ${text(username)}`,
  email && `📧 Email: ${text(email)}`,
  phone && `📱 SĐT: ${text(phone)}`,
  fullName && `🪪 Họ tên: ${text(fullName)}`,
].filter(Boolean);
export function registrationMessage({id,username,email,phone,fullName,method='Email / SĐT'},now=new Date()) {
  return [`🎉 Thành viên đăng ký mới #${text(id)}`,'',...identityLines({username,email,phone,fullName}),`🔐 Đăng ký qua: ${text(method)}`,'',`🕒 ${time(now)} · Giờ Việt Nam`,'🌐 ketquaxsmb.online'].join('\n');
}
export function paymentMessage({id,memberId,username,email,phone,planName,amount,code,method,recipient,confirmed=false},now=new Date()) {
  return [`${confirmed?'✅ Thanh toán thành công':'💳 Yêu cầu thanh toán mới'} #${text(id)}`,'',...identityLines({username,email,phone}),memberId && `🆔 Mã thành viên: #${text(memberId)}`,`📦 Gói: ${text(planName)}`,`💰 Số tiền: ${Number(amount).toLocaleString('vi-VN')}đ`,`🧾 Mã giao dịch: ${text(code)}`,`🏦 Thanh toán: ${text(method)}`,recipient?.bankCode && `🏛️ Ngân hàng nhận: ${text(recipient.bankCode)}`,recipient?.accountNumber && `💳 STK nhận: ${text(recipient.accountNumber)}`,recipient?.accountName && `👤 Chủ tài khoản: ${text(recipient.accountName)}`,'',confirmed?'✅ Đã xác nhận và kích hoạt / gia hạn VIP.':'⏳ Chờ admin đối soát — chưa xác nhận tiền vào.',`🕒 ${time(now)} · Giờ Việt Nam`,'🌐 ketquaxsmb.online'].filter(line=>line!==undefined && line!==null && line!==false).join('\n');
}

export function accountLockedMessage({id,username,email,phone,reason,ip,admin},now=new Date()) {
  return [`🔒 Tài khoản bị khóa #${text(id)}`,'',...identityLines({username,email,phone}),`⚠️ Lý do: ${text(reason)}`,ip && `🌐 IP: ${text(ip)}`,admin && `🛡️ Quản trị viên: ${text(admin)}`,'',`🕒 ${time(now)} · Giờ Việt Nam`,'🔧 Mở CMS → Thành viên để kiểm tra và mở khóa.'].filter(line=>line!==undefined && line!==null && line!==false).join('\n');
}
