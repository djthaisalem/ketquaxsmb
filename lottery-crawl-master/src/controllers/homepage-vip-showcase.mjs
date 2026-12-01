import pool from '../db.mjs';
import { summarizeStatistics } from './membership-statistics.mjs';
const shift=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const candidates=row=>[
  ...(row.payload.items||[]).map(item=>({method:item.rule||item.group,source:item.formula||item.rule||item.group,numbers:item.targets})),
  {method:'Ưu tiên',source:row.payload.recommendation?.formula||'Ưu tiên 2 số',numbers:row.payload.recommendation?.targets},
].map(item=>({...item,numbers:[...new Set((item.numbers||[]).map(String))].filter(n=>/^\d{2}$/.test(n)).slice(0,2)})).filter(item=>item.numbers.length===2);
const compare=(a,b)=>b.wins*a.samples-a.wins*b.samples || b.samples-a.samples || (b.hits||0)-(a.hits||0) || a.numbers.join('').localeCompare(b.numbers.join(''));
export function buildVipShowcase({plans,snapshots,prizes,latestDate,nextDate,includeUpcoming=false}) {
  const actual=prizes.filter(row=>row.date===latestDate);
  const complete=actual.reduce((n,row)=>n+row.numbers.length,0)===27;
  function rank(target,fromKey,past) {
    const scored=[];
    for(const plan of plans){
      const from=plan[fromKey],to=shift(target,-1);
      for(const window of [1,2,3]){
        const history=snapshots.filter(row=>row.window_size===window && row.date>=from && row.date<=to);
        const summary=summarizeStatistics(history,prizes.filter(row=>row.date>=from && row.date<=to),2);
        for(const row of snapshots.filter(row=>row.date===target && row.window_size===window))for(const item of candidates(row)){
          const score=summary.methods.find(m=>m.vipMode===row.vip_mode && m.method===item.method && m.picks===2);
          if(!score || score.samples<5)continue;
          const evidence=item.numbers.map(number=>{
            const matches=actual.flatMap(prize=>prize.numbers.filter(value=>String(value).slice(-2)===number).map(()=>prize.prize_code));
            return {number,hits:matches.length,prizes:[...new Set(matches)]};
          }).filter(e=>e.hits);
          const hits=evidence.reduce((n,e)=>n+e.hits,0);
          if(past && (!complete || !hits))continue;
          scored.push({...item,date:target,window,vipMode:row.vip_mode,planName:plan.name,period:plan.stats_months?`${plan.stats_months} tháng`:`${plan.stats_days} ngày`,
            from,to,wins:score.wins,samples:score.samples,winrate:score.winrate,metric:'D1',hits,evidence});
        }
      }
    }
    return scored.sort(compare);
  }
  const historical=rank(latestDate,'past_from',true),unique=new Map();
  for(const row of historical){const key=[...row.numbers].sort().join('-');if(!unique.has(key))unique.set(key,{...row,status:'Đã về'});}
  const upcoming=nextDate===shift(latestDate,1)?rank(nextDate,'next_from',false)[0]:null;
  const result={date:latestDate,previous:[...unique.values()].slice(0,5),upcoming:upcoming?{
    locked:!includeUpcoming,...(includeUpcoming?{numbers:upcoming.numbers,source:upcoming.source}:{}),pending:false,date:nextDate,winrate:upcoming.winrate,wins:upcoming.wins,samples:upcoming.samples,
    planName:upcoming.planName,period:upcoming.period,window:upcoming.window,vipMode:upcoming.vipMode,metric:'D1',prizeScope:'Lô 2 số · tất cả giải',
  }:{locked:true,pending:true,date:nextDate},
    note:'Xếp hạng D1 theo lịch sử snapshot của các gói đang mở bán, tối thiểu 5 kỳ đối chiếu. Cặp trúng khi ít nhất 1 số về, không phải xiên. Đối chiếu snapshot đã lưu không xác nhận thời điểm công bố dự báo; hiệu suất quá khứ không bảo đảm kỳ tới.'};
  result.highlight=vipShowcaseHighlight(result);
  return result;
}
export function vipShowcaseHighlight(data) {
  const rows=[...(data.previous||[]).map(row=>({...row,kind:'previous'})),...(!data.upcoming?.pending && data.upcoming?.winrate!=null?[{...data.upcoming,kind:'upcoming'}]:[])];
  const top=rows.filter(row=>Number.isFinite(Number(row.winrate)) && row.samples>=5).sort((a,b)=>Number(b.winrate)-Number(a.winrate) || (a.kind!==b.kind?(a.kind==='upcoming'?-1:1):b.samples-a.samples))[0];
  return top?{...top,dataThrough:data.date}:null;
}
export async function homepageVipShowcase(req,res,next){
  try{
    const latest=(await pool.query(`SELECT MAX(draw_date)::text AS date,(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today FROM
      (SELECT draw_date FROM lottery_prizes WHERE draw_date<=(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date GROUP BY draw_date HAVING SUM(cardinality(numbers))=27) complete`)).rows[0];
    if(!latest.date)return res.json({date:null,previous:[],upcoming:{locked:true,pending:true},note:'Chưa đủ dữ liệu.'});
    const nextDate=[shift(latest.date,1),latest.today].sort().at(-1);
    const plans=(await pool.query(`SELECT id,name,stats_days,stats_months,
      ($1::date-1-CASE WHEN stats_months>0 THEN make_interval(months=>stats_months) ELSE make_interval(days=>stats_days) END+INTERVAL '1 day')::date::text AS past_from,
      ($2::date-1-CASE WHEN stats_months>0 THEN make_interval(months=>stats_months) ELSE make_interval(days=>stats_days) END+INTERVAL '1 day')::date::text AS next_from
      FROM membership_plans WHERE status='active' AND purchase_state='available' AND price>0 AND plan_key IS NOT NULL`,[latest.date,nextDate])).rows;
    if(!plans.length)return res.json({date:latest.date,previous:[],upcoming:{locked:true,pending:true,date:nextDate},note:'Chưa có gói đang mở bán.'});
    const from=plans.flatMap(p=>[p.past_from,p.next_from]).sort()[0];
    const [snapshots,prizes]=await Promise.all([
      pool.query('SELECT target_date::text AS date,vip_mode,window_size,payload FROM vip_strategy_snapshots WHERE number_size=2 AND target_date BETWEEN $1 AND $2',[from,nextDate]),
      pool.query('SELECT draw_date::text AS date,prize_code,numbers FROM lottery_prizes WHERE draw_date BETWEEN $1 AND $2',[from,latest.date]),
    ]);
    res.set('Cache-Control','private, no-store');
    res.set('Vary','Authorization, Cookie');
    const result=buildVipShowcase({plans,snapshots:snapshots.rows,prizes:prizes.rows,latestDate:latest.date,nextDate,includeUpcoming:Boolean(req.vipMember)});
    if(req.vipMember)result.accessExpiresAt=req.vipMember.membership_active?req.vipMember.membership_expires_at:req.vipMember.trial_ends_at;
    return res.json(result);
  }catch(error){return next(error);}
}
