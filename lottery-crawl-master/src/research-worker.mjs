import pool from './db.mjs';
import {calculateSalemWalkForward} from './salem-walk-forward.mjs';
const disconnected=()=>process.exit(1);
process.once('disconnect',disconnected);
try {
  const report=await calculateSalemWalkForward(JSON.parse(process.argv[2]));
  if(process.send)await new Promise((resolve,reject)=>process.send({type:'complete',report},error=>error?reject(error):resolve()));
} catch(error) {
  if(process.send)await new Promise(resolve=>process.send({type:'error',error:error.message},()=>resolve()));
  process.exitCode=1;
} finally {await pool.end();process.removeListener('disconnect',disconnected);if(process.connected)process.disconnect();}
