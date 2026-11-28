import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import axios from 'axios';
import {saveTelegramSettings,telegramSettings,notifyTelegram} from '../src/telegram.mjs';
const original={token:process.env.TELEGRAM_BOT_TOKEN,chat:process.env.TELEGRAM_CHAT_ID,post:axios.post};
const directory=await mkdtemp(path.join(tmpdir(),'xsmb-telegram-test-')),filePath=path.join(directory,'test.env');
let checks=0;const check=(value)=>{assert.ok(value);checks++;};
try {
 delete process.env.TELEGRAM_BOT_TOKEN;delete process.env.TELEGRAM_CHAT_ID;
 await writeFile(filePath,'DATABASE_URL=unchanged\nADMIN_PASSWORD=unchanged\n');
 let sent=0;
 axios.post=async()=>{sent++;throw Error('Network must be mocked');};
 const blank=await saveTelegramSettings({token:'',chatId:''},{filePath});
 check(blank.enabled===false && blank.chatId==='' && blank.tokenConfigured===false);
 check(await notifyTelegram('not sent')===false && sent===0);
 await assert.rejects(saveTelegramSettings({token:'',chatId:'@adminchannel'},{filePath}));checks++;
 await saveTelegramSettings({token:'123456:FAKE_TOKEN',chatId:'-1000123456789'},{filePath});
 check(telegramSettings().enabled);
 check(!JSON.stringify(telegramSettings()).includes('FAKE_TOKEN'));
 await saveTelegramSettings({token:'',chatId:'@adminchannel'},{filePath});
 check(process.env.TELEGRAM_BOT_TOKEN==='123456:FAKE_TOKEN');
 let text=await readFile(filePath,'utf8');check(text.includes('DATABASE_URL=unchanged') && text.includes('ADMIN_PASSWORD=unchanged'));
 const before=text;
 for(const input of [{token:'bad',chatId:'@adminchannel'},{token:'123456:FAKE_TOKEN',chatId:'@channel\nADMIN_PASSWORD=changed'},{token:'123456:FAKE_TOKEN',chatId:''}]){await assert.rejects(saveTelegramSettings(input,{filePath}));checks++;}
 check(await readFile(filePath,'utf8')===before);
 axios.post=async(url,body,options)=>{check(url==='https://api.telegram.org/bot123456:FAKE_TOKEN/sendMessage');check(body.chat_id==='@adminchannel' && body.text==='fixture');check(options.timeout===5000);return {data:{ok:true}};};
 check(await notifyTelegram('fixture')===true);
 const originalError=console.error;const logs=[];console.error=(...args)=>logs.push(args.join(' '));
 try {
  axios.post=async()=>({data:{ok:false}});check(await notifyTelegram('fixture')===false);
  axios.post=async()=>{throw Error('token=FAKE_TOKEN must not be logged');};check(await notifyTelegram('fixture')===false);
  check(logs.every(line=>!line.includes('FAKE_TOKEN')));
 } finally {console.error=originalError;}
 await saveTelegramSettings({token:'',chatId:''},{filePath});check(telegramSettings().enabled===false);
 check(process.env.TELEGRAM_BOT_TOKEN==='123456:FAKE_TOKEN');
 console.log('PASS',checks,'Telegram settings/delivery checks; no external requests and no real .env changes.');
} finally {
 axios.post=original.post;
 for(const [key,value]of [['TELEGRAM_BOT_TOKEN',original.token],['TELEGRAM_CHAT_ID',original.chat]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 await unlink(filePath);await rmdir(directory);
}
