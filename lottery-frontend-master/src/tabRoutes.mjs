export const tabPaths = { result: '/app/results', analysis: '/app/stats', strategy: '/app/vip', plans: '/app/plans', account: '/app/account' };
export function currentTab(location = window.location) {
  return Object.keys(tabPaths).find(key => tabPaths[key] === location.pathname) ||
    (Object.hasOwn(tabPaths, new URLSearchParams(location.search).get('tab')) ? new URLSearchParams(location.search).get('tab') : 'result');
}
export function tabUrl(tab, href = window.location.href) {
  const url = new URL(href); url.pathname = tabPaths[tab] || tabPaths.result; url.searchParams.delete('tab'); return url;
}
