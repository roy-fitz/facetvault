import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Search, Plus, MoreHorizontal, X, ChevronDown, ChevronRight, KeyRound, Star,
  ExternalLink, Upload, ShieldCheck, Printer, CheckSquare, Layers, Pencil,
} from 'lucide-react';
import type { AccountPayload, IconOverride } from '@facetvault/shared';
import { normalizeServiceKey } from '@facetvault/shared';
import { useVault, type Decrypted } from '../stores/vault.js';
import { api } from '../lib/api.js';
import { encryptEntity } from '../crypto/index.js';
import { computeTotp } from '../crypto/totp.js';
import { navigate } from '../lib/router.js';
import { safeHttpUrl } from '../lib/safeUrl.js';
import { sortAccounts, SORT_LABELS, type SortMode } from '../lib/sort.js';
import { cloneAccountPayload } from '../lib/clone.js';
import { accountMatchesQuery } from '../lib/search.js';
import { bulkRowError } from '../lib/bulk.js';
import { AccountForm, CopyBtn, ConfirmModal, toast, download, copyText, GatedMenuItem } from '../components/shared.js';
import { useFeature } from '../modules/featureGate.js';
import { IconPicker, iconOverrideLabel } from '../components/iconPicker.js';
import { AccountDetail, AccountDrawer } from '../components/detail.js';
import { requestMasterVerify, showUpgrade } from '../components/verify.js';
import {
  Modal, StatusBadge, Empty, inputCls, btnPrimary, btnPrimaryCompact, btnGhost, Field, AsyncButton,
  modalFooterCls, Checkbox, ServiceBadge, IdentityEmblem, sectionTitleCls,
} from '../components/ui/index.js';
import { AppleSelect } from '../components/appleControls.js';
import { emptyAccount } from '../lib/emptyAccount.js';
import { ColumnSplitter, useLayoutWidths } from '../components/splitter.js';
import { THREE_COLUMN_MIN_WIDTH } from '../lib/layout.js';
import { recordRecentAccount } from '../lib/localPrefs.js';
import { proSecurityCopy } from '../lib/editionRegistry.js';
import { useDismissableLayer } from '../components/dismiss.js';
import {
  normalizeShortcuts, shortcutMatches, shortcutActive, comboHasModifier,
  navigateDirection, formatShortcut, isMacPlatform, SHORTCUT_META,
} from '../lib/shortcuts.js';
import { SHORTCUT_IDS } from '@facetvault/shared';

export { AccountDrawer };

const menuItemCls = 'flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition duration-150 hover:bg-muted disabled:opacity-50 md:min-h-8';

export function AccountsPage() {
  const accounts = useVault((s) => s.accounts);
  return <AccountWorkspace scopeAccounts={accounts.filter((a) => !a.deletedAt)}
    scopeKey="all" title="全部账号" guide />;
}

/**
 * Three-column workspace core: compact middle account stream (320px default,
 * drag-resizable 260–460px with a >=420px detail-pane guardrail) +
 * resident detail canvas. Reused by all-accounts and identity workbench.
 */
