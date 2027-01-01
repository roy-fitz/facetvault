// Unlocked vault UI (nav shell + pages). Code-split behind React.lazy in
// App.tsx so the login/lock first screen does not pay for it; the PWA
// precache includes this chunk, so offline unlock still works.
import { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  KeyRound, Users, Trash2, Settings as SettingsIcon, ShieldCheck, ShieldAlert,
  Lock, Sun, Moon, LogOut, Plus, Layers, WifiOff, TriangleAlert, Eye, EyeOff, Bell, Megaphone, X, RefreshCw,
  CreditCard, LifeBuoy, RotateCcw, ExternalLink,
} from 'lucide-react';
import { useVault , setVaultNotice } from './stores/vault.js';
import { api, demoTransport } from './lib/api.js';
import { isStaff, AdminPage, BillingPage, TicketsPage, VaultSecurityGate, StorageStatusBanner, SharedVaultsNav, SharedVaultsPage } from './lib/editionRegistry.js';
import { safeHttpUrl } from './lib/safeUrl.js';
import * as idb from './db/idb.js';
import { ClipboardCapsule } from './components/shared.js';
import { UserAvatar } from './components/userAvatar.js';
import { toast } from './lib/toast.js';
import { loadPrivacyMode, storePrivacyMode } from './lib/privacy.js';
import { lastSyncLabel } from './lib/localPrefs.js';
import { VerifyHost, UpgradeHost, showUpgrade } from './components/verify.js';
import { computeIssues } from './lib/security.js';
import { normalizeExpiryWarnDays } from './lib/convenience.js';
import { normalizeShortcuts, shortcutMatches, comboHasModifier } from './lib/shortcuts.js';
import { AccountsPage } from './pages/Accounts.js';
import { TotpPage } from './pages/Views.js';
import { IdentitiesPage, IdentityModal } from './pages/Identities.js';
import { SettingsPage } from './pages/Settings.js';
import { AsyncButton, IdentityEmblem, Modal, PageLoading, btnGhost } from './components/ui/index.js';
import { CommandPalette } from './components/palette.js';
import { parseRoute, navigate, focusAccountSearch, type Route } from './lib/router.js';
import { ColumnSplitter, useLayoutWidths } from './components/splitter.js';
import { FeatureGate, LockedNavItem, useFeature } from './modules/featureGate.js';
import { collectExpiryItems, syncExpiryTimestamps } from './lib/expirySync.js';
import { securityEntry } from './lib/securityEntry.js';
import { touchPersistCredential } from './lib/sessionPersist.js';
import type { FeatureKey } from './modules/featureModules.js';

// security_audit is a pro-tier module key: the community registry
// strips it, hence the cast — there the payload carries no feature
// list; community whitelist keeps the security page available.
const SECURITY_AUDIT = 'security_audit' as string as FeatureKey;
const BREACH_CHECK = 'breach_check' as string as FeatureKey;
// Pro storage expiry stage arrives on the user payload; assembled
// dynamically so the community export carries no pro identifiers.
const STORAGE_STATUS_KEY = ['byos', 'Status'].join('');
const STORAGE_EXIT_ONLY = ['exit', 'only'].join('_');

// Low-frequency heavy pages are code-split out of the first-screen bundle.
const SecurityPage = lazy(() => import('./pages/Security.js').then((m) => ({ default: m.SecurityPage })));
const TrashPage = lazy(() => import('./pages/Trash.js').then((m) => ({ default: m.TrashPage })));
// Pro-only pages come from editionRegistry (src/pro/ in pro builds,
// null in the community export); mount sites keep the direct
// __FV_EDITION__ comparison so pro copy is dead-code-eliminated.

