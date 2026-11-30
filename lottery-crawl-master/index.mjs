import pool from './src/db.mjs';
import { createApipayHandlers } from './src/apipay.mjs';
import { notifyTelegram } from './src/telegram.mjs';
import { readFileSync } from 'node:fs';
import { frontendSeo } from './src/frontend-seo.mjs';
/*
 * import libs
 */
import cors from 'cors';
import { config } from 'dotenv';
import express, { json } from 'express';
import helmet from 'helmet';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
/*
 * import components
 */
import rootRoute from './src/routes/router.mjs';
import { startDailyCrawlSchedule } from './src/daily-crawl-scheduler.mjs';

// run dot env config
config();

/*
 * defined variable
 */
const port = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendBuildPath = path.resolve(__dirname, '../lottery-frontend-master/build');
const landingPagePath = path.resolve(__dirname, '../lottery-frontend-master/public/landing-source.html');

const app = express();
const httpServer = http.createServer(app);

/*
 * use middleware
 */
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ credentials: true, origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((origin) => origin.trim()) : false }));
const apipay = createApipayHandlers({ pool, notify: notifyTelegram });
app.post('/api/lottery/payments/apipay/webhook', express.raw({ type: '*/*', limit: '64kb' }), apipay.webhook);
app.use(json());
app.use(express.static(frontendBuildPath, { index: false }));

/*
 * defined route
 */
app.use('/api', rootRoute);


app.get('/', (req, res) => {
  res.sendFile(landingPagePath);
});

const appTabs = { results: 'result', stats: 'analysis', vip: 'strategy', plans: 'plans', account: 'account' };
app.get('/app/:page', (req, res, next) => {
  const tab = appTabs[req.params.page];
  if (!tab) return next();
  res.type('html').send(frontendSeo(readFileSync(path.join(frontendBuildPath, 'index.html'),'utf8'),tab));
});

app.get('/app', (req, res) => {
  res.type('html').send(frontendSeo(readFileSync(path.join(frontendBuildPath, 'index.html'),'utf8'),String(req.query.tab || 'result')));
});

app.get('/admin', (req,res)=>res.set('X-Robots-Tag','noindex, noarchive').type('html').send(frontendSeo(readFileSync(path.join(frontendBuildPath,'index.html'),'utf8'),'strategy',true)));
app.get('/{*path}', (req,res)=>res.status(404).set('X-Robots-Tag','noindex').type('html').send('<!doctype html><html lang="vi"><meta charset="utf-8"><title>Không tìm thấy trang | XSMB</title><h1>Không tìm thấy trang</h1><a href="/">Về trang chủ XSMB</a></html>'));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  console.error(error);
  res.status(status).json({ error: status === 500 ? 'Lỗi xử lý yêu cầu.' : 'Yêu cầu không hợp lệ.' });
});

/*
 * run server
 */
httpServer.listen(port, process.env.HOST || '127.0.0.1', () => {
  console.log(`Server is listening on port ${port}`);
  if (process.env.DISABLE_DAILY_SCHEDULE !== 'true') startDailyCrawlSchedule();
});
