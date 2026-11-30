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

export async function memberCheckoutPrice(client, plan, memberId, { method, sandbox = false, instructions = null, bankId = null }) {
  const pricing=planPricing(plan);
  if (!pricing.discount_active) return {...pricing,applied_discount:0,campaign:null,original_amount:Number(plan.price)};
  const previous=(await client.query(`SELECT *,payment_instructions IS NOT DISTINCT FROM $4::jsonb AS instructions_match
    FROM payment_requests WHERE member_id=$1 AND plan_id=$2 AND discount_campaign_id=$3 AND discount_sandbox=$5
      AND discount_percent_snapshot>0 AND status IN ('draft','pending','approved') LIMIT 1`,
    [memberId,plan.id,plan.discount_campaign_id,method==='apipay'?null:JSON.stringify(instructions),sandbox])).rows[0];
  let reusable=previous && previous.status==='draft' && previous.payment_method===method && previous.instructions_match &&
    Number(previous.amount)===pricing.payable_price && Number(previous.original_amount)===Number(plan.price) &&
    Number(previous.plan_duration_days)===Number(plan.duration_days) && previous.plan_duration_months===plan.duration_months;
  if(reusable && method==='apipay') reusable=(await client.query('SELECT 1 FROM apipay_orders WHERE payment_request_id=$1 AND bank_public_id=$2',[previous.id,bankId])).rowCount>0;
  const eligible=!previous || reusable;
  return {...pricing,payable_price:eligible?pricing.payable_price:Number(plan.price),applied_discount:eligible?pricing.discount_percent:0,
    campaign:eligible?plan.discount_campaign_id:null,original_amount:Number(plan.price)};
}