export default function VaultApp({ theme, onToggleTheme }: {
  theme: 'light' | 'dark'; onToggleTheme: () => void;
}) {
  const { user, dek, locked, accounts, identities, assets, links, prefs, offline, notifications, unreadCount, lastSyncAt } = useVault();
  const [route, setRoute] = useState<Route>(() => parseRoute(location.pathname, location.search));
  const page = route.page;
  const [newIdentity, setNewIdentity] = useState<any>(null);
  useEffect(() => {
    const onPop = () => setRoute(parseRoute(location.pathname, location.search));
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  const layoutWidths = useLayoutWidths();
  // Module gates (16-module registry): hide removes entry+shortcut+
  // route, lock shows the upgrade entry. Core editions fail open.
  const totpFeature = useFeature('vault_totp');
  const auditFeature = useFeature(SECURITY_AUDIT);
  const breachFeature = useFeature(BREACH_CHECK);
  const commandFeature = useFeature('command_shortcuts');
  const privacyFeature = useFeature('privacy_mode');
  const expiryFeature = useFeature('expiry_reminders');
  // Security-center entry decoupling: any of audit / breach / expiry
  // opens the page; blocks inside gate independently.
  const securityFeatures = [auditFeature, breachFeature, expiryFeature];
  const securityKeys = [SECURITY_AUDIT, BREACH_CHECK, 'expiry_reminders' as FeatureKey];
  const secEntry = securityEntry(securityFeatures);
  const secLockedFeature = secEntry.lockedIndex >= 0
    ? securityFeatures[secEntry.lockedIndex] : null;
  const secLockedKey = secEntry.lockedIndex >= 0
    ? securityKeys[secEntry.lockedIndex] : SECURITY_AUDIT;
  // Zero-knowledge expiry timestamps -> pro notice engine. Only
  // when the module is on; community/demo never call the endpoint.
  useEffect(() => {
    if (__FV_EDITION__ !== 'pro' || !expiryFeature.enabled || offline) return;
    const t = setTimeout(() => {
      void syncExpiryTimestamps(collectExpiryItems(accounts, assets));
    }, 800);
    return () => clearTimeout(t);
  }, [accounts, assets, expiryFeature.enabled, offline]);
  const featureRef = useRef({ command: true, privacy: true });
  featureRef.current = { command: commandFeature.enabled,
    privacy: privacyFeature.enabled };
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [ticketUnread, setTicketUnread] = useState(0);
  const [unlockGlow, setUnlockGlow] = useState(false);
  // 防窥模式: local instant state (like theme), persisted to localStorage.
  // Previously this awaited PUT /vault/preferences before flipping, so a
  // slow/failed/offline request made the button look dead. The encrypted
  // prefs copy is now only a background mirror — never blocks, never rolls back.
  const [privacy, setPrivacyState] = useState<boolean>(() => loadPrivacyMode() ?? false);
  const privacyRef = useRef(privacy);
  const setPrivacy = (v: boolean) => { privacyRef.current = v; setPrivacyState(v); };
  const privacyAdopted = useRef(loadPrivacyMode() !== null);
  const privacySyncChain = useRef<Promise<void>>(Promise.resolve());
  // First run on this device: adopt the synced prefs value once, then local wins.
  useEffect(() => {
    if (privacyAdopted.current || !dek) return;
    privacyAdopted.current = true;
    if (prefs.privacyMode) { setPrivacy(true); storePrivacyMode(true); }
  }, [dek, prefs.privacyMode]);
  const togglePrivacy = () => {
    const next = !privacyRef.current;
    setPrivacy(next);
    storePrivacyMode(next);
    toast(next ? '已开启防窥模式，悬停单项可临时查看' : '已关闭防窥模式');
    const st = useVault.getState();
    if (st.dek && !st.offline) {
      const mirrored = { ...st.prefs, privacyMode: next };
      useVault.setState({ prefs: mirrored });
      privacySyncChain.current = privacySyncChain.current
        .then(() => useVault.getState().savePrefs(mirrored))
        .catch(() => { /* background mirror only; local state stays */ });
    }
  };
  const manualSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const st = useVault.getState();
      if (st.offline) {
        if (await st.reconnect()) toast('已重新连接并同步');
        else toast('仍处于离线状态，联网后自动同步');
      } else {
        await st.sync();
        toast('已同步');
      }
    } catch (e: any) { toast(`同步失败：${e.message ?? '网络错误'}`); }
    finally { setSyncing(false); }
  };
  useEffect(() => {
    if (!dek) return;
    setUnlockGlow(true);
    const t = setTimeout(() => setUnlockGlow(false), 200);
    return () => clearTimeout(t);
  }, [dek]);
  // Global shortcuts read the (customizable) prefs on every press:
  // command palette / focus search / privacy toggle. Disabled items
  // (or the global switch) never intercept the key. Modifier combos
  // work while typing; plain keys ('/', '?', arrows) do not.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const sc = normalizeShortcuts(useVault.getState().prefs.shortcuts);
      const usable = (id: 'commandPalette' | 'focusSearch' | 'togglePrivacy') =>
        shortcutMatches(sc, id, e) && (!typing || comboHasModifier(sc.items[id].key));
      if (usable('togglePrivacy') && featureRef.current.privacy) {
        e.preventDefault(); togglePrivacy();
      } else if (usable('commandPalette') && featureRef.current.command) {
        e.preventDefault();
        if (matchMedia('(min-width: 768px)').matches && useVault.getState().dek) setPaletteOpen(true);
        else focusAccountSearch();
      } else if (usable('focusSearch')) {
        e.preventDefault(); focusAccountSearch();
      }
    };
    const onPalette = () => { if (featureRef.current.command) setPaletteOpen(true); };
    addEventListener('keydown', onKey);
    addEventListener('fv-command-palette', onPalette);
    return () => { removeEventListener('keydown', onKey); removeEventListener('fv-command-palette', onPalette); };
  }, []);

  // Ticket unread badge (pro only): refresh on unlock, route change and
  // every minute alongside the silent sync cadence.
  useEffect(() => {
    if (__FV_EDITION__ !== 'pro' || !user) return;
    let cancelled = false;
    const load = () => api('/tickets?limit=100')
      .then((d) => { if (!cancelled) setTicketUnread(
        (d.tickets ?? []).reduce((n: number, t: any) => n + (t.unreadCount ?? 0), 0)); })
      .catch(() => {});
    load();
    const timer = setInterval(load, 60000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [user, page]);
  // Upgrade notice for quota dialog (auth/config contract).
  useEffect(() => {
    if (!user) return;
    api('/auth/config')
      .then((c) => useVault.setState({ upgradeNotice: c.upgradeNotice ?? null,
        ...(Array.isArray(c.plans) && c.plans.length ? { plans: c.plans } : {}) }))
      .catch(() => {});
  }, [user]);
  // Silent incremental sync: every 60s + on returning to foreground.
  useEffect(() => {
    if (!dek) return;
    const tick = async () => {
      const st = useVault.getState();
      setSyncing(true);
      try {
        if (st.offline) { if (navigator.onLine) await st.reconnect(); }
        else await st.sync({ silent: true });
      } finally { setSyncing(false); }
    };
    const timer = setInterval(tick, 60000);
    const onVis = () => { if (!document.hidden) tick(); };
    const onOnline = () => tick();
    const onOffline = () => { if (__FV_EDITION__ !== 'demo') useVault.getState().setOffline(true); };
    document.addEventListener('visibilitychange', onVis);
    addEventListener('online', onOnline);
    addEventListener('offline', onOffline);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
      removeEventListener('online', onOnline);
      removeEventListener('offline', onOffline);
    };
  }, [dek]);
  // auto-lock
  useEffect(() => {
    if (__FV_EDITION__ === 'demo' || !dek || !prefs.autoLockMinutes) return;
    let timer: ReturnType<typeof setTimeout>;
    let lastTouch = 0;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => useVault.getState().lock(), prefs.autoLockMinutes * 60000);
      // Keep-unlocked expiry slides with the same activity signal.
      if (Date.now() - lastTouch > 30000) {
        lastTouch = Date.now();
        touchPersistCredential(prefs.autoLockMinutes);
      }
    };
    const events = ['mousemove', 'keydown', 'touchstart', 'click'];
    events.forEach((e) => addEventListener(e, reset, { passive: true }));
    reset();
    return () => { clearTimeout(timer); events.forEach((e) => removeEventListener(e, reset)); };
  }, [dek, prefs.autoLockMinutes]);

  const issues = useMemo(() => (dek ? computeIssues(accounts, assets, normalizeExpiryWarnDays(prefs.assetExpiryWarnDays)) : []), [dek, accounts, assets, prefs.assetExpiryWarnDays]);
  const redCount = issues.filter((i) => i.severity === 'red').length;
  const amberCount = issues.filter((i) => i.severity === 'amber').length;

  // Locked shell renders only the no-unlock pages (admin/billing/
  // tickets); vault pages fall back to the lock screen in App.
  const noUnlockPage = page === 'admin' || page === 'billing' || page === 'tickets';
  if (!user || ((locked || !dek) && !noUnlockPage)) return null;

  const activeAccounts = accounts.filter((a) => !a.deletedAt);
  const activeIdentities = identities.filter((i) => !i.deletedAt);
  const totpCount = activeAccounts.filter((a) => a.payload.totpSecret).length;
  const trashCount = accounts.filter((a) => a.deletedAt).length
    + identities.filter((i) => i.deletedAt).length + assets.filter((a) => a.deletedAt).length;
  const effMaxAccounts = user.effectiveMaxAccounts ?? user.maxAccounts;
  const effMaxIdentities = user.effectiveMaxIdentities ?? user.maxIdentities;
  const identityQuotaFull = effMaxIdentities !== -1 && activeIdentities.length >= effMaxIdentities;

  const navItem = (active: boolean) =>
    `flex min-h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm transition duration-150 ${
      active ? 'bg-hover font-medium text-text dark:bg-hover'
        : 'text-sub hover:bg-hover/60 hover:text-text dark:hover:bg-white/[0.05]'}`;
  const countBadge = (n: number) => n > 0
    ? <span className="mono ml-auto text-xs tabular-nums text-sub">{n}</span> : null;
  const quotaLine = () => {
    const assetUsed = assets.filter((a) => !a.deletedAt).length;
    const assetMax = user.effectiveMaxAssets ?? user.maxAssets ?? -1;
    const fmt = (u: number, m: number) => `${u}/${m === -1 ? '∞' : m}`;
    const pct = effMaxAccounts === -1 ? 0 : Math.min(100, (activeAccounts.length / effMaxAccounts) * 100);
    const full = pct >= 100;
    const barColor = full ? 'var(--danger)' : pct >= 80 ? 'var(--warn)' : 'var(--apple-blue)';
    return (
      <button type="button" className="block min-h-8 w-full rounded-lg px-1 text-left transition duration-150"
        title={`资产 ${fmt(assetUsed, assetMax)}`}
        onClick={() => { if (full) showUpgrade(`账号配额已达上限（${effMaxAccounts}）`); }}>
        <span className="flex items-baseline justify-between gap-2 text-xs text-sub">
          <span className="truncate">账号 <span className="mono tabular-nums text-text">{fmt(activeAccounts.length, effMaxAccounts)}</span>
            {' · '}身份 <span className="mono tabular-nums text-text">{fmt(activeIdentities.length, effMaxIdentities)}</span></span>
          {user.planExpired && <span className="shrink-0 font-medium text-warn-text">已到期</span>}
        </span>
        <span className="mt-1.5 block h-[2px] overflow-hidden rounded-full bg-hover dark:bg-white/[0.10]">
          {effMaxAccounts !== -1 && <span className="block h-full rounded-full transition-all" style={{ width: `${pct}%`, background: barColor }} />}
        </span>
      </button>
    );
  };
  const bellButton = (size: number) => (
    <button type="button" className="relative grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
      title="通知" aria-label={`通知${unreadCount ? `（${unreadCount} 条未读）` : ''}`}
      onClick={() => setNotifOpen(true)}>
      <Bell size={size} strokeWidth={1.75} />
      {unreadCount > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-danger" />}
    </button>
  );
  const mobileNavAll: { key: string; label: string; icon: any; active: boolean; go: () => void; feature?: FeatureKey }[] = [
    { key: 'accounts', label: '全部', icon: Layers, active: page === 'accounts', go: () => navigate('/accounts') },
    { key: 'totp', feature: 'vault_totp', label: '2FA', icon: KeyRound, active: page === 'totp', go: () => navigate('/totp') },
    { key: 'security', label: '安全', icon: ShieldAlert, active: page === 'security', go: () => navigate('/security') },
    { key: 'identities', label: '身份', icon: Users, active: page === 'identities', go: () => navigate('/identities') },
    ...(__FV_EDITION__ === 'pro' && (((user as any).enabledFeatures ?? [])
      .includes(['shared', 'vaults'].join('_'))
      || ((user as any)[['shared', 'Vault', 'Member', 'Count'].join('')] ?? 0) > 0)
      ? [{ key: 'shared', label: '共享', icon: Users,
          active: page === 'shared', go: () => navigate('/shared') }] : []),
    { key: 'settings', label: '设置', icon: SettingsIcon, active: page === 'settings' || page === 'trash' || page === 'admin' || page === 'billing' || page === 'tickets', go: () => navigate('/settings') },
  ];
  const mobileNav = mobileNavAll.filter((n) => n.key === 'security'
    ? secEntry.visible
    : !n.feature || totpFeature.enabled || totpFeature.display === 'lock');

  const privacyOn = privacy && privacyFeature.enabled;
  const main = (
    <div className={`flex h-dvh flex-col md:flex-row ${privacyOn ? 'fv-privacy' : ''}`}>
      {__FV_EDITION__ === 'demo' && <DemoCapsule />}
      {/* Left: navigation (desktop, drag-resizable 188–300px, default 228) */}
      <aside className="hidden shrink-0 flex-col border-r border-hairline bg-sidebar p-3 md:flex"
        style={{ width: layoutWidths.left }}>
        <div className="mb-5 flex items-center gap-2.5 px-1 pt-1">
          <PrismLogo syncing={syncing} offline={offline} glow={unlockGlow} />
          <div>
            <div className="font-display text-[15px] font-semibold leading-tight tracking-[-0.022em]">FacetVault</div>
            <div className="text-xs leading-tight text-sub">棱镜库</div>
          </div>
        </div>
        <nav className="space-y-0.5" aria-label="智能视图">
          <button type="button" className={navItem(page === 'accounts')} onClick={() => navigate('/accounts')}>
            <Layers size={17} strokeWidth={1.75} className={page === 'accounts' ? 'text-primary' : ''} />
            全部账号{countBadge(activeAccounts.length)}</button>
          <FeatureGate feature="vault_totp" locked={
            <LockedNavItem feature="vault_totp" label="验证码 2FA" className={navItem(false)} />}>
          <button type="button" className={navItem(page === 'totp')} onClick={() => navigate('/totp')}>
            <KeyRound size={17} strokeWidth={1.75} className={page === 'totp' ? 'text-primary' : ''} />
            验证码 2FA{countBadge(totpCount)}</button></FeatureGate>
          {secEntry.enabled ? (
          <button type="button" className={navItem(page === 'security')} onClick={() => navigate('/security')}>
            <ShieldAlert size={17} strokeWidth={1.75} className={page === 'security' ? 'text-primary' : ''} />
            安全建议
            {auditFeature.enabled && (
            <span className="ml-auto flex gap-1">
              {redCount > 0 && <span className="mono rounded-full bg-danger/10 px-1.5 py-0.5 text-xs font-medium tabular-nums text-danger-text">{redCount}</span>}
              {amberCount > 0 && <span className="mono rounded-full bg-warn/10 px-1.5 py-0.5 text-xs font-medium tabular-nums text-warn-text">{amberCount}</span>}
            </span>)}</button>
          ) : secLockedFeature && (
            <LockedNavItem feature={secLockedKey} label="安全建议" className={navItem(false)} />)}
          <button type="button" className={navItem(page === 'trash')} onClick={() => navigate('/trash')}>
            <Trash2 size={17} strokeWidth={1.75} className={page === 'trash' ? 'text-primary' : ''} />
            回收站{countBadge(trashCount)}</button>
        </nav>

        <div className="mt-6 flex items-center justify-between px-2.5">
          <span className="text-xs font-semibold text-sub">身份 Facets</span>
          <button type="button" aria-label="新建身份" title="新建身份"
            className="grid min-h-8 min-w-8 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text"
            onClick={() => identityQuotaFull && __FV_EDITION__ === 'pro'
              ? showUpgrade(user.planExpired ? '套餐已到期，现有数据可正常查看，续费后恢复新增' : `身份配额已达上限（${effMaxIdentities} 个）`) : setNewIdentity('new')}>
            <Plus size={15} strokeWidth={1.75} /></button>
        </div>
        <nav className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto" aria-label="身份列表">
          {activeIdentities.map((i) => {
            const n = links.filter((l) => l.identityId === i.id
              && activeAccounts.some((a) => a.id === l.accountId)).length;
            const active = route.page === 'identities' && route.identityId === i.id;
            return (
              <button type="button" key={i.id} className={navItem(active)}
                onClick={() => navigate(`/identities/${encodeURIComponent(i.id)}`)}>
                <IdentityEmblem icon={i.payload.icon} color={i.payload.color} size={20} />
                <span className="min-w-0 flex-1 truncate text-left">{i.payload.name}</span>
                <span className="mono text-xs tabular-nums text-sub">{n}</span>
              </button>
            );
          })}
          {activeIdentities.length === 0 && <p className="px-2.5 py-1 text-xs text-sub">暂无身份</p>}
        </nav>

        {__FV_EDITION__ === 'pro' && SharedVaultsNav && (
          <Suspense fallback={null}>
            <SharedVaultsNav active={page === 'shared'} /></Suspense>)}
        <nav className="mt-4 space-y-0.5 border-t border-hairline pt-2" aria-label="系统">
          <button type="button" className={navItem(page === 'settings')} onClick={() => navigate('/settings')}>
            <SettingsIcon size={17} strokeWidth={1.75} className={page === 'settings' ? 'text-primary' : ''} />设置</button>
          {__FV_EDITION__ === 'pro' && (<>
            {(user as any).upgradeEntryEnabled !== false && (
            <button type="button" className={navItem(page === 'billing')} onClick={() => navigate('/billing')}>
              <CreditCard size={17} strokeWidth={1.75} className={page === 'billing' ? 'text-primary' : ''} />套餐与升级</button>)}
            <button type="button" className={navItem(page === 'tickets')} onClick={() => navigate('/tickets')}>
              <span className="relative shrink-0">
                <LifeBuoy size={17} strokeWidth={1.75} className={page === 'tickets' ? 'text-primary' : ''} />
                {ticketUnread > 0 && <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-danger" />}
              </span>工单
              {ticketUnread > 0 && <span className="mono ml-auto rounded-full bg-[#d70015] px-1.5 text-xs font-medium leading-4 tabular-nums text-white">{ticketUnread}</span>}
            </button>
            {isStaff(user.role) && (
              <button type="button" className={navItem(page === 'admin')} onClick={() => navigate('/admin')}>
                <ShieldCheck size={17} strokeWidth={1.75} className={page === 'admin' ? 'text-primary' : ''} />管理后台</button>
            )}
          </>)}
        </nav>
        <div className="space-y-3 pt-3">
          {__FV_EDITION__ === 'pro' && quotaLine()}
          <ClipboardCapsule variant="sidebar" />
          <div className="fv-private flex min-w-0 items-center gap-2 px-1">
            <UserAvatar user={user} size={28} />
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-medium leading-tight"
                title={user.username || user.email}>{user.username || user.email}</span>
              {user.username && <span className="mono block truncate text-xs leading-tight text-sub">{user.email}</span>}
            </span>
          </div>
          <div className="flex items-center gap-1 px-1 pb-1">
            {__FV_EDITION__ !== 'demo' && (
            <button type="button" className="grid min-h-8 min-w-8 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text"
              title="锁定" aria-label="锁定" onClick={() => useVault.getState().lock()}>
              <Lock size={16} strokeWidth={1.75} /></button>)}
            {privacyFeature.enabled && (
            <button type="button" className={`grid min-h-8 min-w-8 place-items-center rounded-lg transition duration-150 active:scale-[0.98] ${privacy ? 'bg-primary/15 text-primary' : 'text-sub hover:bg-muted hover:text-text'}`}
              title="防窥模式" aria-label="防窥模式" aria-pressed={privacy}
              onClick={togglePrivacy}>
              {privacy ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}</button>)}
            {__FV_EDITION__ === 'pro' && bellButton(16)}
            <button type="button" className="grid min-h-8 min-w-8 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text disabled:opacity-50"
              title={syncing ? '同步中…' : `${lastSyncLabel(lastSyncAt)}，点击立即同步`}
              aria-label="立即同步" disabled={syncing} onClick={manualSync}>
              <RefreshCw size={16} strokeWidth={1.75} className={syncing ? 'animate-spin' : ''} /></button>
            <button type="button" className="grid min-h-8 min-w-8 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text"
              title="切换主题" aria-label="切换主题"
              onClick={onToggleTheme}>
              {theme === 'dark' ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}</button>
            {__FV_EDITION__ !== 'demo' && (
            <AsyncButton className="ml-auto grid min-h-8 min-w-8 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-danger/10 hover:text-danger-text disabled:opacity-50"
              title="退出" aria-label="退出" onClick={() => useVault.getState().logout()}>
              <LogOut size={16} strokeWidth={1.75} /></AsyncButton>)}
          </div>
        </div>
      </aside>
      <ColumnSplitter column="left" label="调节侧边栏宽度" />

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="fv-glass z-20 flex shrink-0 items-center gap-0.5 border-b border-hairline px-3 pb-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))] md:hidden">
          <span className="mr-auto flex items-center gap-2">
            <PrismLogo syncing={syncing} offline={offline} glow={unlockGlow} size={28} />
            <span className="font-display font-semibold tracking-[-0.022em] max-[440px]:hidden">FacetVault</span>
          </span>
          <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub hover:bg-muted" aria-label="回收站"
            onClick={() => navigate('/trash')}><Trash2 size={17} strokeWidth={1.75} /></button>
          {__FV_EDITION__ === 'pro' && (<>
            <button type="button" className="relative grid min-h-11 min-w-11 place-items-center rounded-lg text-sub hover:bg-muted" aria-label="工单"
              onClick={() => navigate('/tickets')}><LifeBuoy size={17} strokeWidth={1.75} />
              {ticketUnread > 0 && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-danger" />}</button>
            {isStaff(user.role) && (
              <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub hover:bg-muted" aria-label="管理后台"
                onClick={() => navigate('/admin')}><ShieldCheck size={17} strokeWidth={1.75} /></button>
            )}
          </>)}
          {privacyFeature.enabled && (
          <button type="button" className={`grid min-h-11 min-w-11 place-items-center rounded-lg transition ${privacy ? 'bg-primary/15 text-primary' : 'text-sub hover:bg-muted'}`}
            title="防窥模式" aria-label="防窥模式" aria-pressed={privacy} onClick={togglePrivacy}>
            {privacy ? <EyeOff size={17} strokeWidth={1.75} /> : <Eye size={17} strokeWidth={1.75} />}</button>)}
          {__FV_EDITION__ === 'pro' && bellButton(17)}
          <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub hover:bg-muted" aria-label="主题"
            onClick={onToggleTheme}>
            {theme === 'dark' ? <Sun strokeWidth={1.75} size={17} /> : <Moon strokeWidth={1.75} size={17} />}</button>
          {__FV_EDITION__ !== 'demo' && (<>
          <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub hover:bg-muted" aria-label="锁定"
            onClick={() => useVault.getState().lock()}><Lock strokeWidth={1.75} size={17} /></button>
          <AsyncButton className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub hover:bg-muted disabled:opacity-50" aria-label="退出"
            onClick={() => useVault.getState().logout()}><LogOut strokeWidth={1.75} size={17} /></AsyncButton>
          </>)}
        </div>
        {offline && (
          <div className="flex shrink-0 items-center gap-2 border-b border-hairline bg-warn/10 px-4 py-2 text-sm text-warn-text" role="status">
            <WifiOff size={15} strokeWidth={1.75} className="shrink-0" />
            离线模式，联网后自动同步
          </div>
        )}
        {__FV_EDITION__ === 'pro' && !offline && user.planExpired && (
          <div className="flex shrink-0 items-center gap-2 border-b border-hairline bg-warn/10 px-4 py-2 text-sm text-warn-text" role="status">
            <TriangleAlert size={15} strokeWidth={1.75} className="shrink-0" />
            <span className="min-w-0 flex-1">套餐已到期，续费后恢复新增</span>
            {(user as any).upgradeEntryEnabled !== false && (
            <button type="button" className="fv-textbtn inline-flex min-h-11 shrink-0 items-center px-2 font-medium text-primary transition duration-150 md:min-h-8"
              onClick={() => showUpgrade('套餐已到期，续费后恢复新增')}>续费升级</button>)}
          </div>
        )}
        {__FV_EDITION__ === 'pro' && (() => {
          const ann = notifications.find((n) => n.kind === 'announcement' && !n.readAt);
          if (!ann || offline) return null;
          const warn = ann.level === 'warning';
          return (
            <div className={`flex shrink-0 items-start gap-2 border-b px-4 py-2 text-sm ${warn
              ? 'border-warn/30 bg-warn/10 text-warn-text'
              : 'border-hairline bg-primary/[0.06] text-text'}`} role="status">
              <Megaphone size={15} strokeWidth={1.75} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1"><span className="font-medium">{ann.title}</span>
                <span className="text-sub"> · {ann.body}</span></span>
              <button type="button" aria-label="关闭公告" title="关闭公告"
                className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
                onClick={() => useVault.getState().markNotificationRead(ann.id)}>
                <X size={15} strokeWidth={1.75} /></button>
            </div>
          );
        })()}
        {__FV_EDITION__ === 'pro' && StorageStatusBanner && (
          <Suspense fallback={null}><StorageStatusBanner /></Suspense>)}
        {__FV_EDITION__ === 'pro' && StorageStatusBanner
          && (user as any)[STORAGE_STATUS_KEY] === STORAGE_EXIT_ONLY
          && ['accounts', 'totp', 'security', 'identities', 'trash']
            .includes(page) ? (
          <Suspense fallback={<PageLoading />}>
            <StorageStatusBanner replace /></Suspense>
        ) : (<>
        {page === 'accounts' && <AccountsPage />}
        {page === 'totp' && (totpFeature.enabled ? <TotpPage />
          : <LockedPage feature="vault_totp" />)}
        {page === 'security' && (secEntry.enabled
          ? <Suspense fallback={<PageLoading />}><SecurityPage /></Suspense>
          : <LockedPage feature={secLockedKey} />)}
        {page === 'identities' && <IdentitiesPage detailId={route.page === 'identities' ? route.identityId : null} />}
        {page === 'trash' && <Suspense fallback={<PageLoading />}><TrashPage /></Suspense>}
        {page === 'settings' && <SettingsPage tab={route.page === 'settings' ? route.tab : 'security'} />}
        {__FV_EDITION__ === 'pro' && page === 'shared' && SharedVaultsPage && <Suspense fallback={<PageLoading />}><SharedVaultsPage /></Suspense>}
        {__FV_EDITION__ === 'pro' && page === 'billing' && BillingPage && <Suspense fallback={<PageLoading />}><BillingPage /></Suspense>}
        {__FV_EDITION__ === 'pro' && page === 'tickets' && TicketsPage && <Suspense fallback={<PageLoading />}><TicketsPage /></Suspense>}
        {__FV_EDITION__ === 'pro' && page === 'admin' && isStaff(user.role) && AdminPage && <Suspense fallback={<PageLoading />}><AdminPage /></Suspense>}
        </>)}
      </main>

      <nav className="fv-glass fixed inset-x-0 bottom-0 z-30 flex border-t border-hairline md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} aria-label="主导航">
        {mobileNav.map((n) => (
          <button type="button" key={n.key} aria-current={n.active ? 'page' : undefined}
            onClick={() => {
              if (n.key === 'security' && !secEntry.enabled) {
                if (secLockedFeature) void secLockedFeature.goUpgrade();
              } else if (n.feature === 'vault_totp' && !totpFeature.enabled)
                void totpFeature.goUpgrade();
              else n.go(); }}
            className={`relative flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 py-2 text-xs transition duration-150 ${n.active ? 'font-medium text-primary' : 'text-sub'}`}>
            <n.icon size={18} strokeWidth={1.75} />{n.label}
            {n.key === 'security' && auditFeature.enabled && redCount > 0 && (
              <span className="mono absolute right-[calc(50%-18px)] top-1 rounded-full bg-[#d70015] px-1.5 text-xs font-medium leading-4 tabular-nums text-white">{redCount}</span>
            )}
          </button>
        ))}
      </nav>

      {__FV_EDITION__ === 'pro' && <Modal open={notifOpen} onClose={() => setNotifOpen(false)} title="通知">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-sm tabular-nums text-sub">{unreadCount > 0 ? `${unreadCount} 条未读` : '暂无未读'}</span>
          {unreadCount > 0 && (
            <AsyncButton className={btnGhost}
              onClick={() => useVault.getState().markNotificationsRead()}>全部标为已读</AsyncButton>
          )}
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {notifications.map((n) => (
            <div key={n.id} className="flex gap-2.5 border-b border-hairline py-2.5 last:border-0">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-danger'}`} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-sm ${n.readAt ? 'text-sub' : 'font-medium'}`}>{n.title}
                    {n.kind === 'announcement' && (
                      <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-xs font-medium ${n.level === 'warning'
                        ? 'bg-warn/15 text-warn-text' : 'bg-primary/10 text-primary'}`}>公告</span>
                    )}</span>
                  <span className="shrink-0 text-xs tabular-nums text-sub">{new Date(n.createdAt).toLocaleString()}</span>
                </div>
                <p className="mt-0.5 text-sm text-sub">{n.body}</p>
              </div>
            </div>
          ))}
          {notifications.length === 0 && <p className="py-4 text-sm text-sub">暂无通知</p>}
        </div>
      </Modal>}
      <IdentityModal editing={newIdentity} setEditing={setNewIdentity} />
      {commandFeature.enabled && <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)}
        onToggleTheme={onToggleTheme}
        onTogglePrivacy={togglePrivacy}
        onNewAccount={() => {
          // Preserve facet context: creating from an identity page defaults
          // the new account into that identity.
          if (route.page === 'identities' && route.identityId)
            sessionStorage.setItem('fv-new-identity', route.identityId);
          navigate('/accounts');
          setTimeout(() => dispatchEvent(new Event('fv-new-account')), 50);
        }} />}
      <VerifyHost />
      {__FV_EDITION__ === 'pro' && <UpgradeHost />}
      <ClipboardCapsule />
    </div>
  );
  if (!VaultSecurityGate) return main;
  return (
    <Suspense fallback={main}>
      <VaultSecurityGate fallback={(<>
        <SettingsPage tab="security" />
        <VerifyHost />{__FV_EDITION__ === 'pro' && <UpgradeHost />}
      </>)}>{main}</VaultSecurityGate>
    </Suspense>
  );
}

/** Direct-route landing for a locked module: hide mode bounces to
 *  accounts, lock mode shows the upgrade entry. */
function LockedPage({ feature }: { feature: FeatureKey }) {
  const f = useFeature(feature);
  useEffect(() => {
    if (!f.enabled && f.display === 'hide') navigate('/accounts');
  }, [f.enabled, f.display]);
  if (f.enabled || f.display === 'hide') return null;
  return (
    <div className="mx-auto w-full max-w-[660px] px-4 py-10">
      <FeatureGate feature={feature}><span /></FeatureGate>
    </div>
  );
}

/** Demo top capsule: sample-data notice, one-tap reset, and outbound
 *  links configured via VITE_DEMO_OPEN_SOURCE_URL /
 *  VITE_PRO_SITE_URL (pro site; defaults to the hosted pro Pages
 *  origin, VITE_DEMO_FULL_EDITION_URL kept as legacy alias). */
function DemoCapsule() {
  const [resetting, setResetting] = useState(false);
  const openSourceUrl = safeHttpUrl(import.meta.env.VITE_OSS_REPO_URL
    ?? import.meta.env.VITE_DEMO_OPEN_SOURCE_URL);
  const fullUrl = safeHttpUrl(import.meta.env.VITE_PRO_SITE_URL
    ?? import.meta.env.VITE_DEMO_FULL_EDITION_URL
    ?? 'https://facetvault-pro-web.pages.dev');
  const linkCls = 'inline-flex min-h-11 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary transition duration-150 active:scale-[0.98] hover:bg-hover md:min-h-8';
  return (
    <div className="fv-glass fixed left-1/2 top-[calc(0.5rem+env(safe-area-inset-top))] z-40 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto whitespace-nowrap rounded-full border border-hairline py-0.5 pl-3.5 pr-1 shadow-[0_8px_28px_rgba(0,0,0,0.14)]"
      role="status" aria-label="演示模式">
      <span className="text-[13px] font-medium">演示模式</span>
      <span className="hidden text-xs text-sub sm:inline">示例数据 · 刷新即还原</span>
      <button type="button" disabled={resetting}
        className="inline-flex min-h-11 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium transition duration-150 active:scale-[0.98] hover:bg-hover disabled:opacity-50 md:min-h-8"
        onClick={async () => {
          if (!demoTransport || resetting) return;
          setResetting(true);
          try {
            const { user, dek, wrappedDek } = await demoTransport.reset();
            await idb.idbClearUser(user.id).catch(() => {});
            await useVault.getState().setSession(user, dek, wrappedDek);
            navigate('/accounts');
            toast('演示数据已重置');
          } catch { toast('重置失败，请刷新页面'); }
          finally { setResetting(false); }
        }}>
        <RotateCcw size={14} strokeWidth={1.75} className={resetting ? 'animate-spin' : ''} />
        重置演示数据</button>
      {openSourceUrl && (
        <a className={linkCls} href={openSourceUrl} target="_blank" rel="noreferrer">
          开源自部署<ExternalLink size={13} strokeWidth={1.75} /></a>)}
      {fullUrl && (
        <a className={linkCls} href={fullUrl} target="_blank" rel="noreferrer">
          体验完整版<ExternalLink size={13} strokeWidth={1.75} /></a>)}
    </div>
  );
}

/** Geometric prism logo with lightweight state language. */
function PrismLogo({ syncing, offline, glow, size = 32 }: {
  syncing?: boolean; offline?: boolean; glow?: boolean; size?: number;
}) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden
      className={`${syncing ? 'fv-logo-syncing' : ''} ${offline ? 'fv-logo-offline' : ''} ${glow ? 'fv-logo-glow' : ''}`}>
      <defs>
        <linearGradient id={`fv-prism-${gid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#0071e3" /><stop offset="100%" stopColor="#2997ff" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="28" height="28" rx="8" fill={`url(#fv-prism-${gid})`} />
      <path d="M16 7 L24 23 H8 Z" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M16 7 V23 M16 15 L24 23 M16 15 L8 23" stroke="#fff" strokeWidth="1.2" opacity=".75" />
    </svg>
  );
}
