import assert from 'node:assert/strict';
import {summarizeLotoHighlights,bestDailyPerformance} from '../src/controllers/homepage-highlights.mjs';
const rows=[{date:'2026-11-25',numbers:['001','001',...Array(25).fill('112')]},
 {date:'2026-11-27',numbers:['001','001','001',...Array(24).fill('199')]},
 {date:'2026-11-26',numbers:['001']}];
const report=summarizeLotoHighlights(rows);
assert.equal(report.highlight.rate,100);
assert.equal(report.highlight.hitDays,2);
assert.equal(report.highlight.days,7);
assert.equal(report.latestDate,'2026-11-27');
assert.equal(report.repeated.find(row=>row.number==='01').hits,3);
const week=report.periods[0];
assert.equal(week.drawDays,2);assert.equal(week.missingDays,5);
assert.equal(week.top.find(row=>row.number==='01').occurrences,5);
assert.equal(week.top.find(row=>row.number==='01').hitDays,2);
assert.equal(week.top.find(row=>row.number==='01').rate,100);
assert.equal(report.pairs.find(row=>row.numbers.join('-')==='01-12').hitDays,1);
assert.equal(report.pairs.find(row=>row.numbers.join('-')==='01-12').rate,50);
assert.deepEqual(summarizeLotoHighlights([]).periods,[]);
console.log('PASS: highlights distinguish repeated hits, unique draw rates, pair rates and incomplete/missing draws.');

const fixture=[];
for(let i=0;i<8;i++){
 const date=new Date(Date.parse('2026-11-23T00:00:00Z')+i*86400000).toISOString().slice(0,10);
 fixture.push({date,prize_code:'db',numbers:[i%2?'122':'111']});
 const others=Array(26).fill('3'+String(i+1).padStart(2,'0'));
 if(i===7)others[0]='111';
 fixture.push({date,prize_code:'g1',numbers:others});
}
fixture.push({date:'2026-12-01',prize_code:'db',numbers:['999']});
const best=bestDailyPerformance(fixture);
assert.deepEqual(best.numbers,['11','22']);
assert.equal(best.rate,100);assert.equal(best.hitDays,8);assert.equal(best.drawDays,8);
assert.equal(best.days,30);assert.equal(best.to,'2026-11-30');
assert.equal(best.prizeCode,'all');assert.equal(best.prizeLabel,'Toàn bộ giải');
assert.match(best.rule,/không phải xiên/);
assert.equal(bestDailyPerformance(fixture.slice(0,8)),null);
assert.equal(bestDailyPerformance([]),null);
assert.ok(best.numbers.every(n=>fixture.filter(r=>r.date===best.to).some(r=>r.numbers.some(v=>v.slice(-2)===n))));
console.log('PASS: best daily number/pair, exact hit rule, sample count, prize/window labels, minimum sample and incomplete-date exclusion.');
