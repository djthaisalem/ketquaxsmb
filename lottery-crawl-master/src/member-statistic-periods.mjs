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
  const bounds=(await client.query(`SELECT (CASE WHEN $2::integer>0 THEN
    (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date-make_interval(months=>$2::integer)+INTERVAL '1 day'
    ELSE (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date-($1::integer-1) END)::date::text AS from,
    (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS to`,[selected.days,selected.months])).rows[0];
  return {...bounds,...selected};
}
