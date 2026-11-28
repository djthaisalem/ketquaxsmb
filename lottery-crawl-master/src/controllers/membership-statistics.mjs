import { readVipPlanLeader } from '../vip-plan-rankings.mjs';
import { statisticBounds } from '../member-statistic-periods.mjs';
import pool from '../db.mjs';

export function comparisonScore(wins, samples) {
  if (!samples) return 0;
  const z=1.96,p=wins/samples;
  return (p+z*z/(2*samples)-z*Math.sqrt(p*(1-p)/samples+z*z/(4*samples*samples)))/(1+z*z/samples);
}

export function summarizeStatistics(snapshots, prizes, digits = 2) {
  const actual = new Map();
  for (const row of prizes) {
    if (!actual.has(row.date)) actual.set(row.date, []);
    actual.get(row.date).push(...row.numbers.map(String));
  }
  const complete = new Map([...actual].filter(([, numbers]) => numbers.length === 27)
    .map(([date, numbers]) => [date, numbers.filter(number => number.length >= digits).map(number => number.slice(-digits))]));
  const numbers = new Map();
  for (const values of complete.values()) {
    for (const number of new Set(values)) {
      if (!numbers.has(number)) numbers.set(number, { number, occurrences: 0, wins: 0 });
      const row = numbers.get(number);
      row.occurrences += values.filter(value => value === number).length;
      row.wins += 1;
    }
  }
  const percent = (n, d) => d ? Math.round(n * 10000 / d) / 100 : null;
  const finish = row => ({ ...row, misses: row.samples - row.wins, hitRate: percent(row.wins, row.samples), missRate: percent(row.samples - row.wins, row.samples), winrate: percent(row.wins, row.samples) });
  const methods = new Map();
  for (const snapshot of [...snapshots].sort((a,b)=>a.date.localeCompare(b.date))) {
    const values = complete.get(snapshot.date);
    if (!values) continue;
    const choices = (snapshot.payload.items || []).flatMap(item => [1, 2].map(picks => ({ method: item.rule || item.group, picks, targets: item.targets })));
    choices.push({ method: 'Ưu tiên', picks: 1, targets: snapshot.payload.recommendationOne?.targets }, { method: 'Ưu tiên', picks: 2, targets: snapshot.payload.recommendation?.targets });
    for (const choice of choices) {
      const targets = [...new Set((choice.targets || []).map(String))].filter(number => new RegExp(`^\\d{${digits}}$`).test(number)).slice(0, choice.picks);
      if (targets.length !== choice.picks) continue;
      const key = `${snapshot.vip_mode}|${choice.method}|${choice.picks}`;
      if (!methods.has(key)) methods.set(key, { vipMode: snapshot.vip_mode, method: choice.method, picks: choice.picks, samples: 0, wins: 0, occurrences: 0, missStreak: 0, maxMissStreak: 0, lastDate: null });
      const row = methods.get(key);
      row.samples += 1;
      const hits = values.filter(number => targets.includes(number)).length;
      row.wins += Number(hits > 0);
      row.occurrences += hits;
      row.missStreak = hits ? 0 : row.missStreak + 1;
      row.maxMissStreak = Math.max(row.maxMissStreak,row.missStreak);
      row.lastDate = snapshot.date;
    }
  }
  const byPrize = new Map();
  for (const prize of prizes) {
    if (!prize.prize_code || !complete.has(prize.date)) continue;
    const values = prize.numbers.map(String).filter(number => number.length >= digits).map(number => number.slice(-digits));
    for (const number of new Set(values)) {
      const key = `${prize.prize_code}|${number}`;
      if (!byPrize.has(key)) byPrize.set(key, { prizeCode: prize.prize_code, number, wins: 0, occurrences: 0 });
      const row = byPrize.get(key);
      row.wins += 1;
      row.occurrences += values.filter(value => value === number).length;
    }
  }
  return {
    drawDays: complete.size,
    prizes: [...byPrize.values()].map(row => finish({ ...row, samples: complete.size })).sort((a,b) => b.occurrences-a.occurrences || a.prizeCode.localeCompare(b.prizeCode) || a.number.localeCompare(b.number)),
    methods: [...methods.values()].map(row => ({...finish(row), comparisonScore: comparisonScore(row.wins,row.samples), comparisonEligible: row.samples >= 5})).sort((a,b)=>b.comparisonScore-a.comparisonScore || b.samples-a.samples),
    numbers: [...numbers.values()].map(row => finish({ ...row, samples: complete.size })).sort((a, b) => b.occurrences - a.occurrences || a.number.localeCompare(b.number)),
    note: 'Chấm ngày đầu trên tất cả giải. Hai số: trúng khi ít nhất một số về; không phải xiên. Tỷ lệ về và winrate = số ngày/kỳ trúng chia số ngày/kỳ đã đối chiếu; miss là phần còn lại. Ngày thiếu kết quả hoặc snapshot không tính là trượt.',
  };
}

