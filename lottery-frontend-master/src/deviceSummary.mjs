export function summarizeDevice(agent = '') {
  const ua=String(agent);
  const browserMatchers=[['Edge',/Edg(?:A|iOS)?\/(\d+)/],['Opera',/(?:OPR|Opera)\/(\d+)/],['Samsung Internet',/SamsungBrowser\/(\d+)/],['Firefox',/(?:Firefox|FxiOS)\/(\d+)/],['Chrome',/(?:Chrome|CriOS)\/(\d+)/],['Safari',/Version\/(\d+).*Safari/]];
  const match=browserMatchers.map(([name,pattern])=>({name,version:ua.match(pattern)?.[1]})).find(item=>item.version);
  const type=/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)?'Tablet':/Mobile|iPhone|iPod|Android/i.test(ua)?'Mobile':/Windows|Macintosh|Linux|CrOS/i.test(ua)?'Desktop':'Không rõ';
  return {browser:match?`${match.name} ${match.version}`:/^node/i.test(ua)?'API / Node':'Không rõ',type};
}
export function displayDeviceIp(value) {
  const ip=String(value || '').replace(/^::ffff:/i,'');
  return ip.match(/^\[([^\]]+)\](?::\d+)?$/)?.[1] || ip.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/)?.[1] || ip || '—';
}
export function displayDeviceTime(value) {
  if (!value) return '—';
  const date=new Date(value);
  return Number.isNaN(date.getTime())?'—':new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'}).format(date);
}
