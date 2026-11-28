import assert from 'node:assert/strict';
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import pg from 'pg';
const policies=['current-w1','current-w2','current-w3','fixed-g4','fixed-g5','fixed-g7','consensus','source-60','source-120','number-60','number-120','stored-d1-wilson'];
const lower95=(wins,n)=>{ if(!n)return 0; const z=1.96,p=wins/n; return (p+z*z/(2*n)-z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n); };
const unique=values=>[...new Set((values||[]).map(String).filter(value=>/^\d{2}$/.test(value)))];
const pct=(n,d)=>d?Math.round(n*10000/d)/100:null;
function posterior(history,lookback,prior) {
  const rows=(history||[]).slice(-lookback);
  return { n:rows.length, score:(rows.reduce((sum,row)=>sum+row,0)+20*prior)/(rows.length+20) };
}
function replay(days,picks) {
  const sourceHistory=new Map(),numberHistory=new Map(),output=[];
  for(const day of days) {
    const base=day.experts.find(expert=>expert.key==='w1:current')?.targets;
    const fallback=base?.length===picks?base:null;
    const predictions={};
    const choose=targets=>targets?.length>=picks?unique(targets).slice(0,picks):fallback;
    for(const policy of policies) {
      let targets;
      if(policy==='stored-d1-wilson') {
        const eligible=day.experts.filter(expert=>expert.key.endsWith(':current')&&expert.targets.length===picks&&Number.isFinite(expert.day1Score)).sort((a,b)=>b.day1Score-a.day1Score||a.key.localeCompare(b.key));
        targets=choose(eligible[0]?.targets);
      } else if(policy.startsWith('current-')) targets=choose(day.experts.find(expert=>expert.key===policy.slice(8)+':current')?.targets);
      else if(policy.startsWith('fixed-')) {
        const rule={'fixed-g4':'GĐB ghép G4.1','fixed-g5':'GĐB ghép G5.1','fixed-g7':'Ghép G7'}[policy];
        targets=choose(day.experts.find(expert=>expert.key==='w1:'+rule)?.targets);
      } else if(policy.startsWith('source-')) {
        const lookback=Number(policy.split('-')[1]);
        const candidates=day.experts.filter(expert=>expert.targets.length===picks).map(expert=>({...expert,...posterior(sourceHistory.get(expert.key),lookback,picks===1?0.24:0.42)})).filter(expert=>expert.n>=15);
        candidates.sort((a,b)=>b.score-a.score||b.n-a.n||a.key.localeCompare(b.key));
        targets=choose(candidates[0]?.targets);
      } else {
        const votes=new Map();
        for(const source of day.singles) {
          if(policy==='consensus'&&source.window!==1) continue;
          const estimate=posterior(numberHistory.get(source.key),policy==='number-60'?60:120,0.24);
          if(policy!=='consensus'&&estimate.n<15) continue;
          if(!votes.has(source.number)) votes.set(source.number,new Map());
          const byRule=votes.get(source.number);
          byRule.set(source.rule,Math.max(byRule.get(source.rule)||0,policy==='consensus'?1:estimate.score));
        }
        const ranked=[...votes].map(([number,byRule])=>({number,score:policy==='consensus'?byRule.size:Math.max(...byRule.values()),sources:byRule.size}));
        ranked.sort((a,b)=>b.score-a.score||b.sources-a.sources||a.number.localeCompare(b.number));
        targets=choose(ranked.slice(0,picks).map(row=>row.number));
      }
      predictions[policy]=targets?.length===picks?targets:null;
    }
    // All predictions are locked before reading today's result to update state.
    output.push({date:day.date,baseline:fallback,predictions,actual:day.actual});
    for(const expert of day.experts) {
      if(expert.targets.length!==picks) continue;
      if(!sourceHistory.has(expert.key))sourceHistory.set(expert.key,[]);
      sourceHistory.get(expert.key).push(Number(expert.targets.some(number=>day.actual.includes(number))));
    }
    for(const source of day.singles) {
      if(!numberHistory.has(source.key))numberHistory.set(source.key,[]);
      numberHistory.get(source.key).push(Number(day.actual.includes(source.number)));
    }
  }
  return output;
}
function metric(rows,policy,from,to) {
  const selected=rows.filter(row=>row.date>=from&&row.date<=to&&row.baseline&&row.predictions[policy]);
  let wins=0,baseWins=0,gains=0,losses=0,maxMiss=0,streak=0;
  for(const row of selected){
    const hit=row.predictions[policy].some(number=>row.actual.includes(number));
    const base=row.baseline.some(number=>row.actual.includes(number));
    wins+=Number(hit);baseWins+=Number(base);
    if(hit&&!base)gains++;if(!hit&&base)losses++;
    if(hit)streak=0;else maxMiss=Math.max(maxMiss,++streak);
  }
  const mean=selected.length?(gains-losses)/selected.length:0;
  const se=selected.length>1?Math.sqrt(Math.max(0,((gains+losses)/selected.length-mean*mean)/(selected.length-1))):0;
  const z=1.96,n=selected.length,p=n?wins/n:0;
  const centre=(p+z*z/(2*Math.max(1,n)))/(1+z*z/Math.max(1,n));
  const margin=n?z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/(1+z*z/n):0;
  return {n,wins,baseWins,rate:pct(wins,n),baseRate:pct(baseWins,n),deltaWins:wins-baseWins,deltaPP:pct(wins-baseWins,n),gains,losses,maxMiss,
    rate95:n?[Number(((centre-margin)*100).toFixed(2)),Number(((centre+margin)*100).toFixed(2))]:null,
    pairedDelta95:n?[Number(((mean-z*se)*100).toFixed(2)),Number(((mean+z*se)*100).toFixed(2))]:null};
}
function selfTest(){
  const days=Array.from({length:25},(_,i)=>({date:'2026-01-'+String(i+1).padStart(2,'0'),actual:['12'],
    experts:[{key:'w1:current',targets:['12']},{key:'w1:GĐB ghép G4.1',targets:['21']}],
    singles:[{key:'w1:x:0',rule:'x',window:1,number:'12'},{key:'w1:y:0',rule:'y',window:1,number:'21'}]}));
  const a=replay(days,1);
  const changed=structuredClone(days);changed[20].actual=['21'];
  const b=replay(changed,1);
  assert.deepEqual(a.slice(0,21).map(row=>row.predictions),b.slice(0,21).map(row=>row.predictions));
  assert.equal(metric(a,'current-w1','2026-01-01','2026-01-25').wins,25);
  const dup=unique(['12','12']);assert.equal(dup.length,1);
  console.log('PASS: same-day labels cannot change predictions; paired scoring and unique picks checked.');
}
selfTest();
if(!process.argv.includes('--self-test')) {
 const input=process.argv.find(value=>value.startsWith('--input='))?.slice(8);
 let dataset;
 if(input)dataset=JSON.parse(await readFile(input,'utf8'));
 else {
  const settings=config({path:fileURLToPath(new URL('../.env',import.meta.url)),quiet:true});
  if(settings.error)throw settings.error;
  const client=new pg.Client({connectionString:settings.parsed.DATABASE_URL,connectionTimeoutMillis:10000});
  try {
   await client.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const capturedAt=(await client.query('SELECT NOW()::text AS time')).rows[0].time;
   const snapshots=(await client.query(`SELECT target_date::text AS date,vip_mode AS mode,window_size AS window,from_date::text AS training_from,payload,generated_at::text
    FROM vip_strategy_snapshots WHERE number_size=2 AND target_date>='2026-01-01' ORDER BY target_date,vip_mode,window_size`)).rows;
   const prizes=(await client.query(`SELECT draw_date::text AS date,numbers FROM lottery_prizes WHERE draw_date>='2026-01-01' ORDER BY draw_date`)).rows;
   await client.query('COMMIT');dataset={capturedAt,snapshots,prizes};
  }finally{await client.end()}
 }
 const actual=new Map();
 for(const row of dataset.prizes){if(!actual.has(row.date))actual.set(row.date,[]);actual.get(row.date).push(...row.numbers.map(number=>String(number).slice(-2)))}
 for(const [date,numbers]of actual)if(numbers.length!==27)throw new Error('Incomplete actual draw '+date);
 const latest=[...actual.keys()].sort().at(-1);
 const snapshotsByKey=new Map(dataset.snapshots.map(row=>[`${row.mode}:${row.date}:${row.window}`,row]));
 const dates=[...new Set(dataset.snapshots.map(row=>row.date))].filter(date=>date<=latest&&actual.has(date)).sort();
 const periods={train:['2026-01-01','2026-06-30'],validation:['2026-07-01','2026-08-31'],test:['2026-09-01',latest],november:['2026-11-01',latest],all:['2026-01-01',latest]};
 const variants=[];
 for(const mode of ['vip1','vip2'])for(const picks of [1,2]) {
  const days=[];
  for(const date of dates) {
   const experts=[],singles=[];
   for(const window of [1,2,3]) {
    const row=snapshotsByKey.get(`${mode}:${date}:${window}`);if(!row)continue;
    const rec=picks===1?row.payload.recommendationOne:row.payload.recommendation;
    const current=unique(rec?.targets);
    const n=Number(rec?.signals),wins=Number(rec?.byDay?.[0]?.wins);
    const day1Score=n>=30&&Number.isFinite(wins)&&wins>=0&&wins<=n?lower95(wins,n):null;
    experts.push({key:`w${window}:current`,targets:current,day1Score});
    for(const item of row.payload.items||[]) {
     const rule=item.rule||item.group;
     const targets=unique(item.targets);
     experts.push({key:`w${window}:${rule}`,targets:targets.slice(0,picks)});
     targets.forEach((number,index)=>singles.push({key:`w${window}:${rule}:${index}`,window,rule,number}));
    }
   }
   if(experts.length)days.push({date,experts,singles,actual:actual.get(date)});
  }
  const replayed=replay(days,picks);
  const metrics=policies.map(policy=>({policy,...Object.fromEntries(Object.entries(periods).map(([name,[from,to]])=>[name,metric(replayed,policy,from,to)]))}));
  // Pick only on Jan-Jun, then require nonnegative Jul-Aug validation gain. Never select on Sep-Nov.
  const trained=[...metrics].sort((a,b)=>(b.train.deltaWins-a.train.deltaWins)||policies.indexOf(a.policy)-policies.indexOf(b.policy))[0];
  const selected=trained.validation.deltaWins>=0?trained.policy:'current-w1';
  const selectedMetric=metrics.find(row=>row.policy===selected);
  variants.push({mode,picks,trained:trained.policy,selected,metrics,selectedMetric,
    details:replayed.map(row=>({date:row.date,baseline:row.baseline,selected:row.predictions[selected],actual:row.actual,
      predictions:row.predictions}))});
 }
 const stamp=Date.now(),stem=`vip-day1-selector-study-${latest}-${stamp}`;
 const output=new URL('../reports/',import.meta.url);await mkdir(output,{recursive:true});
 const report={capturedAt:dataset.capturedAt,latestDraw:latest,snapshotCount:dataset.snapshots.length,periods,policies,
  supplementary:'stored-d1-wilson was added after inspecting the initial 11-policy results; treat it as exploratory despite chronological scoring.',
  protocol:'Jan-Jun select highest paired extra D1 wins; Jul-Aug validation must not lose; Sep onward chronological test. Update historical outcomes after each prediction. Fixed candidate family; no production changes.',
  caveats:['Retrospectively generated snapshots and mixed algorithm versions: chronological replay, not proven live performance.','All rates compare exact same baseline-eligible days for each mode/picks. Missing baseline days excluded.','Two numbers mean at least one appears, not both (not xien).','95% paired delta interval is descriptive, assumes independent days and is not adjusted for multiple comparisons.'],variants};
 await writeFile(new URL(stem+'-input.json',output),JSON.stringify(dataset));
 await writeFile(new URL(stem+'.json',output),JSON.stringify(report,null,2));
 const flat=variants.flatMap(v=>v.metrics.flatMap(m=>Object.keys(periods).map(period=>({mode:v.mode,picks:v.picks,policy:m.policy,selected:m.policy===v.selected,period,...m[period]}))));
 const keys=Object.keys(flat[0]),escape=x=>'"'+String(Array.isArray(x)?x.join(' / '):x??'').replaceAll('"','""')+'"';
 await writeFile(new URL(stem+'.csv',output),'\uFEFF'+[keys.map(escape).join(','),...flat.map(row=>keys.map(key=>escape(row[key])).join(','))].join('\r\n'));
 console.log(JSON.stringify({capturedAt:dataset.capturedAt,latestDraw:latest,snapshots:dataset.snapshots.length}));
 for(const v of variants){console.log('\n'+v.mode+' '+v.picks+' picks; train winner '+v.trained+'; frozen selection '+v.selected);console.table(v.metrics.map(row=>({policy:row.policy,selected:row.policy===v.selected,train:row.train.rate,validation:row.validation.rate,test:row.test.rate,testN:row.test.n,testWins:row.test.wins,testBase:row.test.baseWins,testGain:row.test.deltaWins,nov:row.november.rate,novN:row.november.n})));console.log('Selected:',JSON.stringify(v.selectedMetric));}
 console.log('REPORT: '+fileURLToPath(new URL(stem+'.json',output)));
}
