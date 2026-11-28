import { useState } from 'react';
import './member-guide.css';
export const guideKey = id => `xsmb-member-guide-v1-${id}`;
const steps = [
  {title:'Bắt đầu với tài khoản của bạn',text:'Bạn đã tạo tài khoản thành công. Kết quả xổ số được xem miễn phí ở mục Kết quả. VIP cần kích hoạt dùng thử hoặc mua gói.'},
  {title:'Kích hoạt dùng thử 3 ngày',text:'Mở Gói & nạp, chọn Dùng thử 3 ngày. Thời gian chỉ bắt đầu khi bạn nhấn nút, mỗi tài khoản một lần. Bạn được dùng VIP 1 và VIP 2; hết hạn sẽ khóa VIP nếu chưa có gói trả phí.'},
  {title:'Xem kết quả VIP',text:'Trong Chiến lược, chọn loại 2 hoặc 3 số, khung kiểm tra 1–3 ngày, rồi nhấn VIP 1 hoặc VIP 2. Kiểm tra ngày dự báo và trạng thái dữ liệu; nếu đang tính, hãy chờ hoàn tất.'},
  {title:'Chọn khung và đọc thống kê',text:'Ở Khung thống kê, chọn 3 ngày, 7 ngày hoặc các khung dài hơn theo quyền gói. Gói lớn dùng được khung của gói nhỏ. So sánh winrate D1, số kỳ và chuỗi trượt; mở các bảng hoặc Lịch sử đối chiếu VIP để xem chi tiết. Hiệu suất quá khứ không bảo đảm kỳ tiếp theo.'},
];
export default function MemberGuide({memberId}) {
  const [open,setOpen]=useState(()=>localStorage.getItem(guideKey(memberId))==='pending');
  const [step,setStep]=useState(0);
  function close(){localStorage.setItem(guideKey(memberId),'done');setOpen(false);}
  return <div className="member-guide"><button className="member-guide-toggle" onClick={()=>{setStep(0);setOpen(true);}}>Hướng dẫn sử dụng</button>{open && <section aria-labelledby="member-guide-title" className="member-guide-card"><header><span>BƯỚC {step+1}/{steps.length}</span><button onClick={close}>Bỏ qua</button></header><h3 id="member-guide-title">{steps[step].title}</h3><p>{steps[step].text}</p><footer><span aria-live="polite">{step+1} / {steps.length}</span><div>{step>0 && <button onClick={()=>setStep(step-1)}>Quay lại</button>}<button className="member-guide-next" onClick={()=>step===steps.length-1 ? close() : setStep(step+1)}>{step===steps.length-1 ? 'Bắt đầu sử dụng' : 'Tiếp theo'}</button></div></footer></section>}</div>;
}
