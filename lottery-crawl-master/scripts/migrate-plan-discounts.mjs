import { readFile } from 'node:fs/promises';
import pool from '../src/db.mjs';
try { await pool.query(await readFile(new URL('../sql/018_plan_discounts.sql',import.meta.url),'utf8')); console.log('Plan discount schema ready; existing prices unchanged.'); } finally { await pool.end(); }
