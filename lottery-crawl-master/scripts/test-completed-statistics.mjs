import assert from 'node:assert/strict';
import {config} from 'dotenv';
import pg from 'pg';
import {statisticBounds} from '../src/member-statistic-periods.mjs';
import {buildVipResultPayload} from '../src/vip-result-history.mjs';
config();
const url=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('Local DB required');
const schema=`completed_stats_${process.pid}_${Date.now()}`;
const admin=new pg.Client({connectionString:url.toString()});let db;
await admin.connect();
try{
 await admin.query('CREATE SCHEMA '+schema);
 db=new pg.Client({connectionString:url.toString(),options:'-c search_path='+schema});await db.connect();
 await db.query('CREATE TABLE lottery_prizes(draw_date date,numbers text[])');
 const {today,latest}=(await db.query("SELECT (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS today,((NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date-1)::text AS latest")).rows[0];
 await db.query('INSERT INTO lottery_prizes VALUES($1,$2),($3,ARRAY[\'99\'])',[latest,['12','34','56',...Array(24).fill('78')],today]);
 for(const [days,months,key] of [[3,0,'3d'],[7,0,'7d'],[0,1,'1m'],[0,3,'3m'],[0,6,'6m'],[0,12,'12m']]){
  const bounds=await statisticBounds(db,{stats_days:days,stats_months:months},key);
  const expected=(await db.query("SELECT (CASE WHEN $3::int>0 THEN $1::date-make_interval(months=>$3::int)+INTERVAL '1 day' ELSE $1::date-($2::int-1) END)::date::text AS date",[latest,days,months])).rows[0].date;
  assert.equal(bounds.to,latest);assert.equal(bounds.from,expected);
 }
 const payload=buildVipResultPayload({target_date:latest,number_size:2,window_size:2,payload:{items:[{targets:['12','34','56','99'],formula:'Fixture'}]}},new Map([[latest,['12','34','56',...Array(24).fill('78')]],[today,['99']]]));
 assert.equal(payload.matchedCount,3);assert.equal(payload.byDay[0].available,true);assert.equal(payload.byDay[1].available,false);assert.equal(payload.byDay[1].hits,0);
 const miss=buildVipResultPayload({target_date:latest,number_size:2,window_size:1,payload:{recommendation:{targets:['01','02']}}},new Map([[latest,Array(27).fill('33')]]));
 assert.equal(miss.byDay[0].available,true);assert.equal(miss.matchedCount,0);
 console.log('PASS: all six periods anchor on complete results; partial days excluded; three hits and genuine misses preserved.');
}finally{if(db)await db.end();await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();}
