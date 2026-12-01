import {readFileSync,existsSync,readdirSync,statSync} from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const [action,backend,output]=process.argv.slice(2);
const require=createRequire(path.join(backend,'package.json'));
const settings=require('dotenv').parse(readFileSync(path.join(backend,'.env'),'utf8'));
if(!settings.DATABASE_URL) throw Error('VPS .env is missing DATABASE_URL');
Object.assign(process.env,settings);
const {Client}=require('pg');
const client=new Client({connectionString:settings.DATABASE_URL,connectionTimeoutMillis:10000,statement_timeout:120000});
await client.connect();
try {
 if(action==='backup') {
  const version=Number((await client.query('SHOW server_version_num')).rows[0].server_version_num);
  const major=Math.floor(version/10000);
  const candidates=[];
  for(const base of [path.join(process.env.ProgramFiles||'C:\\Program Files','PostgreSQL'),'C:\\PostgreSQL']) {
   if(existsSync(base)) for(const name of readdirSync(base)) {
    const file=path.join(base,name,'bin','pg_dump.exe');
    if(/^\d+$/.test(name)&&Number(name)>=major&&existsSync(file)) candidates.push({version:Number(name),file});
   }
  }
  candidates.sort((a,b)=>a.version-b.version);
  if(!candidates.length) throw Error('No compatible pg_dump.exe found for PostgreSQL '+major+'. No deployment performed.');
  if(existsSync(output)) throw Error('Backup file already exists');
  const url=new URL(settings.DATABASE_URL);
  const password=decodeURIComponent(url.password);url.password='';
  const result=spawnSync(candidates[0].file,['--format=custom','--no-owner','--no-acl','--file',output,'--dbname',url.toString()],{env:{...process.env,PGPASSWORD:password,PGCONNECT_TIMEOUT:'15'},encoding:'utf8',windowsHide:true});
  if(result.error) throw result.error;
  if(result.status!==0) throw Error('pg_dump failed: '+(result.stderr||'unknown error'));
  if(!existsSync(output)||statSync(output).size<100) throw Error('Database backup is empty');
  console.log('Database backup completed.');
 } else if(action==='migrate') {
  await client.query(readFileSync(new URL('../lottery-crawl-master/sql/017_apipay.sql',import.meta.url),'utf8'));
  await client.query(readFileSync(new URL('../lottery-crawl-master/sql/018_plan_discounts.sql',import.meta.url),'utf8'));
  await client.query(readFileSync(new URL('../lottery-crawl-master/sql/019_member_devices.sql',import.meta.url),'utf8'));
  await client.query(readFileSync(new URL('../lottery-crawl-master/sql/020_purchase_renewals.sql',import.meta.url),'utf8'));
  await client.query(readFileSync(new URL('../lottery-crawl-master/sql/021_google_auth.sql',import.meta.url),'utf8'));
  await client.query(readFileSync(new URL('../lottery-crawl-master/sql/022_trial_week_access.sql',import.meta.url),'utf8'));
  console.log('Applied schemas 017-022; existing accounts, prices and entitlements retained.');
 } else throw Error('Unknown schema action');
} catch(error) {await client.query('ROLLBACK').catch(()=>{}); console.error('Database preparation failed:',error.code || 'deployment-error');process.exitCode=1;} finally {await client.end();}
