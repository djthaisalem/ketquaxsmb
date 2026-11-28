import pool from '../db.mjs';
const shift=(date,days)=>new Date(Date.parse(date+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
export function summarizeLotoHighlights(prizes) {
  const byDate=new Map();
  for(const row of prizes){
    if(!byDate.has(row.date))byDate.set(row.date,[]);
    byDate.get(row.date).push(...row.numbers.map(String));
  }
  const complete=[...byDate].filter(([,numbers])=>numbers.length===27 && numbers.every(number=>/^\d{2,5}$/.test(number)))
    .map(([date,numbers])=>({date,numbers:numbers.map(number=>number.slice(-2))})).sort((a,b)=>a.date.localeCompare(b.date));
  const latest=complete.at(-1);
  if(!latest)return {latestDate:null,repeated:[],periods:[],pairs:[],note:'Chưa có kỳ quay đủ kết quả.'};
  const percent=(wins,n)=>n?Math.round(wins*1000/n)/10:0;
  const frequencies=numbers=>numbers.reduce((counts,number)=>counts.set(number,(counts.get(number)||0)+1),new Map());
  const latestCounts=frequencies(latest.numbers);
  const periods=[7,30].map(days=>{
    const from=shift(latest.date,1-days),selected=complete.filter(row=>row.date>=from&&row.date<=latest.date);
    const counts=new Map();
    for(const row of selected)for(const [number,hits]of frequencies(row.numbers)){
      const current=counts.get(number)||{number,occurrences:0,hitDays:0};
      current.occurrences+=hits;current.hitDays++;counts.set(number,current);
    }
    return {days,from,to:latest.date,drawDays:selected.length,missingDays:days-selected.length,
      peak:[...counts.values()].map(row=>({...row,rate:percent(row.hitDays,selected.length)})).sort((a,b)=>b.rate-a.rate||a.number.localeCompare(b.number))[0],
      top:[...counts.values()].map(row=>({...row,rate:percent(row.hitDays,selected.length)}))
      .sort((a,b)=>b.occurrences-a.occurrences||b.hitDays-a.hitDays||a.number.localeCompare(b.number)).slice(0,6)};
  });
  const highlight=periods.flatMap(period=>(period.peak ? [{...period.peak,days:period.days,drawDays:period.drawDays,from:period.from,to:period.to}] : [])).sort((a,b)=>b.rate-a.rate || b.drawDays-a.drawDays || a.number.localeCompare(b.number))[0];
  const selected=complete.filter(row=>row.date>=shift(latest.date,-29)&&row.date<=latest.date),pairs=new Map();
  for(const row of selected){
    const numbers=[...new Set(row.numbers)].sort();
    for(let i=0;i<numbers.length;i++)for(let j=i+1;j<numbers.length;j++){
      const key=numbers[i]+'-'+numbers[j];pairs.set(key,(pairs.get(key)||0)+1);
    }
  }
  return {latestDate:latest.date,uniqueNumbers:latestCounts.size,
    repeated:[...latestCounts].filter(([,hits])=>hits>1).map(([number,hits])=>({number,hits})).sort((a,b)=>b.hits-a.hits||a.number.localeCompare(b.number)),
    highlight,periods,pairs:[...pairs].map(([key,hitDays])=>({numbers:key.split('-'),hitDays,samples:selected.length,rate:percent(hitDays,selected.length)}))
      .sort((a,b)=>b.hitDays-a.hitDays||a.numbers.join('').localeCompare(b.numbers.join(''))).slice(0,3),
    note:'Tỷ lệ xuất hiện = số kỳ có số đó / số kỳ đủ kết quả. Một kỳ có nhiều nháy vẫn chỉ tính một kỳ xuất hiện. Thống kê quá khứ không phải xác suất trúng kỳ tiếp theo.'};
}
export async function homepageHighlights(_req,res,next){
  try {
    const [result,history]=await Promise.all([pool.query(`SELECT draw_date::text AS date,numbers FROM lottery_prizes
      WHERE draw_date BETWEEN (SELECT MAX(draw_date)-29 FROM lottery_draws) AND (SELECT MAX(draw_date) FROM lottery_draws)
      ORDER BY draw_date,prize_code`),pool.query('SELECT MIN(draw_date)::text AS first_date,MAX(draw_date)::text AS last_date FROM lottery_draws')]);
    return res.json({...summarizeLotoHighlights(result.rows),history:history.rows[0]});
  }catch(error){return next(error)}
}
