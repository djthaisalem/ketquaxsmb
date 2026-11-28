import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const jobs=new Map();
const workerPath=fileURLToPath(new URL('./research-worker.mjs',import.meta.url));
export function getResearchJob(id) {return jobs.get(id)||null;}
export function startSalemJob(parameters) {
  for(const [id,job] of jobs) if(job.status!=='running' && Date.now()-job.finishedAt>10*60*1000) jobs.delete(id);
  const key=JSON.stringify(parameters);
  const running=[...jobs.values()].find(job=>job.status==='running');
  if(running) {
    if(running.key===key) return running;
    throw Object.assign(new Error('Một lượt nghiên cứu đang chạy. Vui lòng đợi hoàn tất rồi thử lại.'),{status:409});
  }
  if(jobs.size>=16) jobs.delete(jobs.keys().next().value);
  const job={id:randomUUID(),key,status:'running',startedAt:Date.now()};
  jobs.set(job.id,job);
  const worker=fork(workerPath,[JSON.stringify(parameters)],{cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:['ignore','ignore','inherit','ipc'],windowsHide:true});
  const finish=(status,values)=>{if(job.status!=='running')return;Object.assign(job,{status,finishedAt:Date.now()},values);clearTimeout(timer);};
  const timer=setTimeout(()=>{finish('error',{error:'Lượt nghiên cứu vượt 10 phút và đã dừng.'});worker.kill();},10*60*1000);
  timer.unref();
  worker.on('message',message=>{
    if(message.type==='complete')finish('complete',{report:message.report});
    if(message.type==='error')finish('error',{error:message.error});
  });
  worker.once('error',error=>finish('error',{error:error.message}));
  worker.once('exit',code=>finish('error',{error:`Tiến trình nghiên cứu đã dừng (${code}).`}));
  return job;
}
