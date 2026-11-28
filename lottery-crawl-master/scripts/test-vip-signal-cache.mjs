import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/controllers/dashboard.controller.mjs', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(source.slice(source.indexOf('const bacNhoRules ='), source.indexOf('function homepageForecastRows')), context);
vm.runInContext(source.slice(source.indexOf('function cacheSignals('), source.indexOf('export async function refreshVipStrategySnapshots')), context);
const compare = vm.runInContext(`(() => {
  const draws = Array.from({ length: 180 }, (_, index) => {
    const prizes = Object.fromEntries(['db', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7'].map((key, group) => [key,
      Array.from({ length: group === 7 ? 4 : 3 }, (_, offset) => String((index * 137 + group * 719 + offset * 101) % 100000).padStart(group === 7 ? 2 : 5, '0').slice(group === 7 ? -2 : -5))]));
    const values = Object.values(prizes).flat();
    return { prizes, numbers: values.map(number => number.slice(-2)), threeNumbers: values.filter(number => number.length >= 3).map(number => number.slice(-3)) };
  });
  return () => {
    const original = [['Bạc nhớ D+1', fixedSignals], ['Bóng âm – dương', bongSignals], ['Ghép giải bảy', g7Signals], ['Ghép GĐB – G4 – G5', specialSignals]];
    const cached = original.map(([group, derive]) => [group, cacheSignals(derive)]);
    const original3 = original.map(([group, derive]) => [group, threeDigitSignals(derive)]);
    const cached3 = cached.map(([group, derive]) => [group, cacheSignals(threeDigitSignals(derive))]);
    const results = [];
    for (const index of [89, 179]) {
      for (const window of [1, 2, 3]) {
        for (const [before, after, key] of [[original, cached, 'numbers'], [original3, cached3, 'threeNumbers']]) {
          results.push([
            JSON.stringify(buildStrategyReport(draws, index, before, key, window, 0)),
            JSON.stringify(buildStrategyReport(draws, index, after, key, window, 0)),
          ]);
        }
      }
    }
    return results;
  };
})()`, context);
const started = Date.now();
const results = compare();
for (const [before, after] of results) assert.equal(after, before);
console.log(`PASS: ${results.length} full strategy reports match exactly (${Date.now() - started} ms).`);
