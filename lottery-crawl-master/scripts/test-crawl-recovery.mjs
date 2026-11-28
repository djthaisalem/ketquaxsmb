import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/controllers/crawl.controller.mjs', import.meta.url), 'utf8')
  .replace(/^import .*;\r?\n/gm, '').replaceAll('export ', '');
const connectionError = new Error('ECONNREFUSED');
let calls = 0;
let releases = 0;
const context = vm.createContext({
  pool: { connect: async () => {
    calls += 1;
    if (calls === 1) throw connectionError;
    return { release: () => { releases += 1; } };
  } },
  crawlDates: async () => ({ successfulDays: 1 }),
  todayVietnam: () => '2026-11-22',
});
vm.runInContext(source, context);
await assert.rejects(context.runCrawl(), error => error === connectionError);
assert.equal(context.isCrawlRunning(), false);
assert.equal((await context.runCrawl()).successfulDays, 1);
assert.equal(releases, 1);
assert.equal(context.isCrawlRunning(), false);
context.crawlDates = async () => { throw new Error('Source unavailable'); };
await assert.rejects(context.runCrawl(), /Source unavailable/);
assert.equal(context.isCrawlRunning(), false);
assert.equal(releases, 2);
let finish;
context.crawlDates = () => new Promise(resolve => { finish = resolve; });
const first = context.runCrawl();
await Promise.resolve();
assert.equal(context.isCrawlRunning(), true);
await assert.rejects(context.runCrawl(), /crawl/);
finish({ successfulDays: 1 });
await first;
assert.equal(context.isCrawlRunning(), false);
assert.equal(releases, 3);
console.log('PASS: DB connection failure releases crawl flag, retries succeed, crawl errors release client, concurrent crawl stays blocked.');
