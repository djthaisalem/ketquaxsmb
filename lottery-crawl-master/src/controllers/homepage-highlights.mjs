import pool from '../db.mjs';
const shift=(date,days)=>new Date(Date.parse(date+'T00:00:00Z')+days*86400000).toISOString().slice(0,10);
export function bestDailyPerformance(prizes) {
  const byDate = new Map();
  for (const row of prizes) {
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row);
  }
  const complete = [...byDate].filter(([,rows]) => {
    const numbers=rows.flatMap(row=>row.numbers.map(String));
    return numbers.length===27 && numbers.every(number=>/^\d{2,5}$/.test(number));
  }).sort(([a],[b])=>a.localeCompare(b));
  const latest=complete.at(-1);
  if (!latest) return null;
  const names={all:'Toàn bộ giải',db:'Đặc biệt',g1:'Giải nhất',g2:'Giải nhì',g3:'Giải ba',g4:'Giải tư',g5:'Giải năm',g6:'Giải sáu',g7:'Giải bảy'};
  let best=null;
  for (const days of [7,30]) {
    const from=shift(latest[0],1-days),selected=complete.filter(([date])=>date>=from);
    if (selected.length<5) continue;
    for (const [prizeCode,prizeLabel] of Object.entries(names)) {
      const values=selected.map(([,rows])=>new Set(rows.filter(row=>prizeCode==='all' || row.prize_code===prizeCode).flatMap(row=>row.numbers.map(number=>String(number).slice(-2)))));
      const latestNumbers=[...values.at(-1)].sort();
      const choices=latestNumbers.map(number=>[number]);
      for(let i=0;i<latestNumbers.length;i++)for(let j=i+1;j<latestNumbers.length;j++)choices.push([latestNumbers[i],latestNumbers[j]]);
      for (const numbers of choices) {
        const hitDays=values.filter(set=>numbers.some(number=>set.has(number))).length;
        const candidate={numbers,prizeCode,prizeLabel,days,from,to:latest[0],drawDays:values.length,hitDays,rate:Math.round(hitDays*1000/values.length)/10,rule:numbers.length===2?'Ít nhất 1 số trong cặp xuất hiện; không phải xiên':'Số xuất hiện trong kỳ'};
        const better=!best || hitDays*best.drawDays>best.hitDays*values.length || (hitDays*best.drawDays===best.hitDays*values.length && (values.length>best.drawDays || (values.length===best.drawDays && (numbers.length<best.numbers.length || (numbers.length===best.numbers.length && best.prizeCode==='all' && prizeCode!=='all')))));
        if (better) best=candidate;
      }
    }
  }
  return best;
}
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
    highlight,bestPerformance:bestDailyPerformance(prizes),periods,pairs:[...pairs].map(([key,hitDays])=>({numbers:key.split('-'),hitDays,samples:selected.length,rate:percent(hitDays,selected.length)}))
      .sort((a,b)=>b.hitDays-a.hitDays||a.numbers.join('').localeCompare(b.numbers.join(''))).slice(0,3),
    note:'Tỷ lệ xuất hiện = số kỳ có số đó / số kỳ đủ kết quả. Một kỳ có nhiều nháy vẫn chỉ tính một kỳ xuất hiện. Thống kê quá khứ không phải xác suất trúng kỳ tiếp theo.'};
}
export async function homepageHighlights(_req,res,next){
  try {
    const [result,history]=await Promise.all([pool.query(`SELECT draw_date::text AS date,prize_code,numbers FROM lottery_prizes
      WHERE draw_date BETWEEN (SELECT MAX(draw_date)-29 FROM lottery_draws) AND (SELECT MAX(draw_date) FROM lottery_draws)
      ORDER BY draw_date,prize_code`),pool.query('SELECT MIN(draw_date)::text AS first_date,MAX(draw_date)::text AS last_date FROM lottery_draws')]);
    return res.json({...summarizeLotoHighlights(result.rows),history:history.rows[0]});
  }catch(error){return next(error)}
}
