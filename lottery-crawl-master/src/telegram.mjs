import axios from 'axios';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env');

const setVariable = (content, key, value) => {
  const line = `${key}=${value}`;
  const matcher = new RegExp(`^${key}=.*$`, 'gm');
  return matcher.test(content) ? content.replace(matcher, () => line) : `${content.trimEnd()}\n${line}\n`;
};

export const telegramSettings = () => ({ chatId: process.env.TELEGRAM_CHAT_ID || '', tokenConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN), enabled: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) });

export async function saveTelegramSettings({ token, chatId }, { filePath = envPath } = {}) {
  const nextChatId = String(chatId || '').trim();
  const nextToken = String(token || '').trim();
  if (nextChatId && !/^(?:-?\d+|@[A-Za-z][A-Za-z0-9_]{4,31})$/.test(nextChatId)) throw new Error('Chat ID hoặc tên channel Telegram không hợp lệ.');
  if (nextToken && !/^\d+:[A-Za-z0-9_-]+$/.test(nextToken)) throw new Error('Bot token Telegram không hợp lệ.');
  if (nextChatId && !nextToken && !process.env.TELEGRAM_BOT_TOKEN) throw new Error('Cần nhập bot token Telegram ở lần thiết lập đầu tiên.');
  if (nextToken && !nextChatId) throw new Error('Cần nhập nhóm/channel nhận thông báo khi cấu hình bot.');
  let content = '';
  try { content = await readFile(filePath, 'utf8'); } catch(error) { if(error.code !== 'ENOENT') throw error; }
  content = setVariable(content, 'TELEGRAM_CHAT_ID', nextChatId);
  if (nextToken) content = setVariable(content, 'TELEGRAM_BOT_TOKEN', nextToken);
  await writeFile(filePath, content, {encoding:'utf8',mode:0o600});
  process.env.TELEGRAM_CHAT_ID = nextChatId;
  if (nextToken) process.env.TELEGRAM_BOT_TOKEN = nextToken;
  return telegramSettings();
}

export async function notifyTelegram(message) {
  const { chatId } = telegramSettings();
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return false;
  try {
    const response = await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, { chat_id: chatId, text: message }, { timeout: 5000 });
    if(response.data?.ok !== true) throw new Error('Telegram rejected notification');
    return true;
  } catch (error) {
    console.error('Telegram notification failed:', error.response?.status || 'delivery-error');
    return false;
  }
}
