export function memberIdentity(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  if (text.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return { username: text, email: text, phone: null };
  const phone = text.replace(/[\s().-]/g, '').replace(/^\+84/, '0').replace(/^84(?=[35789]\d{8}$)/, '0');
  if (/^0[35789]\d{8}$/.test(phone)) return { username: phone, email: null, phone };
  return null;
}
