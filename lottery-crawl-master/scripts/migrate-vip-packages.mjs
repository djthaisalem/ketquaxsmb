import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';
config({path:fileURLToPath(new URL('../.env',import.meta.url)),quiet:true});
const client = new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const plans=(await client.query('SELECT * FROM membership_plans ORDER BY id')).rows;
  const members=(await client.query('SELECT id,membership_plan_id,membership_expires_at,trial_ends_at,to_jsonb(u)->\'trial_started_at\' trial_started_at FROM cms_users u ORDER BY id')).rows;
  const payments=(await client.query('SELECT id,plan_id,plan_duration_days,to_jsonb(r)->\'plan_duration_months\' plan_duration_months FROM payment_requests r ORDER BY id')).rows;
  await client.query('COMMIT');
  const directory=fileURLToPath(new URL('../../.deploy-backups/',import.meta.url));
  await mkdir(directory,{recursive:true});
  const backup=directory+'/vip-packages-'+Date.now()+'.json';
  await writeFile(backup,JSON.stringify({createdAt:new Date().toISOString(),plans,members,payments},null,2),{flag:'wx',mode:0o600});
  await client.query(await readFile(new URL('../sql/013_vip_packages.sql',import.meta.url),'utf8'));
  await client.query(await readFile(new URL('../sql/014_vip_package_entitlements.sql', import.meta.url), 'utf8'));
  await client.query(await readFile(new URL('../sql/015_test_memberships.sql', import.meta.url), 'utf8'));
  await client.query(await readFile(new URL('../sql/016_member_identity.sql', import.meta.url), 'utf8'));
  console.log('VIP package migration complete. Backup: '+backup);
  console.log(JSON.stringify((await client.query('SELECT plan_key,name,price,duration_days,duration_months,purchase_state FROM membership_plans WHERE plan_key IS NOT NULL ORDER BY id')).rows));
} catch(error) {
  await client.query('ROLLBACK').catch(()=>{});
  throw error;
} finally {await client.end()}
