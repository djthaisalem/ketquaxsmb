import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';

async function checkServer(password, check) {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const child = spawn(process.execPath, ['index.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1',
      ADMIN_USERNAME: 'security-test-admin', ADMIN_PASSWORD: password,
      DISABLE_DAILY_SCHEDULE: 'true', NODE_ENV: 'production' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 600; attempt += 1) {
      if (child.exitCode !== null) throw new Error(output);
      if (output.includes('Server is listening')) { ready = true; break; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, output);
    await check(`http://127.0.0.1:${port}`);
  } finally {
    child.kill();
    if (child.exitCode === null) await once(child, 'exit');
  }
}

const password = randomBytes(24).toString('hex');
await checkServer(password, async base => {
  for (const path of ['/', '/app', '/admin', '/api/lottery/dashboard']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get('x-powered-by'), null);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
  const crawl = await fetch(base + '/api/lottery/crawl', { method: 'POST' });
  assert.equal(crawl.status, 401);
  const invalidDate = await fetch(base + '/api/lottery/get/by_date?date=../../etc/passwd');
  assert.equal(invalidDate.status, 400);
  const invalidJson = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  });
  assert.equal(invalidJson.status, 400);
  assert.equal((await invalidJson.json()).stack, undefined);
  const login = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'security-test-admin', password }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  assert.equal(typeof token, 'string');
  const overview = await fetch(base + '/api/admin/overview', {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(overview.status, 200);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const result = await fetch(base + '/api/admin/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'security-test-admin', password: 'wrong' }),
    });
    assert.equal(result.status, attempt < 7 ? 401 : 429);
  }
});
await checkServer('', async base => {
  const response = await fetch(base + '/api/admin/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(response.status, 503);
});
const { saveTelegramSettings } = await import('../src/telegram.mjs');
await assert.rejects(saveTelegramSettings({ chatId: '123\nNODE_OPTIONS=--inspect', token: '' }));
await assert.rejects(saveTelegramSettings({ chatId: '123', token: 'invalid-token' }));
console.log('PASS: pages/API, configured admin login, disabled unconfigured login, crawl authorization, date/JSON validation, headers and login rate limit.');
