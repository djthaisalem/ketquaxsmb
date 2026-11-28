import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './member-tour.css';
export default function MemberTour({active,onClose}) {
  const [step,setStep]=useState(0),[position,setPosition]=useState(null);
  const card=useRef(null);
  const allSteps=[
    {target:'.member-dashboard-head',title:'Chào mừng bạn đến dashboard',text:'Đây là gói hiện tại và thông tin quyền truy cập của bạn. Tour này chỉ hướng dẫn, không tự kích hoạt dùng thử hay mua gói.'},
    {target:'.member-tabs button:nth-child(2)',title:'Dùng thử hoặc chọn gói',text:'Mở Gói & nạp để nhấn Dùng thử 3 ngày hoặc đăng ký gói. Thử nghiệm bắt đầu khi nhấn nút, một lần mỗi tài khoản. Gói trả phí mở sau khi thanh toán được duyệt.'},
    {target:'.vip-auto-grid',title:'Tra cứu VIP 1 và VIP 2',text:'Chọn loại 2/3 số và khung kiểm tra 1–3 ngày rồi nhấn VIP tương ứng. Xem đúng ngày dự báo và chờ nếu dữ liệu đang tính. Chức năng này cần quyền VIP.'},
    {target:'.member-stat-period',title:'Đổi khung thống kê',text:'Chọn 3 ngày, 7 ngày, 1 tháng… theo quyền gói. Gói lớn bao gồm các khung nhỏ. Lựa chọn áp dụng cho winrate, tần suất số/giải và lịch sử VIP.'},
    {target:'.membership-benefits',title:'Đọc kết quả trước khi chọn số',text:'Lọc VIP 1/2, chọn 1 hoặc 2 số; xem tỷ lệ D1, số kỳ đối chiếu và chuỗi trượt. Các bảng chi tiết và lịch sử có thể bấm mở. Hiệu suất quá khứ không bảo đảm kết quả kỳ tới.'},
    {target:'.member-guide-toggle',title:'Xem lại bất cứ lúc nào',text:'Bản Hướng dẫn sử dụng vẫn nằm ở đây để đọc lại. Bạn cũng có thể mở lại tour bằng nút Hướng dẫn từng bước.'},
  ];
  const [steps,setSteps]=useState([]);
  useEffect(()=>{if(active)setSteps(allSteps.filter(item=>document.querySelector(item.target)));},[active]);
  const current=steps[Math.min(step,steps.length-1)];
  useEffect(()=>{if(active)setStep(0);},[active]);
  useEffect(()=>{
    if(!active || !current)return;
    const target=document.querySelector(current.target);
    target.scrollIntoView({block:'center',behavior:'instant'});
    const update=()=>{
      const rect=target.getBoundingClientRect(),width=Math.min(360,window.innerWidth-24);
      const height=card.current?.offsetHeight || 270;
      const below=rect.bottom+height+24<=window.innerHeight;
      const top=below ? rect.bottom+16 : Math.max(12,rect.top-height-16);
      const left=Math.max(12,Math.min(rect.left,window.innerWidth-width-12));
      setPosition({top,left,width,below,arrow:Math.max(20,Math.min(width-20,rect.left+rect.width/2-left)),rect});
    };
    update();card.current?.querySelector('button')?.focus();
    const observer=new ResizeObserver(update);if(card.current)observer.observe(card.current);
    window.addEventListener('resize',update);window.addEventListener('scroll',update,true);
    return()=>{observer.disconnect();window.removeEventListener('resize',update);window.removeEventListener('scroll',update,true);};
  },[active,step,current?.target]);
  useEffect(()=>{
    if(!active)return;
    const previous=document.activeElement;
    return()=>{if(previous?.isConnected)previous.focus();};
  },[active]);
  if(!active || !current)return null;
  function keydown(event){
    if(event.key==='Escape'){event.preventDefault();onClose();}
    if(event.key==='Tab'){
      const buttons=[...card.current.querySelectorAll('button')],first=buttons[0],last=buttons.at(-1);
      if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
    }
  }
  return createPortal(<div className="member-tour-layer" onKeyDown={keydown}>
    <div className="member-tour-shade" />
    {position && <div className="member-tour-highlight" style={{top:position.rect.top-5,left:position.rect.left-5,width:position.rect.width+10,height:position.rect.height+10}} />}
    <section ref={card} role="dialog" aria-modal="true" aria-labelledby="member-tour-title" className="member-tour-card" style={position?{top:position.top,left:position.left,width:position.width}: {top:12,left:12,width:320}}>
      <header><small>HƯỚNG DẪN · {step+1}/{steps.length}</small><button onClick={onClose}>Bỏ qua</button></header>
      <h3 id="member-tour-title">{current.title}</h3><p>{current.text}</p>
      <footer>{step>0 && <button onClick={()=>setStep(step-1)}>Quay lại</button>}<button className="tour-next" onClick={()=>step===steps.length-1?onClose():setStep(step+1)}>{step===steps.length-1?'Hoàn tất':'Tiếp theo'}</button></footer>
    </section>
    {position && <span className="member-tour-arrow" style={{left:position.left+position.arrow,top:position.below ? position.top-6 : position.top+(card.current?.offsetHeight||270)-6}} />}
  </div>,document.body);
}
