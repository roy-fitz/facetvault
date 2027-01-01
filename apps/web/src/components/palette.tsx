import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Search, KeyRound, Users, Package, Lock, SunMoon, Eye, Plus, Download, Settings as SettingsIcon, ShieldAlert } from 'lucide-react';
import { useVault } from '../stores/vault.js';
import { copyText, toast } from './shared.js';
import { ServiceBadge, IdentityEmblem } from './ui/index.js';
import { navigate, openAccount } from '../lib/router.js';
import { computeTotp } from '../crypto/totp.js';
import { safeHttpUrl } from '../lib/safeUrl.js';
import { loadRecentAccountIds, recordRecentAccount } from '../lib/localPrefs.js';
import { useDismissableLayer } from './dismiss.js';
import { FeatureGate, useFeature, type FeatureKey } from '../modules/featureGate.js';
import { securityEntry } from '../lib/securityEntry.js';
import { subscribeSharedItems, sharedItemsSnapshot } from '../lib/sharedItemsCache.js';

interface Item { key: string; kind: string; title: string; sub: string; icon: any;
  run: (mode: 'enter' | 'cmdEnter' | 'tab') => void; badge?: any; recent?: boolean }

export function CommandPalette({ open, onClose, onToggleTheme, onTogglePrivacy, onNewAccount }: {
  open: boolean; onClose: () => void; onToggleTheme: () => void;
  onTogglePrivacy: () => void; onNewAccount: () => void;
}) {
  const { accounts, identities, assets, user } = useVault();
  const paletteFeature = useFeature('command_shortcuts');
  const privacyFeature = useFeature('privacy_mode');
  const vaultTotpOn = useFeature('vault_totp').enabled;
  // Security center opens when any of audit / breach / expiry is on
  // (pro-tier keys cast, community registry strips them).
  const auditFeature = useFeature('security_audit' as string as FeatureKey);
  const breachFeature = useFeature('breach_check' as string as FeatureKey);
  const expiryFeature = useFeature('expiry_reminders');
  const secEntry = securityEntry([auditFeature, breachFeature, expiryFeature]);
  // Shared vaults: visible with the module or an existing membership
  // (identifiers assembled so community bundles carry no pro names).
  const sharedVisible = __FV_EDITION__ === 'pro' && !!user && (
    ((user as any).enabledFeatures ?? []).includes(['shared', 'vaults'].join('_'))
    || ((user as any)[['shared', 'Vault', 'Member', 'Count'].join('')] ?? 0) > 0);
  const sharedItems = useSyncExternalStore(subscribeSharedItems, sharedItemsSnapshot);
  const [q, setQ] = useState(''); const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardNav = useRef(false);
  // Top Escape slot while open; backdrop click still closes via onClick.
  useDismissableLayer(open, onClose, [contentRef], { pointerClose: false });
  useEffect(() => { if (open) { setQ(''); setIdx(0); requestAnimationFrame(() => inputRef.current?.focus()); } }, [open ]);
  const items = useMemo<Item[]>(() => {
    const query = q.trim().toLowerCase();
    const match = (...s: (string | undefined)[]) => !query || s.some((x) => x?.toLowerCase().includes(query));
    const out: Item[] = [];
    const accountItem = (a: typeof accounts[number], recent = false): Item => {
      const p = a.payload;
      return { key: 'a' + a.id, kind: '账号', title: p.service, sub: p.account || p.username || p.url,
        icon: KeyRound, recent,
        badge: <ServiceBadge service={p.service} serviceKey={p.serviceKey} size={28} url={p.url} override={p.iconOverride} />,
        run: (mode) => {
          recordRecentAccount(user?.id, a.id);
          if (mode === 'tab') {
            if (!vaultTotpOn) { toast('保险库动态码未开通'); return; }
            const r = p.totpSecret && computeTotp(p.totpSecret, p.account, p.service);
            if (r) void copyText(r.code, '验证码'); else toast('该账号未配置 2FA'); }
          else { if (p.password) void copyText(p.password, '密码');
            if (mode === 'cmdEnter') { const u = safeHttpUrl(p.url); if (u) window.open(u, '_blank', 'noopener'); }
            openAccount(a.id); }
        } };
    };
    // Empty query: 最近使用 (last viewed/copied, device-local IDs) first.
    const recentIds = !query && user ? loadRecentAccountIds(user.id) : [];
    const recentSet = new Set(recentIds);
    for (const id of recentIds) {
      const a = accounts.find((x) => x.id === id && !x.deletedAt);
      if (a) out.push(accountItem(a, true));
    }
    for (const a of accounts.filter((x) => !x.deletedAt)) {
      if (recentSet.has(a.id) && !query) continue;
      const p = a.payload;
      if (!match(p.service, p.account, p.username, p.url, p.notes)) continue;
      out.push(accountItem(a));
    }
    // Unlocked shared-vault items (decrypted this session, published
    // by the shared page): Enter copies the password and locates the
    // item, Tab copies the dynamic code.
    if (sharedVisible) for (const it of sharedItems) {
      if (!match(it.title, it.username, it.url, it.vaultName)) continue;
      out.push({ key: 'sv' + it.vaultId + ':' + it.itemId, kind: '共享',
        title: it.title,
        sub: [it.username, it.vaultName].filter(Boolean).join(' · '),
        icon: Users,
        badge: <ServiceBadge service={it.title} size={28} url={it.url} />,
        run: (mode) => {
          if (mode === 'tab') {
            const r = it.totpSecret && computeTotp(it.totpSecret, it.username, it.title);
            if (r) void copyText(r.code, '验证码', true);
            else toast('该条目未配置动态码');
            return;
          }
          if (it.password) void copyText(it.password, '密码', true);
          sessionStorage.setItem('fv-shared-focus',
            JSON.stringify({ vaultId: it.vaultId, itemId: it.itemId }));
          navigate('/shared');
          dispatchEvent(new Event('fv-shared-focus'));
        } });
    }
    for (const i of identities.filter((x) => !x.deletedAt)) {
      if (!match(i.payload.name, ...(i.payload.tags ?? []))) continue;
      out.push({ key: 'i' + i.id, kind: '身份', title: i.payload.name, sub: '身份工作台', icon: Users,
        badge: <IdentityEmblem icon={i.payload.icon} color={i.payload.color} size={28} />,
        run: () => navigate(`/identities/${encodeURIComponent(i.id)}`) });
    }
    for (const a of assets.filter((x) => !x.deletedAt)) {
      const digits = (a.payload.value || '').replace(/\D/g, '');
      if (!match(a.payload.name, a.payload.category, digits.slice(-4))) continue;
      out.push({ key: 's' + a.id, kind: '资产', title: a.payload.name,
        sub: digits.length >= 4 ? `•••• ${digits.slice(-4)}` : a.payload.category, icon: Package,
        run: () => { if (a.payload.value) void copyText(a.payload.value.replace(/\s/g, ''), a.payload.name, true); } });
    }
    const cmds: [string, string, any, () => void][] = [
      ['锁库', '立即锁定密码库', Lock, () => useVault.getState().lock()],
      ['深色/浅色', '切换主题', SunMoon, onToggleTheme],
      // Privacy toggle follows privacy_mode: gone in hide mode, an
      // upgrade jump in lock mode.
      ...(privacyFeature.enabled
        ? [['防窥', '切换防窥模式', Eye, onTogglePrivacy] as [string, string, any, () => void]]
        : privacyFeature.display === 'lock'
          ? [['防窥', '未开通 · 升级解锁', Lock,
              () => void privacyFeature.goUpgrade()] as [string, string, any, () => void]]
          : []),
      ['新建账号', '创建一个新账号', Plus, onNewAccount],
      ...(sharedVisible
        ? [['共享' + '保险库', '与家人或小团队共享的账号', Users,
            () => navigate('/shared')] as [string, string, any, () => void]]
        : []),
      ...(secEntry.enabled
        ? [['安全中心', '泄露检测、到期提醒与安全建议', ShieldAlert,
            () => navigate('/security')] as [string, string, any, () => void]]
        : []),
      ['导出', '导入与导出', Download, () => navigate('/settings?tab=import')],
      ['设置', '个人设置', SettingsIcon, () => navigate('/settings')],
    ];
    for (const [title, sub, icon, run] of cmds)
      if (match(title, sub)) out.push({ key: 'c' + title, kind: '指令', title, sub, icon, run: () => run() });
    return out.slice(0, 30);
  }, [q, accounts, identities, assets, user, onToggleTheme, onTogglePrivacy, onNewAccount,
    vaultTotpOn, privacyFeature.enabled, privacyFeature.display, privacyFeature.goUpgrade,
    sharedVisible, sharedItems, secEntry.enabled]);
  useEffect(() => { setIdx(0); }, [q]);
  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-cmd-idx="${idx}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, idx]);
  if (!open) return null;
  // Module gate (keyboard opening is gated by the shell): hide renders
  // nothing at all, lock shows the locked entry in palette shape.
  if (!paletteFeature.enabled) {
    if (paletteFeature.display === 'hide') return null;
    return (
      <div className="fv-overlay fixed inset-0 z-[70] flex items-start justify-center bg-black/30 p-4 pt-[12vh] backdrop-blur-[2px]"
        onClick={onClose} role="dialog" aria-modal="true" aria-label="命令面板未开通">
        <div ref={contentRef} className="fv-menu fv-glass fv-shadow-modal w-full max-w-xl overflow-hidden rounded-[14px] border border-hairline"
          onClick={(e) => e.stopPropagation()}>
          <FeatureGate feature="command_shortcuts" title="命令面板与快捷键"><></></FeatureGate>
          <div className="border-t border-hairline px-4 py-2 text-xs text-sub">
            <button type="button" className="fv-textbtn inline-flex min-h-11 items-center px-1 font-medium text-primary transition duration-150 md:min-h-8"
              onClick={onClose}>关闭</button>
          </div>
        </div>
      </div>
    );
  }
  const pick = (mode: 'enter' | 'cmdEnter' | 'tab') => { const it = items[idx]; if (!it) return; onClose(); it.run(mode); };
  return (
    <div className="fv-overlay fixed inset-0 z-[70] flex items-start justify-center bg-black/30 p-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={onClose} role="dialog" aria-modal="true" aria-label="命令面板">
      <div ref={contentRef} className="fv-menu fv-glass fv-shadow-modal w-full max-w-xl overflow-hidden rounded-[14px] border border-hairline"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-hairline px-4">
          <Search strokeWidth={1.75} size={16} className="shrink-0 text-sub" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="搜索账号、身份、资产或指令…" aria-label="命令面板搜索"
            className="fv-bare-input h-12 w-full border-0 bg-transparent text-base shadow-none outline-none placeholder:text-faint focus:outline-none focus:shadow-none sm:text-sm"
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') { e.preventDefault(); keyboardNav.current = true; setIdx((i) => Math.min(items.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); keyboardNav.current = true; setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Tab') { e.preventDefault(); pick('tab'); }
              else if (e.key === 'Enter') { e.preventDefault(); pick(e.metaKey || e.ctrlKey ? 'cmdEnter' : 'enter'); }
            }} />
          <kbd className="shrink-0 rounded-lg bg-hover/70 px-1.5 py-0.5 text-[11px] text-sub dark:bg-white/[0.08]">esc</kbd>
        </div>
        <div ref={listRef} className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.length === 0 && <p className="px-3 py-6 text-center text-sm text-sub">无匹配结果</p>}
          {items.map((it, i) => (
            <div key={it.key}>
            {!q.trim() && it.recent && i === 0 && (
              <p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-[0.06em] text-sub">最近使用</p>
            )}
            {!q.trim() && !it.recent && items[i - 1]?.recent && (
              <p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-[0.06em] text-sub">全部</p>
            )}
            <button type="button" data-cmd-idx={i} onMouseMove={() => { keyboardNav.current = false; setIdx(i); }} onMouseEnter={() => { if (!keyboardNav.current) setIdx(i); }}
              onClick={() => { onClose(); it.run('enter'); }}
              className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition duration-150 ${i === idx ? 'bg-hover dark:bg-white/[0.10]' : ''}`}>
              {it.badge ?? <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-sub"><it.icon size={15} strokeWidth={1.75} /></span>}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{it.title}</span>
                <span className="block truncate text-xs text-sub">{it.sub}</span>
              </span>
              <span className="shrink-0 text-xs text-sub">{it.kind}</span>
            </button>
            </div>
          ))}
        </div>
        <div className="border-t border-hairline px-4 py-2 text-xs tabular-nums text-sub">
          ↵ 复制 · ⌘↵ 打开 · ⇥ 验证码
        </div>
      </div>
    </div>
  );
}
