import { randomInt } from 'node:crypto';
import { paymentError } from './payment-validation.mjs';

export const bankAccount = input => Object.fromEntries(['bankCode','accountNumber','accountName'].map(key => [key,String(input?.[key] || '').trim()]));
export function paymentAccounts(settings) {
  const rows = [settings,...(Array.isArray(settings?.accounts) ? settings.accounts : [])].map(bankAccount).filter(row => Object.values(row).some(Boolean));
  if (!rows.length || rows.some(row => !/^[A-Za-z0-9]{2,20}$/.test(row.bankCode) || !/^\d{4,40}$/.test(row.accountNumber) || !row.accountName || row.accountName.length > 200)) {
    throw paymentError(400,'Thông tin tài khoản nhận tiền chưa đầy đủ hoặc không hợp lệ.');
  }
  if (new Set(rows.map(row => `${row.bankCode.toUpperCase()}|${row.accountNumber}`)).size !== rows.length) throw paymentError(400,'Tài khoản ngân hàng bị trùng.');
  return rows;
}
export function choosePaymentAccount(accounts, previous, choose = randomInt) {
  // Reopening a draft keeps its recipient, even after CMS configuration changes.
  return previous ? bankAccount(previous) : accounts[choose(accounts.length)];
}
