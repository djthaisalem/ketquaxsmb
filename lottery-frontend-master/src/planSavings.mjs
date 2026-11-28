export function planSavings(plan, plans) {
  const week = plans.find(item => item.plan_key === 'week' && item.purchase_state === 'available');
  if (plan.purchase_state !== 'available' || !week || !(Number(week.price) > 0) || !(Number(week.duration_days) > 0)
    || !(Number(plan.price) > 0) || !(Number(plan.duration_days) > Number(week.duration_days))) return null;
  const reference = Number(week.price) * Number(plan.duration_days) / Number(week.duration_days);
  if (reference <= Number(plan.price)) return null;
  return { amount: Math.round((reference - Number(plan.price)) / 1000) * 1000,
    percent: ((reference - Number(plan.price)) * 100 / reference).toFixed(1).replace('.', ',') };
}
