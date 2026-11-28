import pool from './db.mjs';
import { summarizeStatistics } from './controllers/membership-statistics.mjs';

export async function refreshVipPlanRankings() {
  await pool.query(`CREATE TABLE IF NOT EXISTS vip_plan_rankings (number_size integer NOT NULL,window_size integer NOT NULL,payload jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT NOW(),PRIMARY KEY(number_size,window_size))`);
  const bounds=(await pool.query(`SELECT (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS to`)).rows[0];
  for (const digits of [2,3]) for (const window of [1,2,3]) {
      const plans = await pool.query(`SELECT id,name,stats_days,stats_months,
        ((NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - CASE WHEN stats_months>0 THEN make_interval(months=>stats_months) ELSE make_interval(days=>stats_days) END + INTERVAL '1 day')::date::text AS from_date
        FROM membership_plans WHERE status='active' AND plan_key IS NOT NULL`);
      if (plans.rows.length) {
        const earliestPlan = plans.rows.map(p=>p.from_date).sort()[0];
        const [allPrizes, allSnapshots] = await Promise.all([
          pool.query('SELECT draw_date::text AS date,prize_code,numbers FROM lottery_prizes WHERE draw_date BETWEEN $1 AND $2',[earliestPlan,bounds.to]),
          pool.query('SELECT target_date::text AS date,vip_mode,payload FROM vip_strategy_snapshots WHERE number_size=$1 AND window_size=$2 AND target_date BETWEEN $3 AND $4',[digits,window,earliestPlan,bounds.to])
        ]);
        const ranked = plans.rows.map(plan=>{
          const summary = summarizeStatistics(allSnapshots.rows.filter(r=>r.date>=plan.from_date),allPrizes.rows.filter(r=>r.date>=plan.from_date),digits);
          const rows = summary.methods.filter(r=>r.method==='Ưu tiên' && r.picks===2);
          const samples = rows.reduce((n,r)=>n+r.samples,0), wins = rows.reduce((n,r)=>n+r.wins,0);
          return {id:Number(plan.id),name:plan.name,from:plan.from_date,to:bounds.to,samples,wins,winrate:samples ? Math.round(wins*1000/samples)/10 : null};
        }).filter(r=>r.samples>=5).sort((a,b)=>b.winrate-a.winrate || b.samples-a.samples);
        await pool.query(`INSERT INTO vip_plan_rankings(number_size,window_size,payload,updated_at) VALUES($1,$2,$3,NOW()) ON CONFLICT(number_size,window_size) DO UPDATE SET payload=EXCLUDED.payload,updated_at=NOW()`,[digits,window,JSON.stringify({leader:ranked[0] || null,rankings:ranked})]);
      }
  }
}

export async function readVipPlanLeader(digits,window) {
  try {
    const result=await pool.query('SELECT payload,updated_at FROM vip_plan_rankings WHERE number_size=$1 AND window_size=$2',[digits,window]);
    const row=result.rows[0];
    return row?.payload?.leader ? {...row.payload.leader,updatedAt:row.updated_at} : null;
  } catch(error) { if(error.code==='42P01') return null; throw error; }
}
