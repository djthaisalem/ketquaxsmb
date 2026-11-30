const periods = [
  {key:'3d',label:'3 ngày',days:3,months:0},
  {key:'7d',label:'7 ngày',days:7,months:0},
  {key:'1m',label:'1 tháng',days:0,months:1},
  {key:'3m',label:'3 tháng',days:0,months:3},
  {key:'6m',label:'6 tháng',days:0,months:6},
  {key:'12m',label:'1 năm',days:0,months:12},
];
export function statisticPeriods(member) {
  const months=Number(member.stats_months)||0,days=Number(member.stats_days)||0;
  return periods.filter(period=>period.months ? months>=period.months : months>0 || days>=period.days);
}
export async function statisticBounds(client,member,key) {
  const allowed=statisticPeriods(member);
  const selected=key===undefined ? allowed.at(-1) : allowed.find(period=>period.key===key);
  if(!selected) { const error=new Error('Khung thống kê vượt quyền gói hoặc không hợp lệ.');error.status=403;throw error; }
  const bounds=(await client.query(`WITH complete AS (
    SELECT draw_date FROM lottery_prizes
    WHERE draw_date <= (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
    GROUP BY draw_date HAVING SUM(cardinality(numbers))=27
  ), anchor AS (SELECT MAX(draw_date) AS latest FROM complete), dates AS (
    SELECT latest,COALESCE(latest,(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS end_date FROM anchor
  ) SELECT (CASE WHEN $2::integer>0 THEN end_date-make_interval(months=>$2::integer)+INTERVAL '1 day'
    ELSE end_date-($1::integer-1) END)::date::text AS from,
    end_date::text AS to,latest::text AS data_through FROM dates`,[selected.days,selected.months])).rows[0];
  return {...bounds,...selected};
}

export async function vipHistoryBounds(client, member, key, from, to) {
  const allowed = await statisticBounds(client, member, key);
  const valid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  const start = from === undefined ? allowed.from : from;
  const end = to === undefined ? allowed.to : to;
  if (!valid(start) || !valid(end) || start > end) {
    throw Object.assign(new Error('Khoảng ngày không hợp lệ. Từ ngày phải trước hoặc bằng đến ngày.'), { status: 400 });
  }
  if (start < allowed.from || end > allowed.to) {
    throw Object.assign(new Error('Khoảng ngày vượt khung thống kê đang chọn hoặc quyền xem của gói.'), { status: 403 });
  }
  return { from: start, to: end, min: allowed.from, max: allowed.to };
}
