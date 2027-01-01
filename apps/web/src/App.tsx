import { Suspense, lazy, useEffect, useState } from 'react';
import { useVault, setVaultNotice } from './stores/vault.js';
import { api, setAccessToken, ApiError, demoTransport } from './lib/api.js';
import * as idb from './db/idb.js';
import { setToast } from './lib/toast.js';
import { AuthPage, LockPage } from './pages/Auth.js';
import { PageLoading } from './components/ui/primitives.js';
import { SharePage } from './lib/editionRegistry.js';
import { parseRoute } from './lib/router.js';
import { restorePersistDek, persistGranted, clearPersistCredential } from './lib/sessionPersist.js';

// Pages that need no decrypted vault data: refresh renders them
// directly on a valid login session, no master-password gate.
const NO_UNLOCK_PAGES = new Set(['admin', 'billing', 'tickets']);

// The unlocked vault UI is code-split out of the login/lock first screen.
// The PWA precache includes the vault chunk, so offline unlock still works.
const VaultApp = lazy(() => import('./VaultApp.js'));
// Share links are pro-only (editionRegistry; null without src/pro/).
const isShareRoute = __FV_EDITION__ === 'pro' && location.pathname.startsWith('/s/');

/** App shell: boot probe, theme, toast host, Auth/Lock, lazy vault. */
export default function App() {
  const { user, dek, locked } = useVault();
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('fv-theme') as any ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const [toastMsg, setToastMsg] = useState('');
  const [bootChecked, setBootChecked] = useState(false);
  const [routePage, setRoutePage] = useState(() =>
    parseRoute(location.pathname, location.search).page);
  useEffect(() => {
    const onPop = () => setRoutePage(
      parseRoute(location.pathname, location.search).page);
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark');

  useEffect(() => { const show = (m: string) => { setToastMsg(m); setTimeout(() => setToastMsg(''), 4000); }; setToast(show); setVaultNotice(show); }, []);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('fv-theme', theme);
  }, [theme]);
  useEffect(() => {
    if (isShareRoute) { setBootChecked(true); return; }
    if ((window as any).__fvBootProbe) return;
    (window as any).__fvBootProbe = true;
    if (__FV_EDITION__ === 'demo' && demoTransport) {
      // Demo: seed the in-memory vault and unlock immediately. No login,
      // no backend request; the ciphertext cache is cleared first so a
      // previous demo session can never resurrect edited sample data.
      demoTransport.reset()
        .then(async ({ user, dek, wrappedDek }) => {
          await idb.idbClearUser(user.id).catch(() => {});
          await useVault.getState().setSession(user, dek, wrappedDek);
        })
        .catch(() => {})
        .finally(() => setBootChecked(true));
      return;
    }
    if (location.pathname.includes('activate') || location.search.includes('token=')) { setBootChecked(true); return; }
    api('/auth/refresh', { method: 'POST', body: {} })
      .then(async (data) => {
        setAccessToken(data.accessToken);
        const wrappedDek = data.encryptedDek
          ? { encryptedDek: data.encryptedDek, dekIv: data.dekIv } : null;
        if (wrappedDek)
          idb.idbPutMeta(data.user.id, { user: data.user, wrappedDek }).catch(() => {});
        // Refresh-keep-unlocked: restore only when the module is
        // still granted; revoked/expired clears the credential.
        if (persistGranted(data.user)) {
          const dek = await restorePersistDek(data.user.id).catch(() => null);
          if (dek) {
            await useVault.getState().setSession(data.user, dek, wrappedDek);
            return;
          }
        } else clearPersistCredential();
        useVault.setState({ user: data.user, locked: true, wrappedDek });
      })
      .catch(async (e) => {
        // Network failure (not a 401): offer offline unlock from ciphertext cache.
        if (e instanceof ApiError) return;
        const last = await idb.idbGetLastMeta().catch(() => null);
        if (last?.meta.user && last.meta.wrappedDek && last.meta.kdfSalt)
          useVault.setState({ user: last.meta.user, locked: true, wrappedDek: last.meta.wrappedDek });
      })
      .finally(() => setBootChecked(true));
  }, []);
  // Returning user at the lock screen: warm the vault chunk (already in the
  // PWA precache) while they type, so unlock does not wait on chunk load.
  useEffect(() => { if (user) void import('./VaultApp.js'); }, [user]);

  return (
    <>
      {isShareRoute && SharePage
        ? <Suspense fallback={<div className="flex min-h-screen"><PageLoading /></div>}>
            <SharePage theme={theme} onToggleTheme={toggleTheme} />
          </Suspense>
        : !bootChecked
        ? <div className="flex min-h-screen items-center justify-center text-sub">加载中…</div>
        : !user
          ? <AuthPage theme={theme} onToggleTheme={toggleTheme} />
          : (locked || !dek) && !NO_UNLOCK_PAGES.has(routePage)
            ? <LockPage theme={theme} onToggleTheme={toggleTheme} />
            : (
              <Suspense fallback={<div className="flex min-h-screen"><PageLoading /></div>}>
                <VaultApp theme={theme} onToggleTheme={toggleTheme} />
              </Suspense>
            )}
      {toastMsg && (
        <div role="status" className="fv-toast fv-glass fv-shadow-modal fixed right-4 top-4 z-[60] max-w-[calc(100vw-2rem)] rounded-[14px] border border-hairline px-4 py-2.5 text-sm">
          {toastMsg}</div>
      )}
    </>
  );
}
