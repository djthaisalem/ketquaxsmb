import {provisionTestMemberships} from '../src/test-memberships.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';

const configured = config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const localUrl = new URL(configured.parsed?.DATABASE_URL || process.env.DATABASE_URL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(localUrl.hostname)) throw new Error('Tests require the local database.');
const schema = 'payment_security_test_' + randomBytes(8).toString('hex');
const admin = new pg.Client({ connectionString: localUrl.toString() });
const testUrl = new URL(localUrl);
testUrl.searchParams.set('options', '-c search_path=' + schema);
const db = new pg.Pool({ connectionString: testUrl.toString(), max: 8 });
let child;
let createdSchema = false;
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks += 1; };

try {
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  createdSchema = true;
  for (const name of ['001_create_lottery_results', '002_create_homepage_forecasts', '005_vip_strategy_snapshots', '010_vip_result_history', '003_create_cms', '004_member_accounts', '007_payment_requests', '008_payment_transaction_codes', '009_payment_drafts']) {
    await db.query(await readFile(new URL('../sql/' + name + '.sql', import.meta.url), 'utf8'));
  }
  const plan = (await db.query("INSERT INTO membership_plans(name,price,duration_days) VALUES ('Security test paid',123000,30) RETURNING id")).rows[0].id;
  const freePlan = (await db.query("SELECT id FROM membership_plans WHERE price=0 LIMIT 1")).rows[0].id;
  const legacy = (await db.query("INSERT INTO cms_users(username,membership_plan_id) VALUES ('legacy_paid',$1),('legacy_grant',$1),('legacy_expired',$1) RETURNING id,username", [plan])).rows;
  const legacyIds = Object.fromEntries(legacy.map(user => [user.username, user.id]));
  await db.query(`INSERT INTO payment_requests(member_id,plan_id,payment_method,amount,status,updated_at)
    VALUES ($1,$3,'vietqr',123000,'approved',NOW()-INTERVAL '10 days'),
           ($2,$3,'vietqr',123000,'approved',NOW()-INTERVAL '60 days')`, [legacyIds.legacy_paid, legacyIds.legacy_expired, plan]);
  await db.query('UPDATE cms_users SET pending_membership_plan_id=$1 WHERE id=$2',[plan,legacyIds.legacy_grant]);
  const migration = await readFile(new URL('../sql/012_payment_security.sql', import.meta.url), 'utf8');
  await db.query(migration);
  check((await db.query('SELECT pending_membership_plan_id FROM cms_users WHERE id=$1',[legacyIds.legacy_grant])).rows[0].pending_membership_plan_id===null,'Legacy draft-only pointer repaired');
  const initialExpiry = (await db.query('SELECT username,membership_expires_at FROM cms_users WHERE id=ANY($1::bigint[]) ORDER BY id', [Object.values(legacyIds)])).rows;
  check(initialExpiry.find(user => user.username === 'legacy_paid').membership_expires_at > new Date(), 'Legacy paid term restored');
  check(initialExpiry.find(user => user.username === 'legacy_grant').membership_expires_at > new Date(), 'Admin grant starts at migration');
  check(initialExpiry.find(user => user.username === 'legacy_expired').membership_expires_at < new Date(), 'Expired legacy paid term remains expired');
  await db.query(migration);
  assert.deepEqual((await db.query('SELECT username,membership_expires_at FROM cms_users WHERE id=ANY($1::bigint[]) ORDER BY id', [Object.values(legacyIds)])).rows, initialExpiry);
  checks += 1;
  await db.query(await readFile(new URL('../sql/013_vip_packages.sql', import.meta.url), 'utf8'));
  await db.query(await readFile(new URL('../sql/014_vip_package_entitlements.sql', import.meta.url), 'utf8'));
  await db.query(await readFile(new URL('../sql/015_test_memberships.sql', import.meta.url), 'utf8'));
  await db.query(await readFile(new URL('../sql/016_member_identity.sql', import.meta.url), 'utf8'));
  await db.query(await readFile(new URL('../sql/018_plan_discounts.sql', import.meta.url), 'utf8'));
  await db.query(await readFile(new URL('../sql/019_member_devices.sql', import.meta.url), 'utf8'));
 await db.query(await readFile(new URL('../sql/020_purchase_renewals.sql',import.meta.url),'utf8'));
 await db.query(await readFile(new URL('../sql/022_trial_week_access.sql',import.meta.url),'utf8'));
  await db.query(`INSERT INTO api_settings(setting_key,setting_value) VALUES ('payment_gateways',$1)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value`, [JSON.stringify({vietqr:{enabled:true,bankCode:'VCB',accountNumber:'123456789',accountName:'TEST RECEIVER'},momo:{enabled:true}})]);

  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const adminPassword = randomBytes(24).toString('hex');
  const preload = `import { createRequire } from 'node:module';
    const require = createRequire(${JSON.stringify(new URL('../package.json', import.meta.url).href)});
    const pg = require('pg');
    const Pool = pg.Pool;
    pg.Pool = class extends Pool { constructor(options) { super({...options, max: 1}); } };
    const {default:axios}=await import(${JSON.stringify(new URL('../node_modules/axios/index.js',import.meta.url).href)});
    axios.post=async(url,body)=>{
      if(!url.startsWith('https://api.telegram.org/bot'))throw new Error('Unexpected external request in test');
      console.log('TGTEST '+JSON.stringify(body));
      return {data:{ok:true}};
    };`;
  child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload), 'index.mjs'], {
    cwd: new URL('..', import.meta.url), windowsHide: true, stdio: ['ignore','pipe','pipe'],
    env: {...process.env,DATABASE_URL:testUrl.toString(),ADMIN_USERNAME:'payment-test-admin',ADMIN_PASSWORD:adminPassword,
      DISABLE_DAILY_SCHEDULE:'true',PORT:String(port),HOST:'127.0.0.1',TELEGRAM_BOT_TOKEN:'123456:TEST_ONLY_NEVER_SEND',TELEGRAM_CHAT_ID:'-1000000000000'},
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  for (let attempt=0; attempt<600 && !output.includes('Server is listening'); attempt+=1) {
    if (child.exitCode !== null) throw new Error(output);
    await new Promise(resolve => setTimeout(resolve,100));
  }
  check(output.includes('Server is listening'), 'HTTP server ready');
  let browserCookie='';
  const cookiesByToken=new Map();
  async function request(method, route, body, token, deviceCookie, clientIp) {
    let cookie=deviceCookie === undefined ? cookiesByToken.get(token) || browserCookie : deviceCookie;
    const response = await fetch(`http://127.0.0.1:${port}/api${route}`, {
      method, headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(cookie?{Cookie:cookie}:{}),...(clientIp?{'X-Forwarded-For':clientIp}:{})},
      ...(body === undefined ? {} : {body:JSON.stringify(body)}),
    });
    const setCookie=response.headers.get('set-cookie');
    if(setCookie){cookie=setCookie.split(';')[0];if(deviceCookie===undefined)browserCookie=cookie;}
    const data=await response.json();
    if(data.token)cookiesByToken.set(data.token,cookie);
    return {status:response.status,body:data,cookie};
  }
  const adminLogin = await request('POST','/admin/login',{username:'payment-test-admin',password:adminPassword});
  check(adminLogin.status===200,'Admin authentication');
  const adminToken = adminLogin.body.token;
  async function register(username) {
    const result = await request('POST','/lottery/member/register',{identity:username+'@example.invalid',password:'PaymentTest123!'});
    assert.equal(result.status,201,JSON.stringify(result.body));
    return {id:result.body.member.id,token:result.body.token};
  }
  for (const body of [
    {username:['badname'],email:'bad@example.invalid',password:'PaymentTest123!'},
    {username:'badname',email:{},password:'PaymentTest123!'},
    {username:'badname',email:'bad@example.invalid',password:'A1!'+'x'.repeat(129)}
  ]) check((await request('POST','/lottery/member/register',body)).status===400,'Malformed registration rejected');
  const phoneUser=await request('POST','/lottery/member/register',{identity:'+84 912 345 678',password:'PaymentTest123!',role:'admin'});
  check(phoneUser.status===201 && phoneUser.body.member.username==='0912345678' && phoneUser.body.member.role==='member','Phone identity normalized; role ignored');
  check((await request('POST','/lottery/member/register',{identity:'0912345678',password:'PaymentTest123!'})).status===409,'Duplicate phone blocked');
  check((await request('POST','/lottery/member/login',{username:'+84912345678',password:'PaymentTest123!'})).status===200,'International phone login');
  const alice=await register('payment_alice');
  check((await request('POST','/lottery/member/register',{identity:'PAYMENT_ALICE@example.invalid',password:'PaymentTest123!'})).status===409,'Email case duplicate blocked');
  check((await request('POST','/lottery/member/login',{username:'payment_alice',password:'PaymentTest123!'})).status===401,'Ordinary username login blocked');

  const bob=await register('payment_bob');
  const create=(member,extra={})=>request('POST','/lottery/member/plan-request',{planId:plan,paymentMethod:'vietqr',...extra},member.token);
  const submit=(member,id)=>request('POST',`/lottery/member/payment-requests/${id}/submit`,{},member.token);
  const review=(id,status='approved',token=adminToken)=>request('PATCH',`/admin/payment-requests/${id}`,{status},token);
  check((await request('POST','/lottery/member/plan-request',{planId:plan,paymentMethod:'vietqr'})).status===401,'Anonymous checkout rejected');
  for (const id of [0,-1,1.5,'1x',{},[],true,'9007199254740992']) {
    check((await create(alice,{planId:id})).status===400,'Invalid plan ID rejected');
  }
  check((await create(alice,{paymentMethod:'constructor'})).status===400,'Inherited payment method rejected');
  const bankSettings={vietqr:{enabled:true,bankCode:'VCB',accountNumber:'123456789',accountName:'TEST RECEIVER',accounts:[{bankCode:'ACB',accountNumber:'987654321',accountName:'SECOND RECEIVER'}]},momo:{enabled:true}};
  const saveBanks=settings=>request('PUT','/admin/payments',{settings},adminToken);
  check((await saveBanks(bankSettings)).status===200,'CMS accepts multiple bank accounts');
  const bankRead=await request('GET','/admin/payments',undefined,adminToken);
  check(bankRead.body.settings.vietqr.accounts.length===1,'Additional account persists in CMS');
  check((await saveBanks({...bankSettings,vietqr:{...bankSettings.vietqr,accounts:[{bankCode:'ACB',accountNumber:'bad',accountName:'BAD'}]}})).status===400,'Invalid extra account rejected');
  check((await saveBanks({...bankSettings,vietqr:{...bankSettings.vietqr,accounts:[{bankCode:'VCB',accountNumber:'123456789',accountName:'DUPLICATE'}]}})).status===400,'Duplicate bank account rejected');
  const first=await create(alice,{amount:1,memberId:bob.id,status:'approved',instructions:{bankCode:'FAKE',accountNumber:'111111',accountName:'ATTACKER'}});
  check(first.status===200 && first.body.paymentRequest.amount===123000,'Server price and owner override client fields');
  const order=first.body.paymentRequest;
  check([bankSettings.vietqr,...bankSettings.vietqr.accounts].some(bank=>['bankCode','accountNumber','accountName'].every(key=>bank[key]===order.instructions[key])),'Server selects configured recipient and ignores client bank fields');
  await saveBanks({...bankSettings,vietqr:{enabled:true,bankCode:'TCB',accountNumber:'55555555',accountName:'NEW CMS RECEIVER',accounts:[]}});
  const repeats=await Promise.all(Array.from({length:12},()=>create(alice)));
  check(repeats.every(result=>result.status===200 && result.body.paymentRequest.id===order.id),'Concurrent checkout retries reuse one draft');
  check(repeats.every(result=>result.body.paymentRequest.instructions.accountNumber===order.instructions.accountNumber),'Existing draft recipient remains frozen after CMS bank changes');
  check((await db.query('SELECT COUNT(*)::int AS count FROM payment_requests WHERE member_id=$1',[alice.id])).rows[0].count===1,'Only one draft stored');
  check((await review(order.id,'approved',alice.token)).status===401,'Member cannot approve payment');
  check((await submit(bob,order.id)).status===404,'Foreign payment submission rejected');
  check((await review(order.id)).status===409,'Draft cannot be approved');
  const submissions=await Promise.all(Array.from({length:8},()=>submit(alice,order.id)));
  check(submissions.every(result=>result.status===200),'Concurrent submissions are idempotent');
  await db.query('UPDATE membership_plans SET price=999000,duration_days=1 WHERE id=$1',[plan]);
  await db.query("UPDATE cms_users SET trial_ends_at=NOW()-INTERVAL '1 day' WHERE id=$1",[alice.id]);
  const races=await Promise.all([review(order.id),submit(alice,order.id),review(order.id),submit(alice,order.id)]);
  check(races.every(result=>result.status===200),'Approval/submission race settles safely');
  let saved=(await db.query('SELECT * FROM payment_requests WHERE id=$1',[order.id])).rows[0];
  check(saved.status==='approved' && saved.amount===123000 && saved.plan_duration_days===30,'Paid amount and term stay frozen');
  check(saved.reviewed_by==='payment-test-admin' && saved.reviewed_at,'Reviewer audit stored');
  const expires=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[alice.id])).rows[0].membership_expires_at;
  check(expires-new Date()>29.9*86400000 && expires-new Date()<30.1*86400000,'Approval grants snapshotted 30-day term');
  await Promise.all(Array.from({length:6},()=>review(order.id)));
  assert.equal((await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[alice.id])).rows[0].membership_expires_at.toISOString(),expires.toISOString());
  checks+=1;
  check((await review(order.id,'rejected')).status===409,'Approved order cannot be reversed through replay');
  const account=await request('GET','/lottery/member/account',undefined,alice.token);
  check(account.body.member.membership_active===true,'Member API reports active paid term');
  await db.query("UPDATE cms_users SET membership_expires_at=NOW()-INTERVAL '1 day' WHERE id=$1",[alice.id]);
  check((await request('GET','/lottery/statistics/vip-strategies',undefined,alice.token)).status===403,'Expired paid VIP rejected by backend');
  await db.query("UPDATE cms_users SET membership_plan_id=$1,membership_expires_at=NOW()+INTERVAL '30 days' WHERE id=$2",[freePlan,alice.id]);
  check((await request('GET','/lottery/statistics/vip-strategies',undefined,alice.token)).status===403,'Free plan cannot unlock paid VIP');
  await db.query('UPDATE membership_plans SET price=123000,duration_days=30 WHERE id=$1',[plan]);
  const second=(await create(alice)).body.paymentRequest;
  const alternative=(await create(alice,{paymentMethod:'momo'})).body.paymentRequest;
  check((await submit(alice,second.id)).status===200,'New request submitted');
  check((await create(alice,{paymentMethod:'momo'})).status===200,'New QR remains available while another payment awaits review');
  check((await submit(alice,alternative.id)).status===200,'Additional purchase may be submitted while another order is pending');
  const prior=(await db.query('SELECT pending_membership_plan_id FROM cms_users WHERE id=$1',[alice.id])).rows[0];
  check(String(prior.pending_membership_plan_id)===String(plan),'Pending plan remains consistent');
  check((await review(second.id,'rejected')).status===200,'Admin rejection works');
  check((await submit(alice,second.id)).status===409,'Rejected payment cannot return to pending');
  check((await submit(alice,alternative.id)).status===200,'Another draft can submit after resolution');
  const decisions=await Promise.all([review(alternative.id),review(alternative.id,'rejected')]);
  check(decisions.filter(result=>result.status===200).length===1 && decisions.filter(result=>result.status===409).length===1,'Conflicting admin decisions settle once');
  saved=(await db.query('SELECT status FROM payment_requests WHERE id=$1',[alternative.id])).rows[0];
  check(['approved','rejected'].includes(saved.status),'Terminal status preserved');

  // Renewals of the same active plan extend its remaining term exactly once.
  await db.query("UPDATE cms_users SET membership_plan_id=$1,membership_expires_at=NOW()+INTERVAL '10 days' WHERE id=$2",[plan,bob.id]);
  const beforeRenew=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[bob.id])).rows[0].membership_expires_at;
  const renewal=(await create(bob)).body.paymentRequest;
  await submit(bob,renewal.id);
  await Promise.all([review(renewal.id),review(renewal.id)]);
  const afterRenew=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[bob.id])).rows[0].membership_expires_at;
  check(afterRenew-beforeRenew===30*86400000,'Concurrent duplicate approval extends term once');
  const adminEdit=await request('PATCH',`/admin/users/${bob.id}`,{role:'member',status:'active',membershipPlanId:plan},adminToken);
  check(adminEdit.status===200,'Existing admin user editor stays compatible');
  assert.equal((await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[bob.id])).rows[0].membership_expires_at.toISOString(),afterRenew.toISOString());
  checks+=1;
  const rollbackOrder=(await create(bob)).body.paymentRequest;
  await submit(bob,rollbackOrder.id);
  const beforeFailure=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[bob.id])).rows[0].membership_expires_at;
  await db.query(`CREATE FUNCTION fail_payment_review() RETURNS trigger AS $$
    BEGIN IF NEW.status='approved' THEN RAISE EXCEPTION 'Simulated payment write failure'; END IF; RETURN NEW; END;
    $$ LANGUAGE plpgsql;
    CREATE TRIGGER fail_payment_review BEFORE UPDATE OF status ON payment_requests
    FOR EACH ROW EXECUTE FUNCTION fail_payment_review()`);
  check((await review(rollbackOrder.id)).status===500,'Simulated storage failure reported');
  assert.equal((await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[bob.id])).rows[0].membership_expires_at.toISOString(),beforeFailure.toISOString());
  checks+=1;
  check((await db.query('SELECT status FROM payment_requests WHERE id=$1',[rollbackOrder.id])).rows[0].status==='pending','Failed approval rolls back order and grant');
  await db.query('DROP TRIGGER fail_payment_review ON payment_requests; DROP FUNCTION fail_payment_review()');
  check((await review(rollbackOrder.id)).status===200,'Approval succeeds after recoverable storage failure');
  check((await db.query("SELECT membership_expires_at<NOW()+INTERVAL '31 days' AS ok FROM cms_users WHERE id=$1",[alice.id])).rows[0].ok,'Unpaid free-plan future expiry cannot be converted into free paid subscription time');
  const grant=await request('POST','/admin/users',{username:'payment_direct_grant',membershipPlanId:plan},adminToken);
  check(grant.status===201 && grant.body.user.membership_expires_at,'Direct admin grant receives finite term');
  const otherSession=await request('POST','/lottery/member/login',{username:'payment_bob@example.invalid',password:'PaymentTest123!'});
  check(otherSession.status===200,'Second member session created');
  const changedPassword=await request('PUT','/lottery/member/password',{currentPassword:'PaymentTest123!',newPassword:'ChangedPayment456!'},otherSession.body.token);
  check(changedPassword.status===200,'Password change succeeds');
  check((await request('GET','/lottery/member/account',undefined,bob.token)).status===401,'Older login remains revoked after password change');
  check((await request('GET','/lottery/member/account',undefined,otherSession.body.token)).status===200,'Password-changing session retained');
  const catalog=await request('GET','/lottery/membership-plans');
  check(catalog.body.plans.length===6,'Six public packages');
  const week=catalog.body.plans.find(p=>p.plan_key==='week');
  const month=catalog.body.plans.find(p=>p.plan_key==='month');
  const quarter=catalog.body.plans.find(p=>p.plan_key==='quarter');
  check(week.price===99000 && week.duration_days===7,'Week package price and term');
  check(month.price===349000 && month.duration_months===1,'Calendar month package');
  check(quarter.duration_months===3 && quarter.purchase_state==='available' && quarter.price===999000 && quarter.stats_months===3 && quarter.vip_history_months===3,'Quarter opens at 999000 with three-month statistics/history');
  const halfYear=catalog.body.plans.find(p=>p.plan_key==='half_year');
  const year=catalog.body.plans.find(p=>p.plan_key==='year');
  check(month.stats_months===1 && halfYear.stats_months===6 && year.stats_months===12,'Month/half-year/year calendar statistics limits');
  check(halfYear.purchase_state==='coming_soon' && year.purchase_state==='coming_soon','Long packages remain coming soon');
  const trialUser=await register('package_trial');
  const fresh=await request('GET','/lottery/member/account',undefined,trialUser.token);
  check(fresh.body.member.trial_available && !fresh.body.member.trial_active,'Registration does not start trial');
  check((await request('GET','/lottery/member/statistics',undefined,trialUser.token)).status===403,'Free account cannot read member statistics');
  const claim=await Promise.all(Array.from({length:5},()=>request('POST','/lottery/member/trial',{},trialUser.token)));
  check(claim.filter(r=>r.status===200).length===1 && claim.filter(r=>r.status===409).length===4,'Concurrent trial claim grants exactly once');
  const trialState=(await db.query('SELECT trial_started_at,trial_ends_at FROM cms_users WHERE id=$1',[trialUser.id])).rows[0];
  check(trialState.trial_ends_at-trialState.trial_started_at===3*86400000,'Trial lasts exactly 72 hours');
  const activeAccount=(await request('GET','/lottery/member/account',undefined,trialUser.token)).body.member;
  check(activeAccount.access==='trial' && activeAccount.stats_days===7,'Trial gets seven-day entitlements within 72 hours');
  const today=(await db.query("SELECT (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text date")).rows[0].date;
  for(let offset=0;offset<9;offset++) {
    await db.query("INSERT INTO lottery_draws(draw_date,source_url) VALUES ($1::date-$2::integer,'test')",[today,offset]);
    await db.query("INSERT INTO lottery_prizes(draw_date,prize_code,numbers) VALUES ($1::date-$2::integer,'db',$3)",[today,offset,['12',...Array(26).fill('34')]]);
    for(const mode of ['vip1','vip2'])for(const size of [2,3])await db.query(`INSERT INTO vip_strategy_snapshots(target_date,vip_mode,number_size,window_size,from_date,payload) VALUES ($1::date-$2::integer,$3,$4,1,'2026-01-01',$5)`,[today,offset,mode,size,JSON.stringify({items:[{rule:'Fixture',targets:['12','21']}],recommendationOne:{targets:['12']},recommendation:{targets:['12','21']}})]);
  }
  const nextTarget=(await db.query('SELECT ($1::date+1)::text date',[today])).rows[0].date;
  for(const mode of ['vip1','vip2'])for(const size of [2,3])await db.query(`INSERT INTO vip_strategy_snapshots(target_date,vip_mode,number_size,window_size,from_date,payload)
    VALUES ($1,$2,$3,1,'2026-01-01',$4)`,[nextTarget,mode,size,JSON.stringify({items:[],recommendationOne:{targets:['12']},recommendation:{targets:['12','21']}})]);
  const defaultVip=await request('GET','/lottery/statistics/vip-strategies?mode=vip1&window=1',undefined,trialUser.token);
  check(defaultVip.status===200 && defaultVip.body.date===nextTarget,'Default VIP targets the next draw instead of returning stale snapshots');
  await db.query(`INSERT INTO homepage_forecasts(target_date,category,numbers,formula,rate,wins,signals)
    VALUES ($1::date-1,'2so','["12","99"]','Test forecast',40,40,100)`,[today]);
  check((await request('GET','/lottery/homepage-forecasts')).status===401,'Legacy forecast API cannot leak current VIP pairs publicly');
  const homepage=await request('GET','/lottery/homepage-forecasts',undefined,trialUser.token);
  const historicalCard=homepage.body.items.find(item=>item.category==='2so' && item.target_date!==today);
  check(historicalCard?.is_result && historicalCard.hits===1 && historicalCard.numbers.join(',')==='12','Homepage matches actual prizes when VIP history has not been built');
  const highlights=await request('GET','/lottery/homepage-highlights');
  check(highlights.status===200 && highlights.body.latestDate===today && highlights.body.periods[0].drawDays===7,'Public highlights use actual latest draw and seven-day coverage');
  check(highlights.body.repeated.find(row=>row.number==='34').hits===26,'Highlights distinguish occurrences from hit-day rates');
  const statistics=await request('GET','/lottery/member/statistics?days=365&period=3d',undefined,trialUser.token);
  check(statistics.status===200 && statistics.body.days===3 && statistics.body.drawDays===3,'Trial cannot request a longer statistics window');
  check(activeAccount.statistic_periods.map(p=>p.key).join(',')==='3d,7d','Trial includes both 3-day and 7-day periods');
  const trialWeek=await request('GET','/lottery/member/statistics?period=7d',undefined,trialUser.token);
  check(trialWeek.status===200 && trialWeek.body.days===7,'Trial may view full seven-day statistics');
  check((await request('GET','/lottery/member/vip-history?period=7d',undefined,trialUser.token)).status===200,'Trial may view seven-day VIP history');
  check((await request('GET','/lottery/member/statistics?period=1m',undefined,trialUser.token)).status===403,'Trial cannot view month statistics');
  const lo=statistics.body.numbers.find(n=>n.number==='12');
  check(lo.wins===3 && lo.occurrences===3 && lo.winrate===100 && lo.missRate===0,'Number occurrences and rates calculated from draws');
  check(statistics.body.methods.find(m=>m.method==='Fixture').winrate===100,'VIP method statistics calculated from actual draws');
  check(statistics.body.selection.target_date===nextTarget && statistics.body.selection.sourceFresh,'Member comparison uses latest draw source and next target date');
  check(statistics.body.selection.candidates.length===4 && statistics.body.selection.candidates.every(row=>row.method==='Ưu tiên'),'Current candidate numbers come only from exact-date snapshots');
  check(statistics.body.methods.find(row=>row.method==='Fixture').lastDate===today && !statistics.body.methods.find(row=>row.method==='Fixture').comparisonEligible,'Few-sample statistics are not marked eligible');
  const otherWindow=await request('GET','/lottery/member/statistics?window=2',undefined,trialUser.token);
  check(otherWindow.body.window===2 && otherWindow.body.methods.length===0 && otherWindow.body.selection.candidates.length===0,'Comparison does not mix snapshots between windows');

  check(statistics.body.prizes.find(p=>p.prizeCode==='db'&&p.number==='12').winrate===100,'Per-prize frequency and winrate returned');
  check(statistics.body.vipSummary.methods.length===4,'VIP1/VIP2 one/two-number summaries returned');
  check((await request('GET','/lottery/statistics/vip-strategies?mode=vip1&window=1',undefined,trialUser.token)).status===200,'Trial unlocks VIP1');
  check((await request('GET','/lottery/statistics/vip-strategies?mode=vip2&window=1',undefined,trialUser.token)).status===200,'Trial unlocks VIP2');
  check((await request('GET','/lottery/statistics/vip-strategies?date=2020-01-01',undefined,trialUser.token)).status===403,'Old-date VIP API cannot bypass plan history limit');
  check((await request('POST','/lottery/member/plan-request',{planId:halfYear.id,paymentMethod:'vietqr'},trialUser.token)).status===409,'Coming-soon checkout blocked');
  const freeCatalog=catalog.body.plans.find(p=>p.plan_key==='trial');
  check((await request('POST','/lottery/member/plan-request',{planId:freeCatalog.id,paymentMethod:'vietqr'},trialUser.token)).status===409,'Trial cannot be bought to bypass one-use limit');
  await db.query("UPDATE cms_users SET trial_ends_at=NOW()-INTERVAL '1 second' WHERE id=$1",[trialUser.id]);
  check((await request('GET','/lottery/member/statistics',undefined,trialUser.token)).status===403,'Expired trial statistics locked');
  check((await request('GET','/lottery/member/statistics?period=7d',undefined,trialUser.token)).status===403,'Trial seven-day access stops when 72-hour trial expires');
  for (const path of ['frequency','advanced','numbers','triple-report','vip-strategies']) {
    check((await request('GET','/lottery/statistics/'+path,undefined,trialUser.token)).status===403,'Expired trial locks detailed '+path);
    check((await request('GET','/lottery/statistics/'+path)).status===401,'Guest cannot bypass detailed '+path);
  }
  check((await request('GET','/lottery/homepage-highlights')).status===200,'Homepage introduction statistics remain public');

  check((await request('GET','/lottery/member/vip-history',undefined,trialUser.token)).status===403,'Expired trial history locked');
  check((await request('GET','/lottery/statistics/vip-strategies?mode=vip2',undefined,trialUser.token)).status===403,'Expired trial VIP2 locked');
  check((await request('POST','/lottery/member/trial',{},trialUser.token)).status===409,'Expired trial cannot be reclaimed');
  await db.query(`INSERT INTO vip_result_history(target_date,vip_mode,number_size,window_size,payload) VALUES
    ($1::date,'vip1',2,1,'{"hits":0,"numbers":[],"matched":[],"predicted":[],"byDay":[]}'),
    ($1::date-5,'vip1',2,1,'{"hits":1,"numbers":["12"],"matched":["12"],"predicted":[],"byDay":[]}'),
    ($1::date-60,'vip1',2,1,'{"hits":1,"numbers":["12"],"matched":["12"],"predicted":[],"byDay":[]}')`,[today]);
  const weeklyOrder=await request('POST','/lottery/member/plan-request',{planId:week.id,paymentMethod:'vietqr'},trialUser.token);
  await submit(trialUser,weeklyOrder.body.paymentRequest.id);await review(weeklyOrder.body.paymentRequest.id);
  const paidStats=await request('GET','/lottery/member/statistics?days=30',undefined,trialUser.token);
  check(paidStats.status===200 && paidStats.body.days===7 && paidStats.body.drawDays===7,'Paid week unlocks seven-day window after trial expiry');
  const history=await request('GET','/lottery/member/vip-history?window=1&days=365',undefined,trialUser.token);
  check(history.status===200 && history.body.days.length===7,'History reads seven complete days from original snapshots despite client override');
  check(history.body.days[0].items[0].hits===1,'Stale cached zero cannot override actual snapshot matches');
  check((await request('POST','/admin/users',{username:'blocked_soon',membershipPlanId:halfYear.id},adminToken)).status===400,'Admin editor cannot accidentally grant a coming-soon package');
  await db.query("UPDATE cms_users SET membership_plan_id=$1,membership_expires_at=NOW()+INTERVAL '3 months' WHERE id=$2",[halfYear.id,trialUser.id]);
  // Coming-soon price=0 never grants paid access even if the foreign key is forged.
  check((await request('GET','/lottery/member/statistics',undefined,trialUser.token)).status===403,'Forged free coming-soon assignment cannot unlock VIP');
  await db.query("UPDATE cms_users SET membership_plan_id=$1,membership_expires_at=NOW()+INTERVAL '7 days' WHERE id=$2",[week.id,trialUser.id]);
  const monthOrder=await request('POST','/lottery/member/plan-request',{planId:month.id,paymentMethod:'vietqr'},trialUser.token);
  check((await db.query('SELECT plan_duration_months FROM payment_requests WHERE id=$1',[monthOrder.body.paymentRequest.id])).rows[0].plan_duration_months===1,'Order snapshots calendar month term');
  const monthBase=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[trialUser.id])).rows[0].membership_expires_at;
  await submit(trialUser,monthOrder.body.paymentRequest.id);await review(monthOrder.body.paymentRequest.id);
  check((await db.query("SELECT abs(EXTRACT(EPOCH FROM (membership_expires_at-($2::timestamptz+INTERVAL '1 month'))))<10 ok FROM cms_users WHERE id=$1",[trialUser.id,monthBase])).rows[0].ok,'Month purchase adds a calendar month to existing expiry');
  const monthStats=await request('GET','/lottery/member/statistics?months=12',undefined,trialUser.token);
  const monthFrom=(await db.query("SELECT ((NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date-INTERVAL '1 month'+INTERVAL '1 day')::date::text AS date")).rows[0].date;
  check(monthStats.body.months===1 && monthStats.body.from===monthFrom,'Month uses calendar boundary and ignores forged larger query');
  const quarterOrder=await request('POST','/lottery/member/plan-request',{planId:quarter.id,paymentMethod:'vietqr'},trialUser.token);
  check(quarterOrder.status===200 && quarterOrder.body.paymentRequest.amount===999000,'Quarter checkout at server price');
  const quarterBase=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[trialUser.id])).rows[0].membership_expires_at;
  await submit(trialUser,quarterOrder.body.paymentRequest.id);await review(quarterOrder.body.paymentRequest.id);
  check((await db.query("SELECT abs(EXTRACT(EPOCH FROM (membership_expires_at-($2::timestamptz+INTERVAL '3 months'))))<10 ok FROM cms_users WHERE id=$1",[trialUser.id,quarterBase])).rows[0].ok,'Different-plan purchase preserves remaining time and adds three months');
  const quarterStats=await request('GET','/lottery/member/statistics?months=12',undefined,trialUser.token);
  const quarterFrom=(await db.query("SELECT ((NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date-INTERVAL '3 months'+INTERVAL '1 day')::date::text AS date")).rows[0].date;
  check(quarterStats.body.months===3 && quarterStats.body.from===quarterFrom && quarterStats.body.vipSummary.from===quarterFrom,'Quarter has three months statistics and VIP summaries');
  const quarterHistory=await request('GET','/lottery/member/vip-history?window=1',undefined,trialUser.token);
  check(quarterHistory.body.days.length===9,'Quarter includes earlier complete snapshots and excludes cache-only dates');
  await db.query("UPDATE cms_users SET membership_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[trialUser.id]);
  check((await request('GET','/lottery/member/statistics',undefined,trialUser.token)).status===403,'Expired quarter cannot read statistics');
  check((await request('GET','/lottery/member/account',undefined,trialUser.token)).body.member.access==='free','Expired subscription returns to free entitlement');
  const beforeMigrate=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[trialUser.id])).rows[0].membership_expires_at;
  await db.query(await readFile(new URL('../sql/013_vip_packages.sql',import.meta.url),'utf8'));
  await db.query(await readFile(new URL('../sql/014_vip_package_entitlements.sql',import.meta.url),'utf8'));
  assert.equal((await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[trialUser.id])).rows[0].membership_expires_at.toISOString(),beforeMigrate.toISOString());checks++;
  await db.query('BEGIN');
  await provisionTestMemberships(db,'Allin@8888');
  await db.query('COMMIT');
  for(const username of ['test3ngay','test1tuan','test1thang','test3thang','test6thang','test1nam']) {
    const login=await request('POST','/lottery/member/login',{username,password:'Allin@8888'});
    check(login.status===200 && login.body.member.is_test_account && login.body.member.role==='member','Test login without admin privileges: '+username);
    const testMember=login.body.member;
    const token=login.body.token;
    const currentExpiry=(await db.query('SELECT membership_expires_at,trial_ends_at FROM cms_users WHERE id=$1',[testMember.id])).rows[0];
    await request('GET','/lottery/member/account',undefined,token);
    const repeated=(await db.query('SELECT membership_expires_at,trial_ends_at FROM cms_users WHERE id=$1',[testMember.id])).rows[0];
    assert.deepEqual(repeated,currentExpiry);checks++;
    await db.query("UPDATE cms_users SET membership_expires_at=NOW()-INTERVAL '1 second',trial_ends_at=NOW()-INTERVAL '1 second' WHERE id=$1",[testMember.id]);
    const renewed=await request('GET','/lottery/member/account',undefined,token);
    check(renewed.status===200 && renewed.body.member.access!=='free','Expired tester renews automatically: '+username);
    check((await request('GET','/lottery/member/statistics',undefined,token)).status===200,'Tester sees package statistics: '+username);
    check((await request('POST','/admin/users',{username:'unauthorized'},token)).status===401,'Tester cannot use CMS admin API');
    const options=renewed.body.member.statistic_periods;
    const expectedCounts={test3ngay:2,test1tuan:2,test1thang:3,test3thang:4,test6thang:5,test1nam:6};
    check(options.length===expectedCounts[username],'Inherited period count: '+username);
    for(const option of options) {
      const stats=await request('GET','/lottery/member/statistics?period='+option.key,undefined,token);
      check(stats.status===200 && stats.body.period===option.key,'Allowed statistics period '+username+': '+option.key);
      const history=await request('GET','/lottery/member/vip-history?period='+option.key,undefined,token);
      check(history.status===200,'Allowed history period '+username+': '+option.key);
    }
    const forbidden=['3d','7d','1m','3m','6m','12m'].find(key=>!options.some(option=>option.key===key));
    if(forbidden) {
      check((await request('GET','/lottery/member/statistics?period='+forbidden,undefined,token)).status===403,'Larger statistics period blocked: '+username);
      check((await request('GET','/lottery/member/vip-history?period='+forbidden,undefined,token)).status===403,'Larger history period blocked: '+username);
    }
    await db.query('UPDATE member_test_access SET enabled=FALSE WHERE member_id=$1',[testMember.id]);
    await db.query("UPDATE cms_users SET membership_expires_at=NOW()-INTERVAL '1 second',trial_ends_at=NOW()-INTERVAL '1 second' WHERE id=$1",[testMember.id]);
    check((await request('GET','/lottery/member/statistics',undefined,token)).status===403,'Disabled test grant cannot auto-renew');
  }
  const ordinary=await register('ordinary_trial');
  await db.query("UPDATE cms_users SET trial_ends_at=NOW()-INTERVAL '1 second',trial_started_at=NOW()-INTERVAL '4 days' WHERE id=$1",[ordinary.id]);
  check((await request('GET','/lottery/member/statistics',undefined,ordinary.token)).status===403,'Ordinary account never gains tester auto-renew');
  check((await request('POST','/lottery/member/register',{identity:'test6thang',password:'Allin@8888'})).status===400,'Public registration cannot claim a reserved tester');
  const concurrentIdentity=await Promise.all(Array.from({length:3},()=>request('POST','/lottery/member/register',{identity:'race@example.invalid',password:'PaymentTest123!'})));
  check(concurrentIdentity.filter(r=>r.status===201).length===1 && concurrentIdentity.filter(r=>r.status===409).length===2,'Concurrent duplicate registration blocked');
  await new Promise(resolve=>setTimeout(resolve,50));
  const messages=output.split(/\r?\n/).filter(line=>line.startsWith('TGTEST ')).map(line=>JSON.parse(line.slice(7)));
  check(messages.filter(item=>item.text.startsWith('🎉 Thành viên đăng ký mới') && item.text.includes('payment_alice@example.invalid')).length===1,'Registration notification once despite duplicate identity');
  check(messages.filter(item=>item.text.startsWith('🎉 Thành viên đăng ký mới') && item.text.includes('race@example.invalid')).length===1,'Concurrent registration sends one notification');
  const paymentMessages=messages.filter(item=>item.text.startsWith('💳 Yêu cầu thanh toán mới #'));
  check(paymentMessages.length>0,'Payment submit notifies Telegram');
  const bankNotice=paymentMessages.find(item=>item.text.startsWith('💳 Yêu cầu thanh toán mới #'+order.id+'\n'));
  check(bankNotice?.text.includes('STK nhận: '+order.instructions.accountNumber) && bankNotice.text.includes('Chủ tài khoản: '+order.instructions.accountName),'Telegram uses recipient snapshotted in order, not current CMS settings');
  check(new Set(paymentMessages.map(item=>item.text.split('\n')[0])).size===paymentMessages.length,'Duplicate payment submits do not duplicate Telegram notifications');
  check(messages.every(item=>item.chat_id==='-1000000000000' && !item.text.includes('PaymentTest123!') && !item.text.includes(adminPassword)),'Notifications never contain passwords and use configured admin destination');
  const notificationsSettings=await request('GET','/admin/notifications',undefined,adminToken);
  check(notificationsSettings.body.telegram.enabled===true && !JSON.stringify(notificationsSettings.body).includes('TEST_ONLY_NEVER_SEND'),'Notification settings never reveal bot token');
  const promoEnd=(await db.query("SELECT ((NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date+1)::text AS day")).rows[0].day;
  const promoCreated=await request('POST','/admin/plans',{name:'Promo fixture',price:100000,durationDays:7,features:[],discountPercent:20,discountEndsOn:promoEnd},adminToken);
  check(promoCreated.status===201 && promoCreated.body.plan.payable_price===80000,'CMS creates discount with computed payable price');
  const savedPromo=await request('PATCH','/admin/plans/'+promoCreated.body.plan.id,{name:'Promo fixture',price:100000,durationDays:7,features:[],status:'active',discountPercent:25,discountEndsOn:promoEnd},adminToken);
  check(savedPromo.status===200 && savedPromo.body.plan.payable_price===75000,'CMS edit saves discount and updates computed price');
  await request('PATCH','/admin/plans/'+promoCreated.body.plan.id,{name:'Promo fixture',price:100000,durationDays:7,features:[],status:'active',discountPercent:20,discountEndsOn:promoEnd},adminToken);

  const promoPlan=promoCreated.body.plan;
  const badPromo=await request('PATCH','/admin/plans/'+promoPlan.id,{name:promoPlan.name,price:100000,durationDays:7,features:[],status:'active',discountPercent:101,discountEndsOn:promoEnd},adminToken);
  check(badPromo.status===400,'CMS rejects invalid discount');
  await db.query("UPDATE membership_plans SET plan_key='promo_fixture' WHERE id=$1",[promoPlan.id]);
  const publicPromo=(await request('GET','/lottery/membership-plans')).body.plans.find(p=>p.id===promoPlan.id);
  check(publicPromo.price===80000 && publicPromo.original_price===100000 && publicPromo.discount_active,'Frontend catalog exposes discount price and original price');
  const promoUser=await register('discount_checkout');
  await db.query("UPDATE api_settings SET setting_value=$1 WHERE setting_key='payment_gateways'",[JSON.stringify({vietqr:{enabled:true,bankCode:'VCB',accountNumber:'123456789',accountName:'FIXTURE'}})]);
  const discounted=await request('POST','/lottery/member/plan-request',{planId:promoPlan.id,paymentMethod:'vietqr',amount:1,discountPercent:99},promoUser.token);
  check(discounted.status===200 && discounted.body.paymentRequest.amount===80000,'Manual payment ignores client price and applies server discount');
  const concurrentPromo=await Promise.all(Array.from({length:4},()=>request('POST','/lottery/member/plan-request',{planId:promoPlan.id,paymentMethod:'vietqr'},promoUser.token)));
  check(concurrentPromo.every(r=>r.status===200 && r.body.paymentRequest.id===discounted.body.paymentRequest.id),'Concurrent discounted checkouts reuse one reserved order');
  await db.query("UPDATE api_settings SET setting_value=setting_value || '{\"momo\":{\"enabled\":true}}'::jsonb WHERE setting_key='payment_gateways'");
  const otherMethod=await request('POST','/lottery/member/plan-request',{planId:promoPlan.id,paymentMethod:'momo'},promoUser.token);
  check(otherMethod.status===200 && otherMethod.body.paymentRequest.amount===100000,'Changing payment method cannot create a second discounted order');
  await submit(promoUser,discounted.body.paymentRequest.id);
  check((await request('GET','/lottery/member/plans',undefined,promoUser.token)).body.plans.find(p=>p.id===promoPlan.id).price===100000,'Next purchase catalog uses original price while first discounted order awaits review');
  await review(discounted.body.paymentRequest.id);
  const ownPlans=(await request('GET','/lottery/member/plans',undefined,promoUser.token)).body.plans;
  check(ownPlans.find(p=>p.id===promoPlan.id).price===100000 && ownPlans.find(p=>p.id===promoPlan.id).discount_used,'Paid discount is consumed in personalized catalog');
  const repeatPaid=await request('POST','/lottery/member/plan-request',{planId:promoPlan.id,paymentMethod:'vietqr'},promoUser.token);
  check(repeatPaid.body.paymentRequest.amount===100000,'Second purchase in same campaign uses original price');
  const expiryBeforeRepeat=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0].membership_expires_at;
  await submit(promoUser,repeatPaid.body.paymentRequest.id);await review(repeatPaid.body.paymentRequest.id);
  check((await db.query("SELECT abs(EXTRACT(EPOCH FROM membership_expires_at-($2::timestamptz+INTERVAL '7 days')))<1 AS ok FROM cms_users WHERE id=$1",[promoUser.id,expiryBeforeRepeat])).rows[0].ok,'Buying active package extends exact existing expiry');

  await db.query("UPDATE membership_plans SET discount_ends_on=(NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date-1 WHERE id=$1",[promoPlan.id]);
  const afterPromo=(await request('GET','/lottery/membership-plans')).body.plans.find(p=>p.id===promoPlan.id);
  check(afterPromo.price===100000 && !afterPromo.discount_active,'Expired promotion restores catalog price');
  const expiredCheckout=await request('POST','/lottery/member/plan-request',{planId:promoPlan.id,paymentMethod:'vietqr'},promoUser.token);
  check(expiredCheckout.body.paymentRequest.amount===100000 && expiredCheckout.body.paymentRequest.id!==discounted.body.paymentRequest.id,'New order after expiry uses original price');
  check((await db.query('SELECT amount FROM payment_requests WHERE id=$1',[discounted.body.paymentRequest.id])).rows[0].amount===80000,'Previously created order retains quoted amount');
  const newCampaign=await request('PATCH','/admin/plans/'+promoPlan.id,{name:'Promo fixture',price:100000,durationDays:7,features:[],status:'active',discountPercent:10,discountEndsOn:promoEnd},adminToken);
  check(newCampaign.status===200 && String(newCampaign.body.plan.discount_campaign_id)!==String(promoPlan.discount_campaign_id),'Changing promo terms creates a new campaign');
  const freshPromo=await request('POST','/lottery/member/plan-request',{planId:promoPlan.id,paymentMethod:'vietqr'},promoUser.token);
  check(freshPromo.status===200 && freshPromo.body.paymentRequest.amount===90000,'New campaign allows one fresh discount to previously used member');
  const freshRepeats=await Promise.all(Array.from({length:3},()=>request('POST','/lottery/member/plan-request',{planId:promoPlan.id,paymentMethod:'vietqr'},promoUser.token)));
  check(freshRepeats.every(r=>r.body.paymentRequest.id===freshPromo.body.paymentRequest.id),'Fresh campaign still reserves only one discounted draft');

  await db.query("UPDATE cms_users SET membership_plan_id=$1,membership_expires_at='2027-01-31 00:30:00+07' WHERE id=$2",[promoPlan.id,promoUser.id]);
  const calendarOrder=await request('POST','/lottery/member/plan-request',{planId:month.id,paymentMethod:'vietqr'},promoUser.token);
  await submit(promoUser,calendarOrder.body.paymentRequest.id);await review(calendarOrder.body.paymentRequest.id);
  check((await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0].membership_expires_at.toISOString()==='2027-02-27T17:30:00.000Z','Manual approval extends calendar month in Vietnam timezone at month end');
  check(Number((await db.query('SELECT membership_plan_id FROM cms_users WHERE id=$1',[promoUser.id])).rows[0].membership_plan_id)===month.id,'Buying month upgrades current week rights');
  const renewalBefore=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0].membership_expires_at;
  const smallerOrder=await request('POST','/lottery/member/plan-request',{planId:week.id,paymentMethod:'vietqr'},promoUser.token);
  await submit(promoUser,smallerOrder.body.paymentRequest.id);await review(smallerOrder.body.paymentRequest.id);
  const renewed=(await db.query('SELECT membership_plan_id,membership_expires_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0];
  check(Number(renewed.membership_plan_id)===month.id,'Buying week retains active month rights');
  check(renewed.membership_expires_at.getTime()-renewalBefore.getTime()===7*86400000,'Smaller package adds its seven days without downgrading');
  await review(smallerOrder.body.paymentRequest.id);
  check((await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0].membership_expires_at.getTime()===renewed.membership_expires_at.getTime(),'Repeated smaller-package approval remains idempotent');
  const deviceLogin=cookie=>request('POST','/lottery/member/login',{username:'discount_checkout@example.invalid',password:'PaymentTest123!'},undefined,cookie);
  const d1=await deviceLogin(cookiesByToken.get(promoUser.token));
  check(d1.status===200,'Same device login succeeds');
  check((await request('GET','/lottery/member/account',undefined,promoUser.token)).status===401,'New login invalidates previous token');
  const d2=await deviceLogin('');
  check(d2.status===200,'Second browser may log in');
  check((await request('GET','/lottery/member/account',undefined,d1.body.token)).status===401,'Second browser kicks first browser');
  check((await request('GET','/lottery/member/account',undefined,d2.body.token,'')).status===401,'Copied token without device cookie rejected');
  check((await request('GET','/lottery/member/account',undefined,d2.body.token)).status===200,'Current device session valid');
  const d3=await deviceLogin('');check(d3.status===200,'Third device allowed');
  check((await db.query('SELECT count(*)::int AS n FROM member_devices WHERE member_id=$1',[promoUser.id])).rows[0].n===3,'At most three devices retained');
  const wrong=await request('POST','/lottery/member/login',{username:'discount_checkout@example.invalid',password:'WrongPassword123!'},undefined,'');
  check(wrong.status===401 && !(await db.query('SELECT device_locked_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0].device_locked_at,'Wrong password on fourth browser never locks account');
  const d4=await deviceLogin('');
  check(d4.status===403 && d4.body.code==='DEVICE_LIMIT' && d4.body.error.includes('@ketquaXSMBadmin'),'Fourth browser locks account and identifies support');
  check((await request('GET','/lottery/member/account',undefined,d3.body.token)).body.code==='DEVICE_LIMIT','Existing device is blocked when account locked');
  check((await deviceLogin(d1.cookie)).body.code==='DEVICE_LIMIT','Known device cannot bypass account lock');
  await new Promise(resolve=>setTimeout(resolve,80));
  const lockMessages=()=>output.split(/\r?\n/).filter(line=>line.startsWith('TGTEST ')).map(line=>JSON.parse(line.slice(7))).filter(item=>item.text.startsWith('🔒 Tài khoản bị khóa #'+promoUser.id+'\n'));
  check(lockMessages().length===1,'Fourth device emits one Telegram lock alert despite subsequent login attempts');
  check(lockMessages()[0].text.includes('📧 Email: discount_checkout@example.invalid') && lockMessages()[0].text.includes('thiết bị thứ 4'),'Device lock alert identifies member and reason');

  check((await request('POST','/admin/users/'+promoUser.id+'/unlock-devices',{},d3.body.token)).status===401,'Member cannot unlock devices');
  const beforeUnlock=(await db.query('SELECT membership_plan_id,membership_expires_at,status FROM cms_users WHERE id=$1',[promoUser.id])).rows[0];
  check((await request('POST','/admin/users/'+promoUser.id+'/unlock-devices',{},adminToken)).status===200,'CMS admin can unlock devices');
  assert.deepEqual((await db.query('SELECT membership_plan_id,membership_expires_at,status FROM cms_users WHERE id=$1',[promoUser.id])).rows[0],beforeUnlock);checks++;
  check((await db.query('SELECT count(*)::int AS n FROM member_devices WHERE member_id=$1',[promoUser.id])).rows[0].n===0,'Unlock resets device list');
  const afterUnlock=await deviceLogin(d1.cookie);check(afterUnlock.status===200,'User can log in after unlock');
  const loginRaces=await Promise.all([deviceLogin(d1.cookie),deviceLogin(d1.cookie)]);
  check(loginRaces.every(r=>r.status===200),'Concurrent logins complete');
  const validity=await Promise.all(loginRaces.map(r=>request('GET','/lottery/member/account',undefined,r.body.token)));
  check(validity.filter(r=>r.status===200).length===1,'Only one concurrent login token survives');
  const moved=await request('POST','/lottery/member/login',{username:'discount_checkout@example.invalid',password:'PaymentTest123!'},undefined,d1.cookie,'203.0.113.77');
  check(moved.status===200 && (await db.query('SELECT count(*)::int AS n FROM member_devices WHERE member_id=$1',[promoUser.id])).rows[0].n===1,'Changing IP on same browser does not consume a new device');
  const listed=(await request('GET','/admin/users',undefined,adminToken)).body.users.find(u=>u.id===Number(promoUser.id));
  check(listed.devices.length===1 && listed.devices[0].lastIp,'CMS lists devices and IP without counting IP as device');
  check(listed.devices[0].lastIp==='203.0.113.77','CMS records latest login IP');
  await deviceLogin('');
  const boundary=await Promise.all([deviceLogin(''),deviceLogin('')]);
  check(boundary.filter(r=>r.status===200).length===1 && boundary.filter(r=>r.body.code==='DEVICE_LIMIT').length===1,'Concurrent third/fourth browsers respect limit atomically');
  check((await db.query('SELECT count(*)::int AS n FROM member_devices WHERE member_id=$1',[promoUser.id])).rows[0].n===3,'Concurrent device registration never stores more than three devices');
  const resetRoute='/admin/users/'+promoUser.id+'/reset-password';
  check((await request('POST',resetRoute,{newPassword:'ResetMember123!'})).status===401,'Anonymous password reset rejected');
  check((await request('POST',resetRoute,{newPassword:'ResetMember123!'},moved.body.token)).status===401,'Member cannot reset another password through CMS');
  check((await request('POST',resetRoute,{newPassword:'short'},adminToken)).status===400,'Weak reset password rejected');
  const lockedBeforeReset=(await db.query('SELECT membership_plan_id,membership_expires_at,status,device_locked_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0];
  const reset=await request('POST',resetRoute,{newPassword:'ResetMember123!'},adminToken);
  check(reset.status===200 && !JSON.stringify(reset.body).includes('ResetMember123!'),'Admin reset succeeds without returning password');
  const passwordHash=(await db.query('SELECT password_hash FROM cms_users WHERE id=$1',[promoUser.id])).rows[0].password_hash;
  check(passwordHash.startsWith('scrypt$') && !passwordHash.includes('ResetMember123!'),'Reset password stored as salted scrypt hash');
  check((await db.query('SELECT count(*)::int AS n FROM member_sessions WHERE member_id=$1',[promoUser.id])).rows[0].n===0,'Reset revokes all existing member sessions');
  assert.deepEqual((await db.query('SELECT membership_plan_id,membership_expires_at,status,device_locked_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0],lockedBeforeReset);checks++;
  const rootAdmin=(await db.query("SELECT id FROM cms_users WHERE role='admin' ORDER BY id LIMIT 1")).rows[0];
  check((await request('POST','/admin/users/'+rootAdmin.id+'/reset-password',{newPassword:'ResetMember123!'},adminToken)).status===409,'CMS admin credentials cannot be reset via member action');
  await request('POST','/admin/users/'+promoUser.id+'/unlock-devices',{},adminToken);
  check((await deviceLogin(d1.cookie)).status===401,'Old password fails after reset');
  const newLogin=await request('POST','/lottery/member/login',{username:'discount_checkout@example.invalid',password:'ResetMember123!'},undefined,d1.cookie);
  check(newLogin.status===200,'New password logs in after device lock separately cleared');
  check((await request('GET','/lottery/member/account',undefined,newLogin.body.token)).status===200,'New session is valid after reset');
  await db.query("UPDATE cms_users SET membership_plan_id=$1,membership_expires_at=NOW()+INTERVAL '7 days' WHERE id=$2",[week.id,promoUser.id]);
  await db.query('DELETE FROM lottery_prizes WHERE draw_date=$1',[today]);
  await db.query("INSERT INTO lottery_prizes(draw_date,prize_code,numbers) VALUES($1,'db',ARRAY['99'])",[today]);
  const latestComplete=(await db.query('SELECT ($1::date-1)::text AS date',[today])).rows[0].date;
  await db.query("UPDATE lottery_prizes SET numbers=$1 WHERE draw_date=$2",[['12','34','56',...Array(24).fill('78')],latestComplete]);
  for(const mode of ['vip1','vip2']){
    await db.query(`INSERT INTO vip_strategy_snapshots(target_date,vip_mode,number_size,window_size,from_date,payload) VALUES($1,$2,2,2,'2026-01-01',$3)`,[latestComplete,mode,JSON.stringify({items:[{rule:'Completed fixture',targets:['12','34','56']}],recommendation:{targets:['12','34']}})]);
    await db.query(`INSERT INTO vip_result_history(target_date,vip_mode,number_size,window_size,payload) VALUES($1,$2,2,2,'{"matchedCount":0,"numbers":[],"byDay":[]}')`,[latestComplete,mode]);
  }
  const completedStats=await request('GET','/lottery/member/statistics?period=7d',undefined,newLogin.body.token);
  check(completedStats.status===200 && completedStats.body.to===latestComplete && completedStats.body.drawDays===7,'Seven-day statistics end at latest complete result, not incomplete today');
  const expectedStart=(await db.query('SELECT ($1::date-6)::text AS date',[latestComplete])).rows[0].date;
  check(completedStats.body.from===expectedStart,'Rolling seven-day window includes seven past calendar days');
  const completedHistory=await request('GET','/lottery/member/vip-history?period=7d&window=2',undefined,newLogin.body.token);
  check(completedHistory.status===200 && completedHistory.body.bounds.to===latestComplete && completedHistory.body.days.every(d=>d.date<=latestComplete),'Unplayed current and future dates are excluded');
  const latestItems=completedHistory.body.days[0].items;
  check(latestItems.length===2 && latestItems.every(i=>i.matchedCount===3),'Both VIP modes show all three actual matches despite stale cached zero');
  check(latestItems.every(i=>i.byDay.length===1 && i.byDay[0].available && !i.settled),'Unplayed later days are omitted rather than displayed as misses');
  check((await request('GET','/lottery/member/vip-history?period=7d&to='+today,undefined,newLogin.body.token)).status===403,'Manual date filters cannot include incomplete current date');




  check((await request('GET','/lottery/statistics/strategies',undefined,newLogin.body.token)).status===401,'Members cannot invoke retired manual strategy calculation');
  check((await request('GET','/lottery/member/homepage-vip-showcase')).status===401,'Private homepage forecast requires authentication');
  const publicShowcase=await request('GET','/lottery/homepage-vip-showcase');
  check(publicShowcase.status===200 && !publicShowcase.body.upcoming?.numbers,'Public homepage never exposes future pair');
  const privateShowcase=await request('GET','/lottery/member/homepage-vip-showcase',undefined,newLogin.body.token);
  check(privateShowcase.status===200,'Active paid member can request homepage VIP');
  const activeExpiry=(await db.query('SELECT membership_expires_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0].membership_expires_at;
  await db.query("UPDATE cms_users SET membership_expires_at=NOW()-INTERVAL '1 day',trial_ends_at=NULL WHERE id=$1",[promoUser.id]);
  check((await request('GET','/lottery/member/homepage-vip-showcase',undefined,newLogin.body.token)).status===403,'Expired member cannot fetch homepage private pair');
  await db.query('UPDATE cms_users SET membership_expires_at=$1 WHERE id=$2',[activeExpiry,promoUser.id]);

  const alertsBefore=lockMessages().length;
  const retainedPlan=(await db.query('SELECT membership_plan_id,membership_expires_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0];
  const lockBody={role:'member',status:'inactive',membershipPlanId:Number(retainedPlan.membership_plan_id)};
  const cmsLocks=await Promise.all([request('PATCH','/admin/users/'+promoUser.id,lockBody,adminToken),request('PATCH','/admin/users/'+promoUser.id,lockBody,adminToken)]);
  check(cmsLocks.every(r=>r.status===200),'Concurrent repeated CMS lock requests succeed');
  check(cmsLocks.every(r=>!('previous_status' in r.body.user)),'Internal prior status is not exposed in CMS response');
  await new Promise(resolve=>setTimeout(resolve,80));
  check(lockMessages().length===alertsBefore+1,'CMS sends exactly one alert for active-to-inactive transition');
  check(lockMessages().at(-1).text.includes('Quản trị viên khóa tài khoản') && lockMessages().at(-1).text.includes('🛡️ Quản trị viên:'),'Manual lock alert includes administrator and reason');
  assert.deepEqual((await db.query('SELECT membership_plan_id,membership_expires_at FROM cms_users WHERE id=$1',[promoUser.id])).rows[0],retainedPlan);checks++;
  check((await request('PATCH','/admin/users/'+promoUser.id,{...lockBody,status:'active'},adminToken)).status===200,'Admin can reactivate user after manual lock');
  await new Promise(resolve=>setTimeout(resolve,80));
  check(lockMessages().length===alertsBefore+1,'Reactivation does not send an extra lock alert');

  let limited;
  for (let i=0;i<21;i++) limited=await request('POST','/lottery/member/register',{});
  check(limited.status===429,'Registration flood limited');
  console.log(`PASS: ${checks} payment security checks on real PostgreSQL and HTTP, including concurrent requests, a single-connection app pool and legacy migration.`);
} finally {
  if (child) {
    child.kill();
    if (child.exitCode===null) await once(child,'exit');
  }
  await db.end();
  if (createdSchema) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.end();
}
