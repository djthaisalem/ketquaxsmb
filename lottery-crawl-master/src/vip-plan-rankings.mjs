import pool from './db.mjs';
import { summarizeStatistics } from './controllers/membership-statistics.mjs';

const refreshes = new WeakMap();
export function refreshVipPlanRankings(client = pool) {
  if (!refreshes.has(client)) {
    const job = calculateVipPlanRankings(client).finally(() => refreshes.delete(client));
    refreshes.set(client, job);
  }
  return refreshes.get(client);
}

async function calculateVipPlanRankings(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS vip_plan_rankings (number_size integer NOT NULL,window_size integer NOT NULL,payload jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT NOW(),PRIMARY KEY(number_size,window_size))`);
  const bounds=(await client.query(`SELECT (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS to, clock_timestamp() AS started_at,
    (SELECT MAX(draw_date)::text FROM (SELECT draw_date FROM lottery_prizes WHERE draw_date <= (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date GROUP BY draw_date HAVING SUM(cardinality(numbers))=27) complete) AS data_through`)).rows[0];
  for (const digits of [2,3]) for (const window of [1,2,3]) {
      const plans = await client.query(`SELECT id,name,stats_days,stats_months,
        ($1::date - CASE WHEN stats_months>0 THEN make_interval(months=>stats_months) ELSE make_interval(days=>stats_days) END + INTERVAL '1 day')::date::text AS from_date
        FROM membership_plans WHERE status='active' AND plan_key IS NOT NULL`,[bounds.data_through || bounds.to]);
      let ranked = [];
      if (plans.rows.length) {
        const earliestPlan = plans.rows.map(p=>p.from_date).sort()[0];
        const [allPrizes, allSnapshots] = await Promise.all([
          client.query('SELECT draw_date::text AS date,prize_code,numbers FROM lottery_prizes WHERE draw_date BETWEEN $1 AND $2',[earliestPlan,bounds.to]),
          client.query('SELECT target_date::text AS date,vip_mode,payload FROM vip_strategy_snapshots WHERE number_size=$1 AND window_size=$2 AND target_date BETWEEN $3 AND $4',[digits,window,earliestPlan,bounds.to])
        ]);
        ranked = plans.rows.map(plan=>{
          const summary = summarizeStatistics(allSnapshots.rows.filter(r=>r.date>=plan.from_date),allPrizes.rows.filter(r=>r.date>=plan.from_date),digits);
          const rows = summary.methods.filter(r=>r.method==='Ưu tiên' && r.picks===2);
          const samples = rows.reduce((n,r)=>n+r.samples,0), wins = rows.reduce((n,r)=>n+r.wins,0);
          return {id:Number(plan.id),name:plan.name,from:plan.from_date,to:bounds.data_through || bounds.to,samples,wins,winrate:samples ? Math.round(wins*1000/samples)/10 : null};
        }).filter(r=>r.samples>=5).sort((a,b)=>b.winrate-a.winrate || b.samples-a.samples);
      }
      await client.query(`INSERT INTO vip_plan_rankings(number_size,window_size,payload,updated_at) VALUES($1,$2,$3,$4) ON CONFLICT(number_size,window_size) DO UPDATE SET payload=EXCLUDED.payload,updated_at=EXCLUDED.updated_at`,[digits,window,JSON.stringify({leader:ranked[0] || null,rankings:ranked,computedFor:bounds.to,version:2}),bounds.started_at]);
  }
}

export async function readVipPlanLeader(digits, window, client = pool) {
  const read = () => client.query(`SELECT payload,updated_at,
    ((payload->>'version') IS DISTINCT FROM '2' OR (payload->>'computedFor') IS DISTINCT FROM (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text
      OR GREATEST((SELECT MAX(updated_at) FROM lottery_draws),
        (SELECT MAX(generated_at) FROM vip_strategy_snapshots),
        (SELECT MAX(updated_at) FROM membership_plans)) > updated_at) AS stale
    FROM vip_plan_rankings WHERE number_size=$1 AND window_size=$2`, [digits,window]);
  let row;
  try { row=(await read()).rows[0]; }
  catch(error) { if(error.code!=='42P01') throw error; }
  if (!row || row.stale) {
    await refreshVipPlanRankings(client);
    row=(await read()).rows[0];
  }
  return row?.payload?.leader ? {...row.payload.leader,updatedAt:row.updated_at} : null;
}
