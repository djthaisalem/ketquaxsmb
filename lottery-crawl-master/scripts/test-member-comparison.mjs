import assert from 'node:assert/strict';
import {summarizeStatistics,comparisonScore} from '../src/controllers/membership-statistics.mjs';
const prizes=['2026-01-01','2026-01-02','2026-01-03'].map(date=>({date,numbers:['12',...Array(26).fill('34')]}));
const snapshots=[['2026-01-03','99'],['2026-01-01','12'],['2026-01-02','99']].map(([date,number])=>({date,vip_mode:'vip1',payload:{items:[{rule:'Fixture',targets:[number,'88']}]}}));
const row=summarizeStatistics(snapshots,prizes).methods.find(row=>row.method==='Fixture'&&row.picks===1);
assert.equal(row.wins,1);assert.equal(row.samples,3);assert.equal(row.missStreak,2);assert.equal(row.maxMissStreak,2);assert.equal(row.lastDate,'2026-01-03');assert.equal(row.comparisonEligible,false);
assert.ok(comparisonScore(1,1)<comparisonScore(70,100));
assert.equal(summarizeStatistics(snapshots,prizes.slice(0,2)).methods.find(row=>row.picks===1).missStreak,1);
console.log('PASS: chronological miss streaks, small-sample ranking and missing-result exclusion.');
