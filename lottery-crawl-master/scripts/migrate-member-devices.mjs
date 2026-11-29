import {readFile} from 'node:fs/promises';
import pool from '../src/db.mjs';
try{await pool.query(await readFile(new URL('../sql/019_member_devices.sql',import.meta.url),'utf8'));console.log('Member device/session schema ready. Existing users must sign in again.');}finally{await pool.end();}