export function AccountWorkspace({ scopeAccounts, scopeKey, title, identityId, identityName, menuExtra, plusMenuExtra, rightEmpty, guide, autoSelect = true, focusRequest }: {
  scopeAccounts: Decrypted<AccountPayload>[];
  scopeKey: string; title: string;
  identityId?: string;
  identityName?: string;
  menuExtra?: ReactNode;
  plusMenuExtra?: ReactNode | ((close: () => void) => ReactNode);
  rightEmpty?: ReactNode;
  guide?: boolean; autoSelect?: boolean;
  /** External jump (identity overview preview): select + open drawer
   *  on narrow screens. Nonce allows re-focusing the same account. */
  focusRequest?: { id: string; nonce: number } | null;
}) {
  const layoutWidths = useLayoutWidths();
  const { identities, assets, links, prefs, user, offline } = useVault();
  const vaultTotpOn = useFeature('vault_totp').enabled;
  const bulkFeature = useFeature('bulk_import_export');
  const shortcutsFeature = useFeature('command_shortcuts');
  const emergencyFeature = useFeature('emergency_kit');
  const sync = useVault((s) => s.sync);
  const saveAccount = useVault((s) => s.saveAccount);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'grouped' | 'flat'>(prefs.defaultAccountView);
  const [statusFilter, setStatusFilter] = useState('');
  const [identityFilter, setIdentityFilter] = useState('');
  const [batchMode, setBatchMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [detailId, setDetailId] = useState<string | null>(() => scopeKey === 'all' ? sessionStorage.getItem('fv-focus-account') : null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<Decrypted<AccountPayload> | 'new' | { clone: AccountPayload; identityIds: string[] } | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>(() => (localStorage.getItem('fv-sort') as SortMode) || 'pinned_recent');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [batchModal, setBatchModal] = useState<string | null>(null);
  const [confirmTrash, setConfirmTrash] = useState<string[] | null>(null);
  const [plusMenu, setPlusMenu] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  const [guideDismissed, setGuideDismissed] = useState(() => localStorage.getItem('fv-guide-dismissed') === '1');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [editingGroupKey, setEditingGroupKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const shortcutsRef = useRef<HTMLDivElement>(null);
  // Unified dismiss stack: outside press closes without eating the
  // click; Escape closes only the topmost layer.
  useDismissableLayer(plusMenu, () => setPlusMenu(false), [plusMenuRef]);
  useDismissableLayer(moreMenu, () => setMoreMenu(false), [moreMenuRef]);
  useDismissableLayer(shortcutsOpen, () => setShortcutsOpen(false),
    [shortcutsRef], { pointerClose: false });
  const shortcuts = useMemo(
    () => normalizeShortcuts(prefs.shortcuts), [prefs.shortcuts]);

  const activeIdentities = identities.filter((i) => !i.deletedAt);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = scopeAccounts.filter((a) => {
      const p = a.payload;
      if (statusFilter && p.statusId !== statusFilter) return false;
      if (identityFilter && !links.some((l) => l.identityId === identityFilter && l.accountId === a.id)) return false;
      if (!q) return true;
      const assetNames = assets.filter((x) => x.ownerType === 'account' && x.ownerId === a.id && !x.deletedAt)
        .map((x) => x.payload.name).join(' ');
      return accountMatchesQuery(
        [p.service, p.account, p.platformId, p.username, p.recoveryEmail, p.notes, assetNames], p.url, q);
    });
    return sortAccounts(list, sortMode);
  }, [scopeAccounts, query, statusFilter, identityFilter, links, assets, sortMode]);

  const groups = useMemo(() => {
    const pinned = filtered.filter((a) => a.payload.pinned);
    const rest = filtered.filter((a) => !a.payload.pinned);
    const map = new Map<string, Decrypted<AccountPayload>[]>();
    for (const a of rest) {
      const k = a.payload.serviceKey || 'uncategorized';
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(a);
    }
    const out: [string, Decrypted<AccountPayload>[]][] = [];
    if (pinned.length) out.push(['__pinned', pinned]);
    out.push(...[...map.entries()].sort((a, b) => b[1].length - a[1].length));
    return out;
  }, [filtered]);

  // Rows actually on screen: in grouped mode, collapsed groups are skipped
  // by ↑/↓ navigation (flat / non-default sort renders `filtered` as-is).
  const visibleAccounts = useMemo(() => (
    view === 'grouped' && sortMode === 'pinned_recent'
      ? groups.flatMap(([key, items]) => collapsed.has(key) ? [] : items)
      : filtered
  ), [view, sortMode, groups, collapsed, filtered]);

  const detail = scopeAccounts.find((a) => a.id === detailId)
    ?? useVault.getState().accounts.find((a) => a.id === detailId && !a.deletedAt);
  const statusOf = (id: string) => prefs.statuses.find((s) => s.id === id) ?? prefs.statuses[0];
  const effMaxAccounts = user?.effectiveMaxAccounts ?? user?.maxAccounts ?? -1;
  const quotaFull = !!user && effMaxAccounts !== -1
    && useVault.getState().accounts.filter((a) => !a.deletedAt).length >= effMaxAccounts;
  const hasFilter = !!(query || statusFilter || identityFilter);
  // New accounts default to the identity workbench scope, else the identity
  // selected in the prism capsule row / identity filter.
  const defaultNewIdentityId = identityId ?? (identityFilter || undefined);
  const defaultNewIdentityName = identityName
    ?? activeIdentities.find((i) => i.id === defaultNewIdentityId)?.payload.name;

  // Default-select first account for the resident canvas (desktop).
  useEffect(() => {
    if (autoSelect && !detail && filtered.length) setDetailId(filtered[0].id);
    if (detailId && sessionStorage.getItem('fv-focus-account') === detailId)
      sessionStorage.removeItem('fv-focus-account');
  }, [filtered, detail, detailId, autoSelect]);

  useEffect(() => {
    if (!focusRequest) return;
    if (!scopeAccounts.some((a) => a.id === focusRequest.id)) return;
    recordRecentAccount(user?.id, focusRequest.id);
    setDetailId(focusRequest.id);
    if (window.innerWidth < THREE_COLUMN_MIN_WIDTH) setDrawerOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  const selectAccount = (id: string, openDrawer = true) => {
    recordRecentAccount(user?.id, id);
    setDetailId(id);
    if (openDrawer && window.innerWidth < THREE_COLUMN_MIN_WIDTH) setDrawerOpen(true);
  };

  // Workspace shortcuts read the customizable prefs. Escape for menus /
  // modals / the help overlay is owned by the unified dismiss stack
  // (top layer only); here Escape only unwinds drawer, then batch mode,
  // one level per press. Modifier combos work while typing (lock);
  // plain keys ('?', arrows) never fire from inputs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (drawerOpen) { setDrawerOpen(false); return; }
        if (batchMode) { setBatchMode(false); setSelected(new Set()); }
        return;
      }
      // command_shortcuts module off: no workspace hotkeys at all
      // (Escape unwinding above stays, it is not a shortcut feature).
      if (!shortcutsFeature.enabled) return;
      const sc = normalizeShortcuts(useVault.getState().prefs.shortcuts);
      const t = (document.activeElement as HTMLElement | null) ?? (e.target as HTMLElement | null);
      const typing = !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable));
      const modalOpen = !!(editing || bulkOpen || batchModal || confirmTrash || drawerOpen
        || document.querySelector('[role="dialog"]:not([data-shortcuts-overlay]), [role="alertdialog"]'));
      // Lock works even from inputs when bound to a modifier combo
      // (default ⌘/Ctrl+Shift+L); preventDefault beats the browser.
      if (shortcutMatches(sc, 'lockVault', e)
        && (!typing || comboHasModifier(sc.items.lockVault.key))) {
        e.preventDefault(); useVault.getState().lock(); return;
      }
      if (typing || modalOpen) return;
      if (shortcutMatches(sc, 'copyPassword', e) || shortcutMatches(sc, 'copyUsername', e)) {
        const cur = filtered.find((a) => a.id === detailId) ?? detail;
        if (!cur) return;
        e.preventDefault();
        recordRecentAccount(useVault.getState().user?.id, cur.id);
        if (shortcutMatches(sc, 'copyPassword', e)) {
          if (cur.payload.password) void copyText(cur.payload.password, '密码');
        } else {
          const id = cur.payload.account || cur.payload.username;
          if (id) void copyText(id, '登录 ID');
        }
        return;
      }
      if (shortcutMatches(sc, 'showHelp', e)) {
        e.preventDefault(); setShortcutsOpen((v) => !v); return;
      }
      if (!shortcutActive(sc, 'navigateList')) return;
      const dir = navigateDirection(sc.items.navigateList.key, e);
      if (!dir) return;
      if (plusMenu || moreMenu) return;
      // Any open modal / drawer owns the keyboard; the resident detail
      // canvas is not a dialog, so clicking it still allows switching.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (!visibleAccounts.length) return;
      e.preventDefault();
      const idx = visibleAccounts.findIndex((a) => a.id === detailId);
      const nextIdx = idx === -1
        ? (dir === 1 ? 0 : visibleAccounts.length - 1)
        : Math.min(visibleAccounts.length - 1, Math.max(0, idx + dir));
      const next = visibleAccounts[nextIdx];
      if (next) {
        recordRecentAccount(useVault.getState().user?.id, next.id);
        setDetailId(next.id);
        requestAnimationFrame(() => listRef.current
          ?.querySelector(`[data-account-id="${next.id}"]`)
          ?.scrollIntoView({ block: 'nearest' }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtered, visibleAccounts, detailId, detail, editing, bulkOpen, batchModal, confirmTrash, batchMode, drawerOpen, plusMenu, moreMenu, shortcutsFeature.enabled]);

  const toggleSelect = (id: string) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };
  const startNew = () => {
    setPlusMenu(false);
    if (offline) { toast('离线只读模式：联网后可新建'); return; }
    if (quotaFull) {
      if (__FV_EDITION__ === 'pro') showUpgrade(user?.planExpired ? '套餐已到期，现有数据可正常查看，续费后恢复新增'
        : `账号配额已达上限（${effMaxAccounts} 个）`);
      return;
    }
    setEditing('new');
  };
  useEffect(() => {
    const onNew = () => {
      const pendingIdentity = sessionStorage.getItem('fv-new-identity');
      if (pendingIdentity) {
        sessionStorage.removeItem('fv-new-identity');
        if (activeIdentities.some((i) => i.id === pendingIdentity))
          setIdentityFilter(pendingIdentity);
      }
      startNew();
    };
    addEventListener('fv-new-account', onNew);
    return () => removeEventListener('fv-new-account', onNew);
  });
  const startClone = (a: Decrypted<AccountPayload>) => {
    if (offline) { toast('离线只读模式：联网后可新建'); return; }
    if (quotaFull) {
      if (__FV_EDITION__ === 'pro') showUpgrade(user?.planExpired ? '套餐已到期，现有数据可正常查看，续费后恢复新增'
        : `账号配额已达上限（${effMaxAccounts} 个）`);
      return;
    }
    const identityIds = links.filter((l) => l.accountId === a.id
      && activeIdentities.some((i) => i.id === l.identityId)).map((l) => l.identityId);
    setDrawerOpen(false);
    setEditing({ clone: cloneAccountPayload(a.payload), identityIds });
  };

  async function batchUpdate(mutator: (p: AccountPayload) => AccountPayload) {
    const { user: u, dek } = useVault.getState();
    if (!u || !dek) return;
    const all = useVault.getState().accounts;
    const items = [];
    for (const id of selected) {
      const acc = all.find((a) => a.id === id);
      if (!acc) continue;
      items.push({ id, ...(await encryptEntity(dek, u.id, 'account', id, mutator({ ...acc.payload }))),
        expectedVersion: acc.version });
    }
    for (let i = 0; i < items.length; i += 50)
      await api('/vault/accounts/batch', { method: 'POST', body: { action: 'update', items: items.slice(i, i + 50) } });
    setSelected(new Set()); setBatchMode(false);
    await sync(); toast('批量操作完成');
  }
  async function batchExport(format: string) {
    if (!bulkFeature.enabled) return;
    if (user?.canExport === false) { toast(__FV_EDITION__ === 'pro' ? '管理员已禁用导出' : '导出已被禁用'); return; }
    if (!(await requestMasterVerify('批量导出所选账号'))) return;
    const all = useVault.getState().accounts;
    const items = [...selected].map((id) => all.find((a) => a.id === id)).filter(Boolean)
      .map((a) => ({ account: a!.payload,
        assets: assets.filter((x) => x.ownerType === 'account' && x.ownerId === a!.id && !x.deletedAt).map((x) => x.payload) }));
    const stamp = new Date().toISOString().slice(0, 10);
    const { exportAppleCsv, exportBitwardenJson, exportChromeCsv, exportGenericCsv } = await import('../importers/index.js');
    if (format === 'apple') download(`facetvault-apple-${stamp}.csv`, exportAppleCsv(items, prefs.statuses), 'text/csv');
    else if (format === 'chrome') download(`facetvault-chrome-${stamp}.csv`, exportChromeCsv(items, prefs.statuses), 'text/csv');
    else if (format === 'bitwarden') download(`facetvault-bitwarden-${stamp}.json`, exportBitwardenJson(items), 'application/json');
    else download(`facetvault-generic-${stamp}.csv`, exportGenericCsv(items.map((i) => i.account), prefs.statuses), 'text/csv');
    setBatchModal(null);
  }

  const row = (a: Decrypted<AccountPayload>) => {
    const p = a.payload; const st = statusOf(p.statusId);
    const isDetail = a.id === detailId;
    // vault_totp off: stored secret stays (KeyRound marker), the
    // copy-code entry is gone.
    const totp = vaultTotpOn && p.totpSecret ? computeTotp(p.totpSecret, p.account, p.service) : null;
    return (
      <div key={a.id} data-account-id={a.id} role="button" tabIndex={0}
        aria-label={`${p.service} ${p.account}`}
        className={`group relative mx-2 flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 leading-snug transition ${
          isDetail ? 'bg-hover dark:bg-white/[0.08]' : 'hover:bg-hover/70 dark:hover:bg-white/[0.05]'}`}
        onClick={() => (batchMode ? toggleSelect(a.id) : selectAccount(a.id))}
        onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); batchMode ? toggleSelect(a.id) : selectAccount(a.id); } }}>
        <span className={`shrink-0 overflow-hidden transition-all duration-200 ${batchMode ? 'w-11 opacity-100 md:w-8' : 'w-0 opacity-0'}`}>
          <Checkbox checked={selected.has(a.id)} onChange={() => toggleSelect(a.id)} ariaLabel="选择账号" />
        </span>
        <ServiceBadge service={p.service} serviceKey={p.serviceKey} size={28} url={p.url} override={p.iconOverride} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="fv-private truncate text-sm font-medium leading-snug" title={p.service}>{p.service}</span>
            <button type="button" aria-label={p.pinned ? '取消置顶' : '置顶'} title={p.pinned ? '取消置顶' : '置顶'}
              disabled={offline}
              className={`-mx-1 grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg transition md:mx-0 md:min-h-8 md:min-w-8 ${p.pinned ? '' : 'opacity-0 group-hover:opacity-100'}`}
              onClick={async (e) => { e.stopPropagation(); await saveAccount(a.id, { ...p, pinned: !p.pinned }); }}>
              <Star strokeWidth={1.75} size={12} className={p.pinned ? 'fill-warn text-warn' : 'text-sub'} /></button>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: st.color }} title={st.label} />
            {p.totpSecret && <KeyRound strokeWidth={1.75} size={12} className="shrink-0 text-sub" />}
          </div>
          <div className="fv-private mono truncate text-xs leading-snug text-sub" title={p.account || p.username || p.platformId || undefined}>{p.account || p.username || p.platformId || '—'}</div>
        </div>
        {!batchMode && (
          <div className="hidden shrink-0 items-center transition-opacity md:flex md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100"
            onClick={(e) => { e.stopPropagation(); recordRecentAccount(user?.id, a.id); }}>
            {p.account && <CopyBtn text={p.account} label="账号" icon="user" />}
            {p.password && <CopyBtn text={p.password} label="密码" icon="key" />}
            {totp && (
              <button type="button" aria-label="复制验证码"
                title={prefs.clipboardClearSeconds > 0
                  ? `复制验证码（${prefs.clipboardClearSeconds} 秒后自动清空剪贴板）`
                  : '复制验证码'}
                className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
                onClick={() => copyText(totp.code, '验证码')}>
                <ShieldCheck size={16} strokeWidth={1.75} /></button>
            )}
            {safeHttpUrl(p.url) && p.password && (
              <button type="button" title="复制密码并打开网站" aria-label="复制密码并打开网站"
                className="hidden min-h-8 min-w-8 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:grid"
                onClick={async () => { await copyText(p.password, '密码'); window.open(safeHttpUrl(p.url), '_blank', 'noopener'); }}>
                <ExternalLink size={16} strokeWidth={1.75} /></button>
            )}
          </div>
        )}
      </div>
    );
  };

  const detailNode = detail ? (
    <AccountDetail account={detail} hideFooter={batchMode}
      onEdit={() => setEditing(detail)}
      onTrash={() => setConfirmTrash([detail.id])}
      onClone={() => startClone(detail)}
      onSelectAccount={(id) => selectAccount(id)} />
  ) : null;

  return (
    <div className="flex min-h-0 flex-1" key={scopeKey}>
      {/* Middle: compact account stream */}
      <section className="relative flex w-full min-w-0 flex-col border-r border-hairline bg-list lg:w-[var(--fv-middle-width)] lg:shrink-0"
        style={{ '--fv-middle-width': `${layoutWidths.middle}px` } as React.CSSProperties}>
        <div className="fv-glass relative z-20 shrink-0 border-b border-hairline px-2.5 pb-2.5 pt-3">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search strokeWidth={1.75} size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sub" />
              <input id="fv-account-search"
                className="h-11 w-full rounded-lg border border-transparent bg-hover/70 pl-8 pr-14 text-base text-text placeholder:text-faint md:h-9 md:text-sm dark:bg-white/[0.08]"
                placeholder="搜索账号、服务或备注" value={query}
                onChange={(e) => setQuery(e.target.value)} />
              {query
                ? <button type="button" aria-label="清空搜索" onClick={() => setQuery('')}
                    className="absolute right-0.5 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-sub transition hover:bg-muted hover:text-text md:right-1 md:min-h-8 md:min-w-8"><X strokeWidth={1.75} size={14} /></button>
                : shortcutActive(shortcuts, 'commandPalette')
                  && (shortcutsFeature.enabled || shortcutsFeature.display === 'lock') && (
                  <button type="button"
                    aria-label={shortcutsFeature.enabled ? '打开命令面板' : '命令面板未开通，升级套餐解锁'}
                    title={shortcutsFeature.enabled ? '命令面板' : '命令面板未开通，升级套餐解锁'}
                    onClick={() => shortcutsFeature.enabled
                      ? dispatchEvent(new Event('fv-command-palette'))
                      : void shortcutsFeature.goUpgrade()}
                    className="fv-textbtn absolute right-1 top-1/2 hidden min-h-8 min-w-11 -translate-y-1/2 rounded-lg bg-surface px-2 text-[11px] leading-none text-sub transition duration-150 hover:text-text md:block dark:bg-white/[0.08]">
                    {formatShortcut(shortcuts.items.commandPalette.key, isMacPlatform())}</button>)}
            </div>
            <div className="relative" ref={plusMenuRef}>
              <div className="flex overflow-hidden rounded-lg bg-primary-solid text-white">
                <button type="button" aria-label="新建" title="新建账号"
                  className="grid min-h-11 min-w-11 place-items-center transition hover:bg-white/10 md:min-h-9 md:min-w-9" onClick={startNew}>
                  <Plus size={16} strokeWidth={1.75} /></button>
                <button type="button" aria-label="新建菜单" title="更多新建方式" aria-haspopup="menu" aria-expanded={plusMenu}
                  className="grid min-h-11 min-w-11 place-items-center border-l border-white/20 transition duration-150 active:scale-[0.98] hover:bg-white/10 md:min-h-9 md:min-w-8"
                  onClick={() => { setPlusMenu(!plusMenu); setMoreMenu(false); }}>
                  <ChevronDown size={12} strokeWidth={1.75} /></button>
              </div>
              {plusMenu && (
                <div role="menu" className="fv-menu fv-shadow-modal absolute right-0 top-full z-30 mt-1.5 w-48 rounded-[14px] bg-surface p-1">
                  <button type="button" className={menuItemCls} onClick={startNew}><Plus strokeWidth={1.75} size={15} />新建账号</button>
                  <GatedMenuItem feature="bulk_import_export" label="批量文本录入"
                    icon={Upload} className={menuItemCls}>
                    <button type="button" className={menuItemCls}
                      onClick={() => { setPlusMenu(false); setBulkOpen(true); }}>
                      <Upload strokeWidth={1.75} size={15} />批量文本录入</button>
                  </GatedMenuItem>
                  {plusMenuExtra && (typeof plusMenuExtra === 'function' ? plusMenuExtra(() => setPlusMenu(false)) : plusMenuExtra)}
                </div>
              )}
            </div>
            <div className="relative" ref={moreMenuRef}>
              <button type="button" aria-label="更多操作" title="更多操作" aria-haspopup="menu" aria-expanded={moreMenu}
                className="grid min-h-11 min-w-11 place-items-center rounded-lg border border-hairline text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-9 md:min-w-9"
                onClick={() => { setMoreMenu(!moreMenu); setPlusMenu(false); }}>
                <MoreHorizontal size={16} strokeWidth={1.75} /></button>
              {moreMenu && (
                <div role="menu" className="fv-menu fv-shadow-modal absolute right-0 top-full z-30 mt-1.5 w-60 rounded-[14px] bg-surface p-1">
                  <div className="flex gap-1 rounded-full bg-hover/70 p-0.5 dark:bg-white/[0.06]">
                    {([['grouped', '分组'], ['flat', '平铺']] as const).map(([v, label]) => (
                      <button key={v} type="button" aria-pressed={view === v}
                        className={`min-h-11 flex-1 rounded-full px-2 text-sm transition duration-150 active:scale-[0.98] md:min-h-8 ${view === v ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]' : 'text-sub hover:text-text'}`}
                        onClick={() => setView(v)}>{label}</button>
                    ))}
                  </div>
                  <div className="border-t border-hairline p-1">
                    <div className="px-2 pb-1 pt-1 text-xs font-medium text-sub">排序</div>
                    {(Object.keys(SORT_LABELS) as SortMode[]).map((m) => (
                      <button key={m} type="button" aria-pressed={sortMode === m}
                        className={`${menuItemCls} ${sortMode === m ? 'font-medium' : 'text-sub'}`}
                        onClick={() => { setSortMode(m); localStorage.setItem('fv-sort', m); }}>
                        <span className="w-4 text-center text-primary">{sortMode === m ? '✓' : ''}</span>
                        {SORT_LABELS[m]}</button>
                    ))}
                  </div>
                  {view === 'grouped' && sortMode === 'pinned_recent' && groups.length > 0 && (
                    <button type="button" className={menuItemCls}
                      onClick={() => {
                        const allCollapsed = groups.every(([key]) => collapsed.has(key));
                        setCollapsed(allCollapsed ? new Set() : new Set(groups.map(([key]) => key)));
                        setMoreMenu(false);
                      }}>
                      <Layers strokeWidth={1.75} size={15} />{groups.every(([key]) => collapsed.has(key)) ? '全部展开' : '全部折叠'}</button>
                  )}
                  <button type="button" className={menuItemCls} disabled={offline}
                    onClick={() => { setMoreMenu(false); setBatchMode(!batchMode); if (batchMode) setSelected(new Set()); }}>
                    <CheckSquare strokeWidth={1.75} size={15} />{batchMode ? '退出批量管理' : '批量管理'}</button>
                  {menuExtra}
                  <div className="space-y-2 border-t border-hairline p-2">
                    <Field label="状态筛选">
                      <AppleSelect value={statusFilter} onChange={setStatusFilter} ariaLabel="状态筛选"
                        options={[{ value: '', label: '全部状态' },
                          ...prefs.statuses.map((s) => ({ value: s.id, label: s.label }))]} /></Field>
                    {!identityId && (
                      <Field label="身份筛选">
                        <AppleSelect value={identityFilter} onChange={setIdentityFilter} ariaLabel="身份筛选"
                          options={[{ value: '', label: '全部身份' },
                            ...activeIdentities.map((i) => ({ value: i.id, label: i.payload.name }))]} /></Field>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
          {!identityId && activeIdentities.length > 0 && (
            <div className="mt-2 flex gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              role="tablist" aria-label="按身份筛选账号">
              <button type="button" role="tab" aria-selected={!identityFilter}
                className={`flex shrink-0 items-center gap-1.5 min-h-11 rounded-full border px-3 text-[13px] font-medium transition duration-150 active:scale-[0.98] md:min-h-8 ${!identityFilter
                  ? 'border-primary bg-primary/10 font-medium text-primary'
                  : 'border-hairline text-sub hover:bg-muted hover:text-text'}`}
                onClick={() => setIdentityFilter('')}>
                <Layers size={13} strokeWidth={1.75} />全部
                <span className="mono tabular-nums">{scopeAccounts.length}</span>
              </button>
              {activeIdentities.map((i) => {
                const active = identityFilter === i.id;
                const count = links.filter((l) => l.identityId === i.id
                  && scopeAccounts.some((a) => a.id === l.accountId)).length;
                return (
                  <button type="button" key={i.id} role="tab" aria-selected={active}
                    title={`只看「${i.payload.name}」的账号，新建账号默认归入此身份`}
                    className={`flex shrink-0 items-center gap-1.5 min-h-11 rounded-full border pl-1.5 pr-3 text-[13px] font-medium transition duration-150 active:scale-[0.98] md:min-h-8 ${active
                      ? 'border-primary bg-primary/10 font-medium text-primary'
                      : 'border-hairline text-sub hover:bg-muted hover:text-text'}`}
                    onClick={() => setIdentityFilter(active ? '' : i.id)}>
                    <IdentityEmblem icon={i.payload.icon} color={i.payload.color} size={18} />
                    <span className="max-w-28 truncate">{i.payload.name}</span>
                    <span className="mono tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="mt-2 flex items-center gap-2 px-0.5 text-xs text-sub">
            <span className="font-medium text-text">{title}</span>
            <span className="mono tabular-nums">{hasFilter ? `${filtered.length} / ${scopeAccounts.length}` : scopeAccounts.length} 个账号</span>
            {hasFilter && (
              <button type="button" className="fv-textbtn inline-flex min-h-11 items-center px-1 font-medium text-primary transition duration-150 md:min-h-8" onClick={() => { setQuery(''); setStatusFilter(''); setIdentityFilter(''); }}>
                重置筛选</button>
            )}
            {batchMode && (
              <span className="ml-auto flex items-center gap-2">
                <span className="tabular-nums">已选 {selected.size} 项</span>
                <button type="button" className="fv-textbtn inline-flex min-h-11 items-center px-1 font-medium text-primary transition duration-150 disabled:opacity-40 md:min-h-8" disabled={!filtered.length}
                  onClick={() => setSelected(
                    filtered.every((a) => selected.has(a.id)) ? new Set() : new Set(filtered.map((a) => a.id)))}>
                  {filtered.length > 0 && filtered.every((a) => selected.has(a.id)) ? '取消全选' : '全选'}</button>
              </span>
            )}
          </div>
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto pb-24 md:pb-16">
          {guide && scopeAccounts.length === 0 && !guideDismissed && (
            <div className="m-3 rounded-[12px] bg-surface p-4 fv-shadow-card">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[15px] font-semibold tracking-[-0.01em]">三步开始使用</span>
                <button type="button" aria-label="关闭引导" className="-my-2 -mr-2 grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
                  onClick={() => { localStorage.setItem('fv-guide-dismissed', '1'); setGuideDismissed(true); }}>
                  <X strokeWidth={1.75} size={14} /></button>
              </div>
              {[
                // Gated steps: hide drops the step, lock jumps to billing.
                ...(bulkFeature.enabled || bulkFeature.display === 'lock'
                  ? [{ icon: Upload,
                      text: bulkFeature.enabled
                        ? '导入已有密码（Apple / Bitwarden / Chrome）'
                        : '导入已有密码（升级解锁）',
                      go: bulkFeature.enabled
                        ? () => navigate('/settings?tab=import')
                        : () => void bulkFeature.goUpgrade() }]
                  : []),
                { icon: ShieldCheck, text: proSecurityCopy?.onboardingStep ?? '检查安全设置，保护密码库', go: () => navigate('/settings?tab=security') },
                ...(emergencyFeature.enabled || emergencyFeature.display === 'lock'
                  ? [{ icon: Printer,
                      text: emergencyFeature.enabled
                        ? '打印紧急恢复卡，离线保管' : '打印紧急恢复卡（升级解锁）',
                      go: emergencyFeature.enabled
                        ? () => navigate('/settings?tab=security')
                        : () => void emergencyFeature.goUpgrade() }]
                  : []),
              ].map((step, i) => (
                <button key={i} type="button" onClick={step.go}
                  className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm transition duration-150 hover:bg-muted md:min-h-9">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{i + 1}</span>
                  <step.icon size={15} strokeWidth={1.75} className="shrink-0 text-sub" />{step.text}
                </button>
              ))}
            </div>
          )}
          {filtered.length === 0 ? (
            <Empty icon={scopeAccounts.length === 0 ? KeyRound : Search}
              title={scopeAccounts.length === 0 ? '这里还没有账号' : '没有匹配的账号'}
              description={scopeAccounts.length === 0
                ? '新建第一个账号，或从设置里导入已有密码'
                : '换个关键词，或重置筛选再看看'}
              action={scopeAccounts.length === 0
                ? <button type="button" className={btnPrimaryCompact} onClick={startNew}>新建第一个账号</button>
                : <button type="button" className={btnPrimaryCompact}
                    onClick={() => { setQuery(''); setStatusFilter(''); setIdentityFilter(''); }}>重置筛选</button>} />
          ) : view === 'flat' || sortMode !== 'pinned_recent' ? (
            <div className="space-y-0.5 py-1.5">{filtered.map(row)}</div>
          ) : groups.map(([key, items]) => {
            const isCollapsed = collapsed.has(key);
            const allSelected = items.every((a) => selected.has(a.id));
            const isPinnedGroup = key === '__pinned';
            return (
              <div key={key} className="mt-3 first:mt-1">
                <div role="button" tabIndex={0} aria-expanded={!isCollapsed} aria-label={`${items[0].payload.service} 分组`}
                  className="group/grouphead mx-2 flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2.5 transition duration-150 md:min-h-9 hover:bg-hover/60 dark:hover:bg-white/[0.04]"
                  onClick={() => { const n = new Set(collapsed); isCollapsed ? n.delete(key) : n.add(key); setCollapsed(n); }}
                  onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const n = new Set(collapsed); isCollapsed ? n.delete(key) : n.add(key); setCollapsed(n); } }}>
                  {isCollapsed ? <ChevronRight strokeWidth={1.75} size={14} /> : <ChevronDown strokeWidth={1.75} size={14} />}
                  {batchMode && (
                    <Checkbox checked={allSelected} ariaLabel="全选本组" onChange={() => {
                      const n = new Set(selected);
                      items.forEach((a) => allSelected ? n.delete(a.id) : n.add(a.id));
                      setSelected(n);
                    }} />
                  )}
                  {isPinnedGroup
                    ? <><Star strokeWidth={1.75} size={13} className="fill-warn text-warn" /><span className={sectionTitleCls}>置顶</span></>
                    : <><ServiceBadge service={items[0].payload.service} serviceKey={key} size={20} url={items[0].payload.url} override={prefs.serviceIcons?.[key]} />
                        <span className={`${sectionTitleCls} truncate`}>{items[0].payload.service}</span></>}
                  <span className="text-xs tabular-nums text-sub">{items.length}</span>
                  <span className="ml-1 flex gap-1">
                    {[...new Set(items.map((a) => a.payload.statusId))].map((sid) => (
                      <span key={sid} className="h-1.5 w-1.5 rounded-full" style={{ background: statusOf(sid).color }} />))}
                  </span>
                  {!isPinnedGroup && (
                    <button type="button" aria-label={`编辑分组 ${items[0].payload.service}`}
                      title={offline ? '离线只读，联网后可编辑分组' : '编辑分组'}
                      disabled={offline}
                      className="ml-auto grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub opacity-40 transition hover:bg-muted hover:text-text focus-visible:opacity-100 disabled:opacity-20 md:min-h-8 md:min-w-8 md:opacity-0 md:group-hover/grouphead:opacity-100"
                      onClick={(e) => { e.stopPropagation(); setEditingGroupKey(key); }}>
                      <Pencil size={13} strokeWidth={1.75} /></button>
                  )}
                </div>
                {!isCollapsed && <div className="space-y-0.5 py-1.5">{items.map(row)}</div>}
              </div>
            );
          })}
        </div>

        {batchMode && (
          <div className="fv-capsule fv-glass fv-shadow-modal fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto whitespace-nowrap rounded-full border border-hairline px-3 py-1.5 text-[13px] md:bottom-5">
            <span className="mr-1 shrink-0 font-medium tabular-nums">已选 {selected.size}</span>
            <button type="button" className="min-h-11 rounded-lg px-2 font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-40 md:min-h-8" disabled={!selected.size}
              onClick={() => batchUpdate((p) => ({ ...p, pinned: true }))}>置顶</button>
            <button type="button" className="min-h-11 rounded-lg px-2 font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-40 md:min-h-8" disabled={!selected.size}
              onClick={() => batchUpdate((p) => ({ ...p, pinned: false }))}>取消置顶</button>
            <button type="button" className="min-h-11 rounded-lg px-2 font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-40 md:min-h-8" disabled={!selected.size} onClick={() => setBatchModal('status')}>改状态</button>
            <button type="button" className="min-h-11 rounded-lg px-2 font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-40 md:min-h-8" disabled={!selected.size} onClick={() => setBatchModal('identity')}>归入身份</button>
            <button type="button" className="min-h-11 rounded-lg px-2 font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-40 md:min-h-8" disabled={!selected.size} onClick={() => setBatchModal('identity-remove')}>移出身份</button>
            <button type="button" className="min-h-11 rounded-lg px-2 font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-40 md:min-h-8" disabled={!selected.size} onClick={() => setBatchModal('recovery')}>改辅助邮箱</button>
            <button type="button" className="min-h-11 rounded-lg px-2 font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-40 md:min-h-8" disabled={!selected.size} onClick={() => setBatchModal('service')}>改服务</button>
            {bulkFeature.enabled ? (
              <button type="button" className="min-h-11 rounded-lg px-2 font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-40 md:min-h-8" disabled={!selected.size || user?.canExport === false} onClick={() => setBatchModal('export')}>导出</button>
            ) : bulkFeature.display === 'lock' ? (
              <button type="button" aria-label="批量导出未开通，升级套餐解锁"
                className="min-h-11 rounded-lg px-2 font-medium text-sub transition duration-150 active:scale-[0.98] hover:bg-muted md:min-h-8"
                onClick={() => void bulkFeature.goUpgrade()}>导出 · 升级解锁</button>
            ) : null}
            <button type="button" className="min-h-11 rounded-lg px-2 font-medium text-sub transition duration-150 active:scale-[0.98] hover:bg-danger/10 hover:text-danger-text disabled:opacity-40 md:min-h-8" disabled={!selected.size} onClick={() => setConfirmTrash([...selected])}>回收站</button>
            <button type="button" className="sticky right-0 ml-auto grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg bg-surface shadow-[-10px_0_10px_-6px_rgba(0,0,0,0.15)] transition duration-150 active:scale-[0.98] hover:bg-muted md:min-h-8 md:min-w-8 md:shadow-none" aria-label="退出批量管理"
              onClick={() => { setBatchMode(false); setSelected(new Set()); }}><X strokeWidth={1.75} size={15} /></button>
          </div>
        )}
      </section>

      <ColumnSplitter column="middle" label="调节列表栏宽度" />

      {/* Right: resident detail canvas (desktop, zero overlay) */}
      <section className="hidden min-w-0 flex-1 flex-col bg-canvas lg:flex">
        {detailNode ?? rightEmpty ?? (
          <div className="flex flex-1 items-center justify-center text-sm text-sub">选择左侧账号查看详情</div>
        )}
      </section>

      {drawerOpen && detail && (
        <AccountDrawer account={detail} onClose={() => setDrawerOpen(false)}
          onEdit={() => setEditing(detail)} onTrash={() => setConfirmTrash([detail.id])}
          onClone={() => startClone(detail)}
          onSelectAccount={(id) => selectAccount(id)} />
      )}

      <Modal open={editing !== null} onClose={() => { setEditing(null); setFormDirty(false); }} dirty={formDirty}
        title={editing === 'new' ? '新建账号' : editing && 'clone' in editing ? '复制为新账号' : '编辑账号'} wide>
        {editing === 'new' && defaultNewIdentityId && defaultNewIdentityName && (
          <p className="mb-3 inline-flex rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
            保存后将自动关联至：{defaultNewIdentityName}</p>
        )}
        <AccountForm warnDuplicate={editing === 'new' || (!!editing && 'clone' in editing)}
          initial={editing === 'new' ? undefined
            : editing && 'clone' in editing ? editing.clone : editing?.payload}
          onDirtyChange={setFormDirty}
          onCancel={() => { setEditing(null); setFormDirty(false); }}
          onSave={async (p) => {
            const isClone = !!editing && typeof editing === 'object' && 'clone' in editing;
            const id = await saveAccount(
              editing !== 'new' && editing && !isClone ? (editing as Decrypted<AccountPayload>).id : null, p,
              isClone ? (editing as { identityIds: string[] }).identityIds
                : editing === 'new' && defaultNewIdentityId ? [defaultNewIdentityId] : undefined);
            setEditing(null); setFormDirty(false); setDetailId(id); toast('已保存');
          }} />
      </Modal>
      <BulkTextModal key={defaultNewIdentityId ?? ''} open={bulkOpen && bulkFeature.enabled} onClose={() => setBulkOpen(false)} defaultIdentityId={defaultNewIdentityId} />
      <BatchModal kind={batchModal} onClose={() => setBatchModal(null)} selected={selected}
        onStatus={async (sid: string) => { await batchUpdate((p) => ({ ...p, statusId: sid })); setBatchModal(null); }}
        onService={async (service: string) => {
          const n = normalizeServiceKey(service);
          await batchUpdate((p) => ({ ...p, service: n.service, serviceKey: n.serviceKey }));
          setBatchModal(null);
        }}
        onIdentity={async (targetIdentityId: string, add: boolean) => {
          await api(`/vault/identities/${targetIdentityId}/links`, { method: 'POST',
            body: add ? { addAccountIds: [...selected] } : { removeAccountIds: [...selected] } });
          setSelected(new Set()); setBatchMode(false); setBatchModal(null); await sync(); toast('已更新身份关联');
        }}
        onRecovery={async (email: string) => {
          await batchUpdate((p) => ({ ...p, recoveryEmail: email }));
          setBatchModal(null);
        }}
        onExport={batchExport} />
      {shortcutsOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="快捷键速查" data-shortcuts-overlay="1"
          onClick={() => setShortcutsOpen(false)}>
          <div ref={shortcutsRef} className="fv-menu bg-surface fv-shadow-modal w-full max-w-sm rounded-[12px] border border-hairline p-5"
            onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">快捷键</h2>
              <button type="button" aria-label="关闭" className="-my-2 -mr-2 grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
                onClick={() => setShortcutsOpen(false)}><X strokeWidth={1.75} size={15} /></button>
            </div>
            {!shortcuts.enabled && (
              <p className="mb-3 rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn-text">
                快捷键已关闭，可在偏好中开启。</p>)}
            <dl className="space-y-2 text-sm">
              {SHORTCUT_IDS.map((id) => {
                const item = shortcuts.items[id];
                const active = shortcutActive(shortcuts, id);
                return (
                  <div key={id} className={`flex items-center justify-between gap-4 ${active ? '' : 'opacity-50'}`}>
                    <dt><kbd className="rounded-lg border border-hairline bg-muted px-1.5 py-0.5 text-xs tabular-nums">
                      {formatShortcut(item.key, isMacPlatform())}</kbd></dt>
                    <dd className="text-right text-sub">{SHORTCUT_META[id].name}
                      {!active && <span className="ml-1 text-xs">（已禁用）</span>}</dd>
                  </div>
                );
              })}
              <div className="flex items-center justify-between gap-4">
                <dt><kbd className="rounded-lg border border-hairline bg-muted px-1.5 py-0.5 text-xs">Esc</kbd></dt>
                <dd className="text-sub">关闭最上层弹窗与浮层</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-sub">可在偏好中改键或禁用。</p>
          </div>
        </div>
      )}
      {editingGroupKey && (
        <GroupEditModal groupKey={editingGroupKey} onClose={() => setEditingGroupKey(null)} />
      )}
      <ConfirmModal open={!!confirmTrash} title="移入回收站" danger confirmLabel="移入回收站"
        text={`将 ${confirmTrash?.length ?? 0} 个账号连同其账号资产移入回收站，保留期内可还原。`}
        onClose={() => setConfirmTrash(null)}
        onConfirm={async () => {
          await api('/trash/move', { method: 'POST', body: { accounts: confirmTrash } });
          setSelected(new Set()); setBatchMode(false); setDrawerOpen(false); setDetailId(null);
          await sync(); toast('已移入回收站');
        }} />
    </div>
  );
}

/** Edit a whole service group: rename (merge on collision), default URL
 *  sync, and the unified group icon stored in encrypted prefs. Batch
 *  updates go through the version-CAS batch endpoint with optimistic UI
 *  and rollback; a conflict aborts with a refresh prompt, never overwrites. */
function GroupEditModal({ groupKey, onClose }: { groupKey: string; onClose: () => void }) {
  const prefs = useVault((s) => s.prefs);
  const savePrefs = useVault((s) => s.savePrefs);
  const sync = useVault((s) => s.sync);
  const offline = useVault((s) => s.offline);
  // All accounts in the group (incl. pinned / outside current filter scope).
  const groupAccounts = useVault((s) => s.accounts)
    .filter((a) => !a.deletedAt && (a.payload.serviceKey || 'uncategorized') === groupKey);
  const first = groupAccounts[0]?.payload;
  const commonUrl = useMemo(() => {
    const counts = new Map<string, number>();
    for (const a of groupAccounts)
      if (a.payload.url.trim()) counts.set(a.payload.url.trim(), (counts.get(a.payload.url.trim()) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [name, setName] = useState(first?.service ?? '');
  const [url, setUrl] = useState(commonUrl);
  const [urlMode, setUrlMode] = useState<'none' | 'all' | 'fill'>('none');
  const [icon, setIcon] = useState<IconOverride>(prefs.serviceIcons?.[groupKey] ?? { kind: 'auto' });
  const [iconOpen, setIconOpen] = useState(false);
  const [clearOverrides, setClearOverrides] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const overrideCount = groupAccounts.filter(
    (a) => a.payload.iconOverride && a.payload.iconOverride.kind !== 'auto').length;
  const blankUrlCount = groupAccounts.filter((a) => !a.payload.url.trim()).length;
  const normalized = normalizeServiceKey(name, url);
  const mergeAccounts = useVault((s) => s.accounts).filter((a) => !a.deletedAt
    && (a.payload.serviceKey || 'uncategorized') === normalized.serviceKey
    && normalized.serviceKey !== groupKey);
  const mergeCount = mergeAccounts.length;
  const mergeName = mergeAccounts[0]?.payload.service ?? normalized.service;

  const save = async () => {
    if (busy) return;
    if (!name.trim()) { setError('分组名称必填'); return; }
    if (offline) { setError('离线只读模式：联网后可编辑分组'); return; }
    const n = normalized;
    const nextIcons = { ...(prefs.serviceIcons ?? {}) };
    delete nextIcons[groupKey];
    if (icon.kind !== 'auto') nextIcons[n.serviceKey] = icon;
    if (JSON.stringify(nextIcons).length > 300000) {
      setError('自定义分组图标总量过大，请先移除部分分组的上传图标'); return;
    }
    const mutate = (p: AccountPayload): AccountPayload => ({
      ...p,
      service: n.service, serviceKey: n.serviceKey,
      url: urlMode === 'all' ? url.trim()
        : urlMode === 'fill' && !p.url.trim() ? url.trim() : p.url,
      ...(clearOverrides ? { iconOverride: undefined } : {}),
    });
    const changed = groupAccounts
      .map((a) => ({ acc: a, next: mutate(a.payload) }))
      .filter(({ acc, next }) => next.service !== acc.payload.service
        || next.serviceKey !== acc.payload.serviceKey
        || next.url !== acc.payload.url
        || (clearOverrides && acc.payload.iconOverride
          && acc.payload.iconOverride.kind !== 'auto'));
    setBusy(true); setError('');
    const prevAccounts = useVault.getState().accounts;
    const prevPrefs = useVault.getState().prefs;
    const nextPrefs = { ...prevPrefs, serviceIcons: nextIcons };
    // Optimistic: group rename/icon reflect immediately.
    const changedIds = new Set(changed.map((c) => c.acc.id));
    useVault.setState({
      accounts: prevAccounts.map((a) => changedIds.has(a.id)
        ? { ...a, version: a.version + 1, payload: mutate(a.payload) } : a),
      prefs: nextPrefs,
    });
    try {
      const { user: u, dek } = useVault.getState();
      if (!u || !dek) throw new Error('未解锁');
      const items = [];
      for (const { acc, next } of changed) {
        items.push({ id: acc.id,
          ...(await encryptEntity(dek, u.id, 'account', acc.id, next)),
          expectedVersion: acc.version });
      }
      for (let i = 0; i < items.length; i += 50)
        await api('/vault/accounts/batch',
          { method: 'POST', body: { action: 'update', items: items.slice(i, i + 50) } });
      await savePrefs(nextPrefs);
      await sync();
      toast(mergeCount > 0
        ? `分组已合并到「${n.service}」，共更新 ${changed.length} 个账号`
        : `分组已更新（${changed.length} 个账号）`);
      onClose();
    } catch (e: any) {
      useVault.setState({ accounts: prevAccounts, prefs: prevPrefs });
      await sync().catch(() => {});
      setError(e?.code === 'VERSION_CONFLICT'
        ? '组内有账号刚被其他设备修改，已刷新数据，请重新打开分组编辑重试'
        : e.message ?? '保存失败');
    } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title="编辑服务分组">
      <div className="space-y-3">
        <p className="text-xs text-sub">
          共 {groupAccounts.length} 个账号，批量修改。</p>
        <Field label="分组名称（服务名）">
          <input className={inputCls} value={name} autoComplete="off"
            onChange={(e) => setName(e.target.value)} aria-label="分组名称" /></Field>
        {mergeCount > 0 && name.trim() && (
          <p className="rounded-lg bg-warn/10 px-3 py-2 text-xs text-warn-text">
            保存后与「{mergeName}」合并。</p>
        )}
        <Field label="默认网址 URL">
          <input className={inputCls} value={url} autoComplete="off"
            onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com"
            aria-label="默认网址 URL" /></Field>
        <div className="space-y-1.5" role="radiogroup" aria-label="网址同步方式">
          {([['none', '不修改组内账号网址'],
             ['all', '同步更新组内所有账号的网址'],
             ['fill', `仅补全空白网址（${blankUrlCount} 个）`]] as const).map(([mode, label]) => (
            <label key={mode} className="flex min-h-11 cursor-pointer items-center gap-1 text-sm md:min-h-9">
              <button type="button" role="radio" aria-checked={urlMode === mode} aria-label={label}
                className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full transition duration-150 md:min-h-8 md:min-w-8"
                onClick={() => setUrlMode(mode)}>
                <span aria-hidden className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border transition ${urlMode === mode ? 'border-primary' : 'border-hairline'}`}>
                  {urlMode === mode && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
              </button>
              <span>{label}</span>
            </label>
          ))}
        </div>
        <div>
          <button type="button" aria-expanded={iconOpen} aria-label="选择分组图标"
            className="flex w-full items-center gap-3 min-h-11 rounded-[12px] bg-canvas px-3 py-2.5 text-left transition duration-150 hover:bg-hover/60 dark:bg-white/[0.04] dark:hover:bg-white/[0.07]"
            onClick={() => setIconOpen(!iconOpen)}>
            <ServiceBadge service={name || '?'} serviceKey={normalized.serviceKey}
              size={40} url={url} override={icon} inheritGroup={false} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">分组统一图标</span>
              <span className="block truncate text-xs text-sub">
                {icon.kind === 'auto' ? '自动匹配（组内账号各自匹配）' : iconOverrideLabel(icon)}
                {' · 点击更换'}</span>
            </span>
            <ChevronDown size={16} strokeWidth={1.75}
              className={`shrink-0 text-sub transition-transform ${iconOpen ? 'rotate-180' : ''}`} />
          </button>
          {iconOpen && (
            <div className="mt-2">
              <IconPicker value={icon} onChange={setIcon}
                service={name} serviceKey={normalized.serviceKey} url={url}
                autoHint="不设分组图标：标题与组内账号按服务名自动匹配。设置后，组内未单独设置图标的账号自动继承。" />
            </div>
          )}
        </div>
        {overrideCount > 0 && (
          <label className="flex min-h-11 cursor-pointer items-center gap-1 text-sm md:min-h-9">
            <Checkbox checked={clearOverrides} ariaLabel="清除组内单条覆写"
              onChange={setClearOverrides} />
            清除组内单条图标覆写（{overrideCount} 个），全部跟随分组</label>
        )}
        {error && <p className="text-sm text-danger-text" role="alert">{error}</p>}
        <div className={modalFooterCls}>
          <button type="button" className={btnGhost} onClick={onClose} disabled={busy}>取消</button>
          <AsyncButton className={btnPrimary} busy={busy} busyLabel="保存中…" onClick={save}>
            保存分组</AsyncButton>
        </div>
      </div>
    </Modal>
  );
}

function BatchModal({ kind, onClose, selected, onStatus, onService, onIdentity, onExport, onRecovery }: any) {
  const bulkEnabled = useFeature('bulk_import_export').enabled;
  const prefs = useVault((s) => s.prefs);
  const identities = useVault((s) => s.identities).filter((i) => !i.deletedAt);
  const [service, setService] = useState('');
  const [identityId, setIdentityId] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  if (!kind || (kind === 'export' && !bulkEnabled)) return null;
  const titles: any = { status: '批量修改状态', service: '批量修改服务分类', identity: '归入身份', 'identity-remove': '批量移出身份', recovery: '批量修改辅助邮箱', export: '导出所选账号' };
  return (
    <Modal open onClose={onClose} title={titles[kind]}>
      {kind === 'status' && <div className="space-y-2">{prefs.statuses.map((s) => (
        <AsyncButton key={s.id} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition duration-150 hover:bg-muted disabled:opacity-50 md:min-h-9"
          onClick={() => onStatus(s.id)}><StatusBadge label={s.label} color={s.color} /></AsyncButton>))}</div>}
      {kind === 'service' && <div className="space-y-3">
        <Field label="目标服务名"><input className={inputCls} value={service} onChange={(e) => setService(e.target.value)} placeholder="GitHub" /></Field>
        <AsyncButton className={btnPrimary} disabled={!service.trim()} onClick={() => onService(service)}>确认归并 {selected.size} 个账号</AsyncButton></div>}
      {kind === 'identity' && <div className="space-y-3">
        <Field label="身份"><AppleSelect value={identityId} onChange={setIdentityId} ariaLabel="身份"
          options={[{ value: '', label: '请选择身份' },
            ...identities.map((i: any) => ({ value: i.id, label: i.payload.name }))]} /></Field>
        <div className="flex gap-2">
          <AsyncButton className={btnPrimary} disabled={!identityId} onClick={() => onIdentity(identityId, true)}>添加到该身份</AsyncButton>
          <AsyncButton className={btnGhost} disabled={!identityId} onClick={() => onIdentity(identityId, false)}>从该身份移出</AsyncButton>
        </div></div>}
      {kind === 'identity-remove' && <div className="space-y-3">
        <Field label="从哪个身份移出"><AppleSelect value={identityId} onChange={setIdentityId} ariaLabel="从哪个身份移出"
          options={[{ value: '', label: '请选择身份' },
            ...identities.map((i: any) => ({ value: i.id, label: i.payload.name }))]} /></Field>
        <AsyncButton className={btnPrimary} disabled={!identityId}
          onClick={() => onIdentity(identityId, false)}>将 {selected.size} 个账号移出该身份</AsyncButton></div>}
      {kind === 'recovery' && <div className="space-y-3">
        <Field label="辅助邮箱（留空则清空）"><input className={inputCls} type="email" value={recoveryEmail}
          onChange={(e) => setRecoveryEmail(e.target.value)} placeholder="recovery@example.com" /></Field>
        <AsyncButton className={btnPrimary}
          onClick={() => onRecovery(recoveryEmail.trim())}>应用到 {selected.size} 个账号</AsyncButton></div>}
      {kind === 'export' && <div className="space-y-2">
        <p className="text-sm text-sub">明文导出前需重新验证主密码。</p>
        {[['apple', 'Apple Passwords CSV'], ['bitwarden', 'Bitwarden JSON'], ['chrome', 'Chrome CSV'], ['generic', '通用 CSV']].map(([f, label]) => (
          <button type="button" key={f} className="min-h-11 w-full rounded-lg px-3 text-left text-sm transition duration-150 hover:bg-muted md:min-h-9" onClick={() => onExport(f)}>{label}</button>))}
      </div>}
    </Modal>
  );
}

const BULK_FIELDS = ['service', 'account', 'password', 'totpSecret', 'recoveryEmail', 'notes', 'username', 'platformId'] as const;
const BULK_LABELS: Record<string, string> = { service: '服务名', account: '账号', password: '密码', totpSecret: '2FA密钥',
  recoveryEmail: '辅助邮箱', notes: '备注', username: '用户名', platformId: '平台ID' };
function BulkTextModal({ open, onClose, defaultIdentityId }: { open: boolean; onClose: () => void; defaultIdentityId?: string }) {
  const user = useVault((s) => s.user);
  const accounts = useVault((s) => s.accounts);
  const sync = useVault((s) => s.sync);
  const [sep, setSep] = useState('----');
  const [customSep, setCustomSep] = useState('');
  const [columns, setColumns] = useState<string[]>(['service', 'account', 'password', 'totpSecret', 'recoveryEmail', 'notes']);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [targetIdentity, setTargetIdentity] = useState(defaultIdentityId ?? '');
  const identities = useVault((s) => s.identities).filter((i) => !i.deletedAt);
  const delimiter = sep === 'custom' ? customSep : sep === 'tab' ? '\t' : sep;
  const lines = text.split('\n').filter((l) => l.trim());
  const parsed = lines.map((line) => {
    const parts = delimiter ? line.split(delimiter) : [line];
    const a = emptyAccount();
    columns.forEach((col, i) => { if (parts[i] !== undefined) (a as any)[col] = parts[i].trim(); });
    const n = normalizeServiceKey(a.service, a.url);
    a.service = n.service; a.serviceKey = n.serviceKey;
    const error = bulkRowError(parts, columns, a);
    return { account: a, ok: !error, error };
  });
  const activeCount = accounts.filter((a) => !a.deletedAt).length;
  const effMax = user?.effectiveMaxAccounts ?? user?.maxAccounts ?? -1;
  const remaining = user && effMax !== -1 ? effMax - activeCount : Infinity;
  const validCount = parsed.filter((p) => p.ok).length;
  return (
    <Modal open={open} onClose={onClose} title="批量文本快速录入" wide>
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="分隔符"><AppleSelect value={sep} onChange={setSep} ariaLabel="分隔符"
            options={[{ value: '----', label: '----' }, { value: ':', label: ':' },
              { value: ',', label: ',' }, { value: 'tab', label: 'Tab' },
              { value: 'custom', label: '自定义' }]} /></Field>
          {sep === 'custom' && <Field label="自定义分隔符"><input className={inputCls} value={customSep} onChange={(e) => setCustomSep(e.target.value)} /></Field>}
          <Field label="导入后自动归入身份（可选）"><AppleSelect value={targetIdentity}
            onChange={setTargetIdentity} ariaLabel="导入后自动归入身份"
            options={[{ value: '', label: '不归入' },
              ...identities.map((i) => ({ value: i.id, label: i.payload.name }))]} /></Field>
        </div>
        <div>
          <span className="text-xs font-medium text-sub">列顺序（点击字段增删）</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {BULK_FIELDS.map((f) => (
              <button type="button" key={f}
                className={`inline-flex min-h-11 items-center rounded-full border px-3 text-[13px] font-medium tabular-nums transition duration-150 active:scale-[0.98] md:min-h-8 ${columns.includes(f) ? 'border-primary-solid bg-primary-solid text-white' : 'border-hairline'}`}
                onClick={() => setColumns(columns.includes(f) ? columns.filter((c) => c !== f) : [...columns, f])}>
                {columns.includes(f) ? `${columns.indexOf(f) + 1}. ` : ''}{BULK_LABELS[f]}</button>
            ))}
          </div>
        </div>
        <Field label="粘贴多行文本（每行一个账号）">
          <textarea className={`${inputCls} mono resize-none`} rows={6} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={'GitHub----me@example.com----password----JBSWY3DPEHPK3PXP'} /></Field>
        {parsed.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-hairline">
            <table className="w-full text-sm">
              <thead><tr className="bg-muted text-left">{columns.map((c) => <th key={c} className="px-3 py-2 font-medium">{BULK_LABELS[c]}</th>)}<th className="px-3 py-2 font-medium">状态</th></tr></thead>
              <tbody>{parsed.slice(0, 20).map((r, i) => (
                <tr key={i} className={r.ok ? '' : 'bg-danger/10'}>
                  {columns.map((c) => <td key={c} className="mono max-w-[180px] truncate px-3 py-1.5">{(r.account as any)[c]}</td>)}
                  <td className="whitespace-nowrap px-3 py-1.5">{r.ok
                    ? <span className="text-xs text-ok-text">可导入</span>
                    : <span className="rounded-full bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger-text">{r.error}</span>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
        <p className="text-sm text-sub">本次新增 {validCount} 条 · 剩余可用配额 {remaining === Infinity ? '不限' : remaining}
          {__FV_EDITION__ === 'pro' && validCount > remaining && (
            <button type="button" className="fv-textbtn ml-2 inline-flex min-h-11 items-center px-1 font-medium text-primary transition duration-150 md:min-h-8" onClick={() => showUpgrade('批量录入将超出账号配额')}>升级配额</button>
          )}</p>
        {error && <p className="text-sm text-danger-text">{error}</p>}
        <div className={modalFooterCls}>
          <button type="button" className={btnGhost} onClick={onClose} disabled={busy}>取消</button>
          <AsyncButton className={btnPrimary} busy={busy} busyLabel="加密入库中…" disabled={!validCount} onClick={async () => {
            setBusy(true); setError('');
            try {
              const { user: u, dek } = useVault.getState();
              if (!u || !dek) throw new Error('未解锁');
              const valid = parsed.filter((p) => p.ok).map((p) => p.account);
              const items = [];
              for (const a of valid) {
                const id = crypto.randomUUID();
                items.push({ id, ...(await encryptEntity(dek, u.id, 'account', id, a)) });
              }
              for (let i = 0; i < items.length; i += 50)
                await api('/vault/accounts/batch', { method: 'POST', body: { action: 'create', items: items.slice(i, i + 50) } });
              if (targetIdentity)
                await api(`/vault/identities/${targetIdentity}/links`, { method: 'POST', body: { addAccountIds: items.map((x) => x.id) } });
              await sync(); toast(`已录入 ${valid.length} 个账号`); onClose();
            } catch (e: any) { setError(e.message); }
            finally { setBusy(false); }
          }}>确认批量录入</AsyncButton>
        </div>
      </div>
    </Modal>
  );
}
