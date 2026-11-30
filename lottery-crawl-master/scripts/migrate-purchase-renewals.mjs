import {readFile} from 'node:fs/promises';
import pool from '../src/db.mjs';
try{await pool.query(await readFile(new URL('../sql/020_purchase_renewals.sql',import.meta.url),'utf8'));console.log('Purchase renewal and per-campaign discount schema ready; existing orders retained.');}finally{await pool.end();}