export async function memberStatistics(req, res, next) {
  try {
    const digits = String(req.query.numberSize) === '3' ? 3 : 2;
    const window = ['1','2','3'].includes(String(req.query.window)) ? Number(req.query.window) : 1;
    const chosen = await statisticBounds(pool,req.vipMember,req.query.period);
    const { days,months }=chosen;
    const bounds={from:chosen.from,to:chosen.to};
    const historyFrom = bounds.from;
    const earliest = bounds.from;
    const prizes = await pool.query('SELECT draw_date::text AS date, prize_code, numbers FROM lottery_prizes WHERE draw_date BETWEEN $1 AND $2', [earliest, bounds.to]);
    const snapshots = await pool.query('SELECT target_date::text AS date, vip_mode, payload FROM vip_strategy_snapshots WHERE number_size=$1 AND window_size=$4 AND target_date BETWEEN $2 AND $3 ORDER BY target_date, vip_mode', [digits, earliest, bounds.to, window]);
    const freshness=(await pool.query(`SELECT MAX(draw_date)::text AS source_date,
      GREATEST(MAX(draw_date)+1,(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::text AS target_date,
      (SELECT MAX(target_date)::text FROM vip_strategy_snapshots WHERE number_size=$1 AND window_size=$2) AS latest_snapshot_date
      FROM lottery_draws`,[digits,window])).rows[0];
    const current=await pool.query('SELECT vip_mode,payload FROM vip_strategy_snapshots WHERE target_date=$1 AND number_size=$2 AND window_size=$3',[freshness.target_date,digits,window]);
    const sourceFresh=Boolean(freshness.source_date && new Date(Date.parse(freshness.source_date+'T00:00:00Z')+86400000).toISOString().slice(0,10)===freshness.target_date);
    const candidates=sourceFresh ? current.rows.flatMap(snapshot=>[
      ...(snapshot.payload.items||[]).flatMap(item=>[1,2].map(picks=>({vipMode:snapshot.vip_mode,method:item.rule||item.group,picks,targets:[...new Set((item.targets||[]).map(String))].slice(0,picks)}))),
      {vipMode:snapshot.vip_mode,method:'Ưu tiên',picks:1,targets:snapshot.payload.recommendationOne?.targets||[]},
      {vipMode:snapshot.vip_mode,method:'Ưu tiên',picks:2,targets:snapshot.payload.recommendation?.targets||[]}
    ]).filter(row=>row.targets.length===row.picks && row.targets.every(number=>new RegExp(`^\\d{${digits}}$`).test(String(number)))) : [];

    const statistics = summarizeStatistics(snapshots.rows.filter(row=>row.date>=bounds.from), prizes.rows.filter(row=>row.date>=bounds.from), digits);
    const history = summarizeStatistics(snapshots.rows.filter(row=>row.date>=historyFrom), prizes.rows.filter(row=>row.date>=historyFrom), digits);
    const actualDays = Math.round((Date.parse(bounds.to)-Date.parse(bounds.from))/86400000)+1;
    const upgradeHighlight = await readVipPlanLeader(digits,window);
    return res.json({ upgradeHighlight, ...bounds, days: actualDays, months, periodLabel: months ? `${months} tháng` : `${days} ngày`, numberSize: digits, window, period: chosen.key, ...statistics,
      selection: {...freshness, sourceFresh, readyModes: sourceFresh ? current.rows.map(row=>row.vip_mode) : [], candidates},
      vipSummary: { from: historyFrom, to: bounds.to, methods: history.methods.filter(row=>row.method==='Ưu tiên') } });
  } catch (error) { return next(error); }
}
