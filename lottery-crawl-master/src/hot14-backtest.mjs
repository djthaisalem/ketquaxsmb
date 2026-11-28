import { circularBlockInterval } from './research-statistics.mjs';
import pool from './db.mjs';

const DAY = 24 * 60 * 60 * 1000;
const percent = (value) => Math.round(Number(value || 0) * 1000) / 10;
const average = (rows, getter) => rows.length ? rows.reduce((sum, row) => sum + getter(row), 0) / rows.length : 0;
const addDays = (date, days) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY).toISOString().slice(0, 10);

function combinations(n, k) {
  if (k < 0 || k > n) return 0;
  let value = 1;
  for (let index = 1; index <= k; index += 1) value = value * (n - k + index) / index;
  return value;
}

function hitBaseline(covered, picks = 2) {
  return covered ? 1 - combinations(100 - covered, picks) / combinations(100, picks) : 0;
}

export function hot14Targets(history) {
  const counts = new Uint16Array(100);
  history.slice(-14).forEach((draw) => draw.numbers.forEach((number) => { counts[Number(number)] += 1; }));
  return Array.from({ length: 100 }, (_, value) => value)
    .sort((left, right) => counts[right] - counts[left] || left - right)
    .slice(0, 2)
    .map((value) => String(value).padStart(2, '0'));
}

export function buildSummary(rows) {
  const metric = horizon => {
    const eligible = rows.filter(row=>Array.from({length:horizon},(_,i)=>row[`day${i+1}`]).every(day=>day.available));
    const observations = eligible.map(row=>({hit:Array.from({length:horizon},(_,i)=>row[`day${i+1}`].hit).some(Boolean),baseline:row.baselines[horizon-1]}));
    const wins=observations.filter(row=>row.hit).length;
    const base=average(observations,row=>row.baseline);
    const interval=circularBlockInterval(observations,part=>average(part,row=>Number(row.hit)-row.baseline));
    return {wins,total:observations.length,rate:percent(wins/Math.max(1,observations.length)),baseline:percent(base),lift:percent(wins/Math.max(1,observations.length)-base),excessConfidence:interval ? {...interval,lower:percent(interval.lower),upper:percent(interval.upper)} : null,status:observations.length<100?'insufficient':interval?.lower>0?'candidate':'inconclusive'};
  };
  const day1=metric(1);
  return {evaluated:day1.total,day1,throughDay2:metric(2),throughDay3:metric(3)};
}

export async function calculateHot14Backtest({ from, to }) {
  const result = await pool.query(
    `SELECT draw_date::text AS date, prize_code, numbers
       FROM lottery_prizes
      WHERE draw_date >= ($1::date - INTERVAL '45 days') AND draw_date <= $2::date
      ORDER BY draw_date, prize_code`,
    [from,to],
  );
  return buildHot14Report(result.rows,{from,to});
}

export function buildHot14Report(prizes,{from,to}) {
  const dates = new Map();
  prizes.filter(row=>row.date<=to).forEach((row) => {
    if (!dates.has(row.date)) dates.set(row.date, { date: row.date, numbers: new Set(), count: 0 });
    dates.get(row.date).count += row.numbers.length;
    row.numbers.forEach((number) => dates.get(row.date).numbers.add(String(number).padStart(2, '0').slice(-2)));
  });
  const draws = [...dates.values()].filter(draw=>draw.count===27).sort((left, right) => left.date.localeCompare(right.date));
  const byDate = new Map(draws.map((draw) => [draw.date, draw]));
  const rows = [];
  for (let index = 14; index < draws.length; index += 1) {
    const draw = draws[index];
    if (draw.date < from || draw.date > to) continue;
    const targets = hot14Targets(draws.slice(0, index));
    const makeDay = (offset) => {
      const compared = byDate.get(addDays(draw.date, offset));
      const matched = compared ? targets.filter((number) => compared.numbers.has(number)) : [];
      return { date: addDays(draw.date, offset), available: Boolean(compared), matched, hit: matched.length > 0, baseline: compared ? hitBaseline(compared.numbers.size) : 0 };
    };
    const baselines=[1,2,3].map(horizon=>{
      const days=Array.from({length:horizon},(_,offset)=>byDate.get(addDays(draw.date,offset)));
      return days.every(Boolean) ? hitBaseline(new Set(days.flatMap(day=>[...day.numbers])).size) : null;
    });
    rows.push({ date: draw.date, targets, baselines, day1: makeDay(0), day2: makeDay(1), day3: makeDay(2) });
  }
  const latest = draws.at(-1);
  const future = latest && draws.length >= 14 ? {
    date: addDays(latest.date, 1),
    sourceDate: latest.date,
    targets: hot14Targets(draws),
    history: 14,
  } : null;
  return {
    meta: {
      from,
      to,
      method: 'Tần suất 14 kỳ',
      version: 'hot14-v2',
      evaluation: 'historical-replay',
      inference: 'Bootstrap khối 7 ngày; hiệu chỉnh đồng thời 3 khung; tối thiểu 100 kỳ trước khi xem là ứng viên. Không phải bằng chứng forward-test.',
      description: 'Trước ngày D, đếm 2 số cuối xuất hiện trong đúng 14 kỳ D-14 đến D-1; chọn 2 số có tần suất cao nhất. Khi bằng nhau, ưu tiên số nhỏ hơn để quy tắc cố định và tái lập được.',
      policy: 'Replay: mỗi hàng chỉ dùng dữ liệu trước ngày D. Kết quả D/D+1/D+2 chỉ dùng để chấm; không coi replay là bằng chứng đã phát số trước giờ quay.',
    },
    summary: buildSummary(rows),
    future,
    rows: rows.reverse(),
  };
}
