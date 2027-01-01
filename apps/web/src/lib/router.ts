// Lightweight History routing: URL is the source of truth for page + identity detail.
export type SettingsTab = 'security' | 'prefs' | 'import';
export type Route =
  | { page: 'accounts' }
  | { page: 'totp' }
  | { page: 'security' }
  | { page: 'identities'; identityId: string | null }
  | { page: 'trash' }
  | { page: 'settings'; tab: SettingsTab }
  | { page: 'admin' }
  | { page: 'billing' }
  | { page: 'tickets' }
  | { page: 'shared' };

export function parseRoute(pathname: string, search = ''): Route {
  const seg = pathname.split('/').filter(Boolean);
  if (seg[0] === 'identities') return { page: 'identities', identityId: seg[1] ? decodeURIComponent(seg[1]) : null };
  if (seg[0] === 'trash') return { page: 'trash' };
  if (seg[0] === 'totp' || seg[0] === '2fa') return { page: 'totp' };
  if (seg[0] === 'security') return { page: 'security' };
  // Legacy route: import/export now lives as a Settings tab.
  if (seg[0] === 'import-export') return { page: 'settings', tab: 'import' };
  if (seg[0] === 'settings') {
    const tab = new URLSearchParams(search).get('tab');
    return { page: 'settings', tab: tab === 'import' || tab === 'prefs' ? tab : 'security' };
  }
  // Pro-only routes: the direct edition comparison folds at build time,
  // so these path strings never reach demo/community bundles. Other
  // editions fall through to the vault home.
  if (__FV_EDITION__ === 'pro') {
    if (seg[0] === 'admin') return { page: 'admin' };
    if (seg[0] === 'billing') return { page: 'billing' };
    if (seg[0] === 'tickets') return { page: 'tickets' };
    if (seg[0] === 'shared') return { page: 'shared' };
  }
  return { page: 'accounts' };
}
export const PAGE_PATH: Record<Route['page'], string> = {
  accounts: '/accounts', totp: '/totp', security: '/security',
  identities: '/identities', trash: '/trash', settings: '/settings',
  admin: __FV_EDITION__ === 'pro' ? '/admin' : '/accounts',
  billing: __FV_EDITION__ === 'pro' ? '/billing' : '/accounts',
  tickets: __FV_EDITION__ === 'pro' ? '/tickets' : '/accounts',
  shared: __FV_EDITION__ === 'pro' ? '/shared' : '/accounts',
};
export function navigate(path: string) {
  if (location.pathname + location.search === path) return;
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}
export function focusAccountSearch() {
  if (location.pathname !== '/accounts' && !location.pathname.startsWith('/identities/'))
    navigate('/accounts');
  requestAnimationFrame(() => setTimeout(() => {
    const el = document.getElementById('fv-account-search') as HTMLInputElement | null;
    el?.focus(); el?.select();
  }, 30));
}
/** Cross-scope jump: stash target, Accounts workspace picks it up on mount. */
export function openAccount(id: string) {
  sessionStorage.setItem('fv-focus-account', id);
  navigate('/accounts');
}
