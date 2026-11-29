import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const base = 'http://127.0.0.1:4000/api/lottery';
let checks = 0;
const cookieFile = new URL('../../.runtime/member-history-device.txt', import.meta.url);
let deviceCookie = await readFile(cookieFile, 'utf8').catch(() => '');
const check = (condition, message) => { assert.ok(condition, message); checks++; };
const shift = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
for (const username of ['test3ngay','test1tuan','test1thang','test3thang','test6thang','test1nam']) {
  const login = await fetch(base+'/member/login', {method:'POST',headers:{'Content-Type':'application/json',Cookie:deviceCookie},body:JSON.stringify({username,password:process.env.TEST_MEMBER_PASSWORD || 'Allin@8888'})});
  check(login.ok, username+': login');
  const {token} = await login.json();
  if (login.headers.get('set-cookie')) { deviceCookie=login.headers.get('set-cookie').split(';')[0]; await writeFile(cookieFile,deviceCookie,{mode:0o600}); }
  const request = async params => {
    const response = await fetch(base+'/member/vip-history?'+new URLSearchParams(params), {headers:{Authorization:'Bearer '+token,Cookie:deviceCookie}});
    return {status:response.status,body:await response.json()};
  };
  const normal = await request({numberSize:'2',window:'2'});
  check(normal.status===200 && normal.body.bounds, username+': default bounds');
  const {min,max} = normal.body.bounds;
  for (const numberSize of ['2','3']) for (const window of ['1','2','3']) {
    const result = await request({numberSize,window,from:min,to:min});
    check(result.status===200 && result.body.numberSize===Number(numberSize) && result.body.window===Number(window), username+': filter combination');
    check(result.body.bounds.from===min && result.body.bounds.to===min && result.body.days.every(day=>day.date===min), username+': exact target day');
  }
  check((await request({from:shift(min,-1),to:max})).status===403,username+': older than plan forbidden');
  check((await request({from:min,to:shift(max,1)})).status===403,username+': future forbidden');
  check((await request({from:max,to:min})).status===400,username+': reversed range forbidden');
  check((await request({from:'2026-02-30',to:max})).status===400,username+': impossible date forbidden');
  check((await request({period:'invalid'})).status===403,username+': invalid period forbidden');
}
console.log(`PASS: ${checks} live local HTTP checks across all six test packages, date limits and all 1/2/3-day, 2/3-digit combinations.`);
