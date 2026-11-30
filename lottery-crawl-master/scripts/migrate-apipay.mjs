import { readFile } from 'node:fs/promises';
import pool from '../src/db.mjs';
try {
  await pool.query(await readFile(new URL('../sql/017_apipay.sql', import.meta.url), 'utf8'));
  await pool.query(await readFile(new URL('../sql/018_plan_discounts.sql', import.meta.url), 'utf8'));
  await pool.query(await readFile(new URL('../sql/019_member_devices.sql', import.meta.url), 'utf8'));
  await pool.query(await readFile(new URL('../sql/020_purchase_renewals.sql', import.meta.url), 'utf8'));
  console.log('APIpay schema ready. Gateway remains disabled unless configured.');
} finally { await pool.end(); }
