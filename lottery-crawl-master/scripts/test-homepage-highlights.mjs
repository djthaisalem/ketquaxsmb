import assert from 'node:assert/strict';
import {summarizeLotoHighlights} from '../src/controllers/homepage-highlights.mjs';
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
