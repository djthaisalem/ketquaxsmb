export async function researchJob(url,token) {
  let target=url;
  for(let attempt=0;attempt<310;attempt+=1) {
    const response=await fetch(target,{headers:{Authorization:`Bearer ${token}`}});
    const body=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(body.error||'Không tải được nghiên cứu.');
    if(response.status!==202)return body;
    if(!body.job?.id)throw new Error('Phản hồi tiến trình chưa hợp lệ.');
    const next=new URL(url,window.location.origin);next.searchParams.set('job',body.job.id);target=next.toString();
    await new Promise(resolve=>setTimeout(resolve,2000));
  }
  throw new Error('Nghiên cứu đang chạy lâu. Vui lòng thử lại sau.');
}
