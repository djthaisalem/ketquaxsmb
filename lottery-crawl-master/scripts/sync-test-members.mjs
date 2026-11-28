import {config} from 'dotenv';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
import {provisionTestMemberships} from '../src/test-memberships.mjs';
config({path:fileURLToPath(new URL('../.env',import.meta.url)),quiet:true});
const password=process.env.TEST_MEMBERS_PASSWORD || 'Allin@8888';
const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
try {
  await client.connect();
  await client.query(await readFile(new URL('../sql/015_test_memberships.sql',import.meta.url),'utf8'));
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(281120261)');
  const members=await provisionTestMemberships(client,password);
  await client.query('COMMIT');
  console.table(members);
  console.log('Synced six test accounts. Expired terms renew on successful login or authenticated use. CMS credentials are unchanged.');
} catch(error) { await client.query('ROLLBACK').catch(()=>{});throw error; }
finally {await client.end()}
