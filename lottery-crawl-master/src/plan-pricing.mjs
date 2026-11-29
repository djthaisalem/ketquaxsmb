import { paymentError } from './payment-validation.mjs';
const day = value => value instanceof Date ? new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(value) : String(value || '').slice(0,10);
export function discountInput(percent, endsOn) {
  const n = Number(percent ?? 0), end = String(endsOn || '');
  if (!Number.isInteger(n) || n < 0 || n > 99 || (n > 0 && (!/^\d{4}-\d{2}-\d{2}$/.test(end) || Number.isNaN(Date.parse(end+'T00:00:00Z')) || new Date(end+'T00:00:00Z').toISOString().slice(0,10)!==end))) {
    throw paymentError(400,'Chiết khấu từ 0–99% và phải có ngày kết thúc hợp lệ khi giảm giá.');
  }
  return { percent:n, end:n ? end : null };
}
export function planPricing(plan, now = new Date()) {
  const end = day(plan.discount_ends_on), percent = Number(plan.discount_percent || 0);
  const active = plan.purchase_state === 'available' && Number(plan.price)>0 && percent>0 && percent<=99 && end>=day(now);
  return { ...plan, discount_percent:percent, discount_ends_on:end || null, discount_active:active,
    payable_price:active ? Math.max(1,Math.round(Number(plan.price)*(100-percent)/100)) : Number(plan.price) };
}
