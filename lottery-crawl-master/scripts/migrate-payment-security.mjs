import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import pg from 'pg';

config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
if (!process.env.DATABASE_URL) throw new Error('Missing DATABASE_URL.');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
try {
  await client.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const members = await client.query(`SELECT id, membership_plan_id, pending_membership_plan_id, updated_at,
    to_jsonb(u)->'membership_expires_at' AS membership_expires_at FROM cms_users u ORDER BY id`);
  const payments = await client.query('SELECT * FROM payment_requests ORDER BY id');
  const plans = await client.query('SELECT id, price, duration_days FROM membership_plans ORDER BY id');
  await client.query('COMMIT');
  const directory = fileURLToPath(new URL('../../.deploy-backups/', import.meta.url));
  await mkdir(directory, { recursive: true });
  const backup = directory + '/payment-security-' + Date.now() + '.json';
  await writeFile(backup, JSON.stringify({ createdAt: new Date().toISOString(), members: members.rows,
    payments: payments.rows, plans: plans.rows }, null, 2), { flag: 'wx', mode: 0o600 });
  console.log('Affected payment/membership records backed up to ' + backup);
  await client.query(await readFile(new URL('../sql/012_payment_security.sql', import.meta.url), 'utf8'));
  console.log('Payment security migration complete.');
  const result = await client.query(`SELECT COUNT(*)::int AS assigned,
    COUNT(*) FILTER (WHERE membership_expires_at <= NOW())::int AS expired
    FROM cms_users WHERE membership_plan_id IS NOT NULL`);
  console.log(JSON.stringify(result.rows[0]));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await client.end();
}
