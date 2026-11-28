import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const shift = (date, amount) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
};
const percent = (n, d) => d ? Number((100 * n / d).toFixed(2)) : null;
function simulate(dates, signals, actual, window, picks) {
  let active = null, streak = 0;
  const result = { betDays: 0, wins: 0, losses: 0, open: 0, skipped: 0, gaps: 0, censored: 0, maxMiss: 0, occurrences: 0, details: [] };
  for (const date of dates) {
    if (!actual.has(date)) {
      result.gaps += 1;
      if (active) result.censored += 1;
      active = null;
      streak = 0;
      continue;
    }
    if (!active) {
      const targets = [...new Set(signals.get(date) || [])].slice(0, picks);
      if (targets.length !== picks) { result.skipped += 1; continue; }
      active = { date, targets, age: 0 };
    }
    active.age += 1;
    result.betDays += 1;
    const hits = actual.get(date).filter(number => active.targets.includes(number)).length;
    result.occurrences += hits;
    if (hits) { result.wins += 1; streak = 0; }
    else { streak += 1; result.maxMiss = Math.max(result.maxMiss, streak); }
    result.details.push({ date, start: active.date, targets: active.targets, hits });
    if (hits || active.age === window) {
      if (!hits) result.losses += 1;
      active = null;
    }
  }
  result.open = active ? 1 : 0;
  result.units = result.betDays * picks;
  result.cycleRate = percent(result.wins, result.wins + result.losses);
  result.hitDayRate = percent(result.wins, result.betDays);
  result.hitsPer100Units = percent(result.occurrences, result.units);
  return result;
}
function selfTest() {
  const dates = ['2026-01-01','2026-01-02','2026-01-03','2026-01-04'];
  const signals = new Map(dates.map(date => [date,['12','21']]));
  const actual = new Map([[dates[0],['00']],[dates[1],['21','21']],[dates[2],['00']],[dates[3],['00']]]);
  const two = simulate(dates,signals,actual,2,2);
  assert.deepEqual([two.wins,two.losses,two.betDays,two.occurrences,two.units],[1,1,4,2,8]);
  const one = simulate(dates,signals,actual,2,1);
  assert.deepEqual([one.wins,one.losses,one.units],[0,2,4]);
  assert.equal(simulate(dates.slice(0,1),signals,actual,3,1).open,1);
  assert.equal(simulate(dates.slice(0,1),signals,actual,3,1).losses,0);
  const dup = new Map([[dates[0],['12','12']]]);
  assert.equal(simulate(dates.slice(0,1),dup,actual,1,2).betDays,0);
  assert.equal(simulate(dates.slice(0,1),dup,actual,1,1).betDays,1);
  const retained = simulate(dates.slice(0,2),new Map([[dates[0],['12','21']]]),actual,3,2);
  assert.deepEqual([retained.wins,retained.betDays],[1,2]);
  const gap = simulate(dates,signals,new Map([[dates[0],['00']],[dates[2],['00']],[dates[3],['00']]]),3,1);
  assert.deepEqual([gap.gaps,gap.censored,gap.losses,gap.open],[1,1,0,1]);
  const changed = new Map([[dates[0],['12']],[dates[1],['21']]]);
  assert.equal(simulate(dates.slice(0,2),changed,actual,2,1).wins,0);
  console.log('PASS: simulation checks (retained picks, stop on hit, duplicate picks, open cycle, missing data).');
}
selfTest();
if (!process.argv.includes('--self-test')) {
  const settings = config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
  if (settings.error) throw settings.error;
  Object.assign(process.env, settings.parsed);
  const pg = (await import('pg')).default;
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  let data;
  try {
    await client.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const capturedAt = (await client.query('SELECT NOW()::text AS time')).rows[0].time;
    const snapshots = (await client.query(`SELECT target_date::text AS date,vip_mode AS mode,number_size AS digits,window_size AS window,
      from_date::text AS training_from,payload,generated_at::text AS generated_at,
      generated_at >= target_date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' AS generated_after_day_start
      FROM vip_strategy_snapshots ORDER BY target_date,vip_mode,number_size,window_size`)).rows;
    if (!snapshots.length) throw new Error('No VIP snapshots.');
    const first = snapshots[0].date;
    const latest = (await client.query('SELECT MAX(draw_date)::text AS date FROM lottery_draws')).rows[0].date;
    const prizes = (await client.query('SELECT draw_date::text AS date,numbers FROM lottery_prizes WHERE draw_date >= $1 AND draw_date <= $2',[first,latest])).rows;
    await client.query('COMMIT');
    data = { capturedAt,snapshots,first,latest,prizes };
  } finally { await client.end(); }
  const { capturedAt,snapshots,first,latest,prizes } = data;
  const allActual = new Map();
  for (const row of prizes) {
    if (!allActual.has(row.date)) allActual.set(row.date,[]);
    allActual.get(row.date).push(...row.numbers.map(String));
  }
  for (const [date,numbers] of allActual) if (numbers.length !== 27) throw new Error(`Incomplete draw ${date}: ${numbers.length} prizes`);
  const groups = new Map();
  for (const row of snapshots) {
    const signals = [
      ...(row.payload.items || []).map(item => [item.rule || item.group,item,0]),
      ['Ưu tiên tự động',row.payload.recommendationOne,1],
      ['Ưu tiên tự động',row.payload.recommendation,2],
    ];
    for (const [method,signal,onlyPicks] of signals) {
      if (!signal || !method) continue;
      const key = JSON.stringify([row.mode,row.digits,row.window,method]);
      if (!groups.has(key)) groups.set(key,{ mode:row.mode,digits:row.digits,window:row.window,method,one:new Map(),two:new Map() });
      const targets = (signal.targets || []).map(String).filter(number => new RegExp(`^\\d{${row.digits}}$`).test(number));
      const group = groups.get(key);
      if (onlyPicks !== 2) group.one.set(row.date,targets.slice(0,1));
      if (onlyPicks !== 1) group.two.set(row.date,targets);
    }
  }
  const datesBetween = (from,to) => {
    const dates=[];
    for(let date=from;date<=to;date=shift(date,1))dates.push(date);
    return dates;
  };
  const latestSnapshot = snapshots.at(-1).date;
  const latestObservedSnapshot = snapshots.filter(row=>row.date<=latest).at(-1)?.date;
  const periods = [['all',first,latest],['month',latest.slice(0,8)+'01',latest]];
  const rows=[],details=[];
  for (const [period,from,to] of periods) {
    const dates=datesBetween(from,to);
    for(const group of groups.values()) {
      const actual=new Map([...allActual].map(([date,numbers])=>[date,numbers.filter(number=>number.length>=group.digits).map(number=>number.slice(-group.digits))]));
      for(const picks of [1,2]) {
        const summary=simulate(dates,picks===1?group.one:group.two,actual,group.window,picks);
        const { details:daily,...counts }=summary;
        const base={period,from,to,mode:group.mode,digits:group.digits,window:group.window,method:group.method,picks};
        rows.push({...base,...counts});
        details.push(...daily.map(day=>({...base,...day})));
      }
    }
  }
  const coverage=[];
  for(const mode of ['vip1','vip2'])for(const digits of [2,3])for(const window of [1,2,3]) {
    const selected=snapshots.filter(row=>row.mode===mode && row.digits===digits && row.window===window);
    const existing=new Set(selected.map(row=>row.date));
    const scored=selected.filter(row=>row.date<=latest);
    coverage.push({mode,digits,window,count:selected.length,first:selected[0]?.date,last:selected.at(-1)?.date,
      observed:scored.length,generatedAfterDayStart:scored.filter(row=>row.generated_after_day_start).length,
      trainingStarts:[...new Set(selected.map(row=>row.training_from))],missingObservedDates:datesBetween(first,latest).filter(date=>!existing.has(date))});
  }
  const report={capturedAt,first,latestDraw:latest,latestSnapshot,latestObservedSnapshot,snapshotCount:snapshots.length,coverage,rows};
  const output=new URL('../reports/',import.meta.url);
  await mkdir(output,{recursive:true});
  const stem='vip-one-vs-two-all-'+latest+'-'+Date.now();
  await writeFile(new URL(stem+'.json',output),JSON.stringify(report,null,2));
  const csv = entries => {
    if(!entries.length)return '';
    const keys=Object.keys(entries[0]);
    const escape=value=>'"'+String(Array.isArray(value)?value.join(' / '):value??'').replaceAll('"','""')+'"';
    return '\uFEFF'+[keys.map(escape).join(','),...entries.map(row=>keys.map(key=>escape(row[key])).join(','))].join('\r\n');
  };
  await writeFile(new URL(stem+'.csv',output),csv(rows));
  await writeFile(new URL(stem+'-daily.csv',output),csv(details));
  console.log(JSON.stringify({capturedAt,first,latestDraw:latest,latestSnapshot,snapshotCount:snapshots.length}));
  console.table(coverage.map(({trainingStarts,missingObservedDates,...row})=>({...row,missingDays:missingObservedDates.length})));
  for(const period of ['all','month']) {
    console.log('\n'+period.toUpperCase()+' — LÔ 2 CHỮ SỐ — G7 VÀ ƯU TIÊN TỰ ĐỘNG');
    console.table(rows.filter(row=>row.period===period && row.digits===2 && ['Ghép G7','Ưu tiên tự động'].includes(row.method)).map(({from,to,gaps,censored,period,digits,...row})=>row));
  }
  console.log('REPORT: '+fileURLToPath(new URL(stem+'.json',output)));
  console.log('Full summary CSV and daily CSV saved alongside JSON. Historical snapshots may mix algorithm versions and have been generated retrospectively. No payout/profit assumptions.');
}
