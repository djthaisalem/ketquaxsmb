import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {buildVipShowcase,vipShowcaseHighlight} from '../src/controllers/homepage-vip-showcase.mjs';
const pairs=[['11','12'],['21','22'],['31','32'],['41','42'],['51','52'],['61','62']];
const items=pairs.map((targets,i)=>({rule:'Method '+i,formula:'Ghép GĐB + G4 '+i,targets}));
const snapshots=[],prizes=[];
for(let i=0;i<8;i++){
 const date=new Date(Date.parse('2026-11-21T00:00:00Z')+i*86400000).toISOString().slice(0,10);
 prizes.push({date,prize_code:'db',numbers:[...pairs.map(p=>'111'+p[0]),...Array(21).fill('99999')]});
 for(const vip_mode of ['vip1','vip2'])snapshots.push({date,vip_mode,window_size:2,payload:{items}});
}
prizes.push({date:'2026-11-29',prize_code:'db',numbers:['11111']},{date:'2026-11-29',prize_code:'g1',numbers:['11121']},{date:'2026-11-29',prize_code:'g2',numbers:['11131','11141']},{date:'2026-11-29',prize_code:'g3',numbers:['11151','11111',...Array(21).fill('99999')]});
for(const date of ['2026-11-29','2026-11-30'])for(const vip_mode of ['vip1','vip2'])snapshots.push({date,vip_mode,window_size:2,payload:{items}});
const plans=[{name:'Week',stats_days:7,stats_months:0,past_from:'2026-11-22',next_from:'2026-11-23'},{name:'Month',stats_days:0,stats_months:1,past_from:'2026-10-29',next_from:'2026-10-30'}];
const input={plans,snapshots,prizes,latestDate:'2026-11-29',nextDate:'2026-11-30'};
const result=buildVipShowcase(input);
assert.equal(result.previous.length,5);
assert.equal(new Set(result.previous.map(r=>[...r.numbers].sort().join('-'))).size,5);
assert.ok(result.previous.every(r=>r.hits>0 && r.samples===8 && r.winrate===100 && r.planName==='Month' && r.status==='Đã về'));
const first=result.previous.find(r=>r.numbers.includes('11'));assert.equal(first.hits,2);assert.deepEqual(first.evidence[0].prizes,['db','g3']);
assert.ok(result.previous.every(r=>r.to==='2026-11-28'),'Historical rank excludes result day to avoid lookahead');
assert.equal(result.upcoming.locked,true);assert.equal(result.upcoming.pending,false);assert.equal(result.upcoming.samples,9);
for(const key of ['numbers','targets','evidence','source'])assert.equal(key in result.upcoming,false,'Future private numbers/source never returned: '+key);
assert.equal(buildVipShowcase({...input,snapshots:snapshots.filter(r=>r.date!=='2026-11-30')}).upcoming.pending,true);
assert.equal(buildVipShowcase({...input,nextDate:'2026-12-01'}).upcoming.pending,true);
assert.equal(buildVipShowcase({...input,plans:[]}).previous.length,0);
console.log('PASS: top five distinct actual winners, hit/prize evidence, all plan windows, no lookahead, missing forecasts and server-side VIP redaction.');

let Component;
vm.runInNewContext(readFileSync(new URL('../../lottery-frontend-master/public/prediction-showcase.js',import.meta.url),'utf8'),{HTMLElement:class{},document:{getElementById:()=>null},customElements:{get:()=>null,define:(_name,value)=>{Component=value;}}});
const element=new Component();
element.render({...result,previous:result.previous.map((r,i)=>i? r:{...r,source:'<img src=x onerror=1>'})});
assert.ok(element.innerHTML.includes('Đã về'));
assert.ok(element.innerHTML.includes('Khóa VIP'));
assert.ok(element.innerHTML.includes('•• · ••'));
assert.ok(element.innerHTML.includes('&lt;img'));
assert.ok(!element.innerHTML.includes('<img src=x'));
console.log('PASS: public cards render winner/locked labels and escape stored descriptions.');

const unlocked=buildVipShowcase({...input,includeUpcoming:true});
assert.equal(unlocked.upcoming.locked,false);assert.equal(unlocked.upcoming.numbers.length,2);assert.ok(unlocked.upcoming.source);
element.render(unlocked);assert.ok(element.innerHTML.includes('Đề xuất VIP'));assert.ok(!element.innerHTML.includes('•• · ••'));
console.log('PASS: authorized member response and unlocked card rendering');

const aligned={date:'2026-11-30',previous:[{date:'2026-11-30',winrate:71.43,wins:5,samples:7,numbers:['60','27']}],upcoming:{date:'2026-12-01',winrate:85.71,wins:6,samples:7,locked:true,pending:false},bestPerformance:{rate:100}};
assert.equal(vipShowcaseHighlight(aligned).winrate,85.71,'Raw 100 percent frequency cannot override VIP score');
assert.equal(vipShowcaseHighlight(aligned).kind,'upcoming');
assert.equal(vipShowcaseHighlight(aligned).numbers,undefined,'Public highlight does not disclose locked pair');
assert.equal(vipShowcaseHighlight({...aligned,upcoming:{pending:true}}).winrate,71.43,'Pending next forecast uses actual displayed historical card');
assert.equal(vipShowcaseHighlight({previous:[],upcoming:{pending:true}}),null);
assert.equal(result.highlight.winrate,unlocked.highlight.winrate,'Public and member highlight rate agree');
const cardRates=[...result.previous.map(r=>r.winrate),result.upcoming.winrate];assert(cardRates.includes(result.highlight.winrate),'Highlight always corresponds to a displayed VIP card');
console.log('PASS: common VIP highlight source, pending handling and public privacy');
