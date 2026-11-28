export function isPositiveId(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  if (typeof value === 'string' && !/^[1-9]\d{0,15}$/.test(value)) return false;
  return Number.isSafeInteger(Number(value)) && Number(value) > 0;
}

export function paymentError(status, message) {
  return Object.assign(new Error(message), { status });
}
