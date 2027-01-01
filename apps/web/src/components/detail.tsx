import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { X, Pencil, Trash2, Eye, EyeOff, Check, Copy, Star, ExternalLink, ChevronDown, Link2, QrCode, MoreHorizontal, CopyPlus, KeyRound, History, Flame } from 'lucide-react';
import type { AccountPayload, AssetPayload } from '@facetvault/shared';
import { useVault, type Decrypted } from '../stores/vault.js';
import { api } from '../lib/api.js';
import { navigate, openAccount } from '../lib/router.js';
import { relatedByRecoveryEmail } from '../lib/security.js';
import { safeHttpUrl } from '../lib/safeUrl.js';
import { recordRecentAccount } from '../lib/localPrefs.js';
import { AssetForm, AssetCard, CopyBtn, TotpDisplay, ColoredPassword, copyText, toast, GatedButton } from './shared.js';
import { FeatureGate, useFeature } from '../modules/featureGate.js';
import { Suspense } from 'react';
// Burn-after-reading shares are pro-only (editionRegistry; null
// without src/pro/); the mount site keeps the folded edition gate.
import { ShareModal, ShareEntryGate } from '../lib/editionRegistry.js';
import { totpUri } from '../crypto/totp.js';
import { Modal, StatusBadge, ServiceBadge, IdentityEmblem, btnPrimary, btnGhost, btnText, Checkbox, inputCls, EntryRow, sectionTitleCls } from './ui/index.js';
import { useDismissableLayer } from './dismiss.js';

const fmtDate = (ts: number) => {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
};

/** Whole-row click-to-copy with green check feedback (toast carries clipboard-clear note).
 *  Desktop: fixed w-24 label column, value aligned, copy affordance on hover.
 *  Narrow container: label stacks above the value, copy icon stays visible. */
function CopyRow({ label, value, display, mono = true }: {
  label: string; value: string; display?: ReactNode; mono?: boolean;
}) {
  const [done, setDone] = useState(false);
  if (!value) return null;
  return (
    <button type="button" title={`点击复制${label}`}
      className="group/row flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left transition hover:bg-hover/50 dark:hover:bg-white/[0.04]"
      onClick={async () => { if (await copyText(value, label)) { setDone(true); setTimeout(() => setDone(false), 1500); } }}>
      <span className="fv-field-line flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="fv-field-label shrink-0 text-xs text-sub">{label}</span>
        <span className={`fv-private min-w-0 flex-1 truncate text-sm leading-snug ${mono ? 'mono' : ''}`} title={value}>{display ?? value}</span>
      </span>
      {done
        ? <Check size={16} strokeWidth={1.75} className="shrink-0 text-ok-text" />
        : <Copy size={15} strokeWidth={1.75} aria-hidden
            className="fv-copy-hint shrink-0 text-sub/70 transition" />}
    </button>
  );
}

/** Label/value row shell shared by password + custom fields (same w-24
 *  label column as CopyRow so every credential value lines up). */
function FieldRow({ label, children, actions, onCopy, copyTitle }: {
  label: string; children: ReactNode; actions: ReactNode;
  onCopy: () => void; copyTitle: string;
}) {
  return (
    <div className="flex min-h-11 items-center gap-2 px-4 py-1 transition hover:bg-hover/50 dark:hover:bg-white/[0.04]">
      <button type="button" title={copyTitle} onClick={onCopy}
        className="fv-field-line flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-0.5 text-left md:min-h-9">
        <span className="fv-field-label shrink-0 text-xs text-sub">{label}</span>
        <span className="min-w-0 flex-1 truncate text-sm leading-snug">{children}</span>
      </button>
      <div className="flex shrink-0 items-center">{actions}</div>
    </div>
  );
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mt-6">
      <div className="mb-2 flex items-center justify-between px-1">
        <h3 className={sectionTitleCls}>{title}</h3>{action}
      </div>
      <div className="divide-y divide-hairline overflow-hidden rounded-[12px] bg-surface fv-shadow-card">{children}</div>
    </div>
  );
}

/**
 * Resident detail canvas (desktop right column, zero overlay).
 * The same component is mounted inside the mobile drawer.
 */
export function AccountDetail({ account, onEdit, onTrash, onClose, onSelectAccount, onClone, hideFooter }: {
  account: Decrypted<AccountPayload>;
  onEdit: () => void; onTrash: () => void;
  onClose?: () => void;
  onSelectAccount?: (id: string) => void;
  onClone?: () => void;
  /** Batch-management mode: floating batch bar owns the bottom, hide edit/trash bar. */
  hideFooter?: boolean;
}) {
  const { accounts, assets, identities, links, prefs, offline } = useVault();
  const vaultTotpOn = useFeature('vault_totp').enabled;
  const historyEnabled = useFeature('password_history').enabled;
  const assetsEnabled = useFeature('digital_assets').enabled;
  const privacyEnabled = useFeature('privacy_mode').enabled;
  const [menuOpen, setMenuOpen] = useState(false);
  const saveAsset = useVault((s) => s.saveAsset);
  const saveAccount = useVault((s) => s.saveAccount);
  const sync = useVault((s) => s.sync);
  const [assetEditing, setAssetEditing] = useState<any>(null);
  const [showRecovery, setShowRecovery] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showRelated, setShowRelated] = useState(false);
  const [revealed, setRevealed] = useState<Set<number>>(new Set());
  const [qrOpen, setQrOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const statusMenuRef = useRef<HTMLSpanElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  useDismissableLayer(statusOpen, () => setStatusOpen(false), [statusMenuRef]);
  useDismissableLayer(menuOpen, () => setMenuOpen(false), [moreMenuRef]);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  // Window-blur privacy blur (opt-in pref): blur secrets while hidden/unfocused.
  const [windowBlurred, setWindowBlurred] = useState(false);
  const blurEnabled = !!prefs.blurOnWindowBlur && privacyEnabled;
  useEffect(() => {
    if (!blurEnabled) { setWindowBlurred(false); return; }
    const onVis = () => setWindowBlurred(document.hidden || !document.hasFocus());
    const onBlur = () => setWindowBlurred(true);
    const onFocus = () => setWindowBlurred(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    addEventListener('blur', onBlur); addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      removeEventListener('blur', onBlur); removeEventListener('focus', onFocus);
    };
  }, [blurEnabled]);
  const secretBlur = blurEnabled && windowBlurred ? 'blur-md select-none' : '';
  // Switching accounts never carries revealed secrets across.
  useEffect(() => {
    setShowPassword(false); setShowRecovery(false); setShowHistory(false);
    setRevealed(new Set()); setNotesDraft(null); setStatusOpen(false); setMenuOpen(false);
  }, [account.id]);
  // Revealed secrets (password / recovery codes / sensitive fields)
  // auto-remask after 60s without interaction.
  const anyRevealed = showPassword || showRecovery || showHistory || revealed.size > 0;
  useEffect(() => {
    if (!anyRevealed) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setShowPassword(false); setShowRecovery(false); setShowHistory(false); setRevealed(new Set());
      }, 60000);
    };
    arm();
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    for (const ev of events) addEventListener(ev, arm, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const ev of events) removeEventListener(ev, arm);
    };
  }, [anyRevealed, account.id]);
  const userId = useVault((s) => s.user?.id);
  // 最近使用： viewing the detail (any entry route) or copying from it
  // records the account, not just selecting it in the middle list.
  useEffect(() => { recordRecentAccount(userId, account.id); }, [userId, account.id]);
  const copy = (text: string, label: string, sensitive?: boolean) => {
    recordRecentAccount(userId, account.id);
    return copyText(text, label, sensitive);
  };
  const p = account.payload;
  const st = prefs.statuses.find((s) => s.id === p.statusId) ?? prefs.statuses[0];
  const myAssets = assets.filter((a) => a.ownerType === 'account' && a.ownerId === account.id && !a.deletedAt);
  const myIdentities = identities.filter((i) => !i.deletedAt
    && links.some((l) => l.identityId === i.id && l.accountId === account.id));
  const related = relatedByRecoveryEmail(account, accounts);
  const history = p.passwordHistory ?? [];
  const customFields = p.customFields ?? [];
  const url = safeHttpUrl(p.url);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="fv-cq mx-auto w-full max-w-[660px] px-5 py-6 md:px-8">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-5">
          <div className="flex min-w-0 flex-1 basis-56 items-center gap-3.5">
            <ServiceBadge service={p.service} serviceKey={p.serviceKey} size={48} url={p.url} override={p.iconOverride} />
            <div className="min-w-0">
              <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-display text-[22px] font-semibold leading-[1.15] tracking-[-0.022em]">
                <span className="fv-private min-w-0 break-words" title={p.service}>{p.service}</span>
                <span className="relative" ref={statusMenuRef}>
                  <button type="button" disabled={offline} title="点击修改状态" aria-haspopup="menu" aria-expanded={statusOpen}
                    onClick={() => setStatusOpen(!statusOpen)} className="inline-flex min-h-11 items-center transition duration-150 active:scale-[0.98] hover:opacity-75 disabled:opacity-50 md:min-h-8">
                    <StatusBadge label={st.label} color={st.color} /></button>
                  {statusOpen && (
                    <span role="menu" className="fv-menu fv-shadow-modal absolute left-0 top-full z-20 mt-1.5 block w-40 rounded-[14px] bg-surface p-1">
                      {prefs.statuses.map((s) => (
                        <button type="button" key={s.id} role="menuitem"
                          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition duration-150 hover:bg-muted md:min-h-8"
                          onClick={async () => { setStatusOpen(false); if (s.id !== p.statusId) { await saveAccount(account.id, { ...p, statusId: s.id }); toast(`状态已改为「${s.label}」`); } }}>
                          <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}
                          {s.id === p.statusId && <Check strokeWidth={1.75} size={14} className="ml-auto text-primary" />}
                        </button>))}
                    </span>)}
                </span>
              </h2>
              {p.url && (url
                ? <a href={url} target="_blank" rel="noreferrer"
                    className="fv-textbtn mt-0.5 block truncate py-3 -my-3 text-[13px] text-primary transition duration-150 hover:underline md:py-2 md:-my-2" title={p.url}>{p.url}</a>
                : <span className="mt-0.5 block truncate text-[13px] text-sub" title={p.url}>{p.url}</span>)}
            </div>
          </div>
          <div className="fv-hero-actions flex w-full shrink-0 items-center gap-1.5">
            {url && p.password && (
              <button type="button" className={`${btnPrimary} fv-hero-copy flex-1 px-3.5`}
                onClick={async () => { await copy(p.password, '密码'); window.open(url, '_blank', 'noopener'); }}>
                <ExternalLink size={15} strokeWidth={1.75} />复制并打开</button>
            )}
            <button type="button" aria-label="编辑" title="编辑" disabled={offline}
              className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg bg-hover/70 text-sub transition duration-150 active:scale-[0.98] hover:bg-hover hover:text-text disabled:opacity-40 md:min-h-8 md:min-w-8 dark:bg-white/[0.08] dark:hover:bg-hover"
              onClick={onEdit}>
              <Pencil size={16} strokeWidth={1.75} /></button>
            <button type="button" aria-label={p.pinned ? '取消置顶' : '置顶'} title={p.pinned ? '取消置顶' : '置顶'}
              disabled={offline}
              className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg bg-hover/70 text-sub transition duration-150 active:scale-[0.98] hover:bg-hover hover:text-text disabled:opacity-40 md:min-h-8 md:min-w-8 dark:bg-white/[0.08] dark:hover:bg-hover"
              onClick={async () => { await saveAccount(account.id, { ...p, pinned: !p.pinned }); toast(p.pinned ? '已取消置顶' : '已置顶'); }}>
              <Star size={16} strokeWidth={1.75} className={p.pinned ? 'fill-warn text-warn' : ''} />
            </button>
            <div className="relative shrink-0" ref={moreMenuRef}>
              <button type="button" aria-label="账号更多操作" title="更多操作" aria-haspopup="menu" aria-expanded={menuOpen}
                className="grid min-h-11 min-w-11 place-items-center rounded-lg bg-hover/70 text-sub transition duration-150 active:scale-[0.98] hover:bg-hover hover:text-text md:min-h-8 md:min-w-8 dark:bg-white/[0.08] dark:hover:bg-hover"
                onClick={() => setMenuOpen(!menuOpen)}>
                <MoreHorizontal size={16} strokeWidth={1.75} /></button>
              {menuOpen && (
                  <div role="menu" className="fv-menu fv-shadow-modal absolute right-0 top-full z-20 mt-1.5 w-56 rounded-[14px] bg-surface p-1">
                    {onClone && (
                      <button type="button" role="menuitem" disabled={offline}
                        className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition duration-150 hover:bg-muted disabled:opacity-50 md:min-h-8"
                        onClick={() => { setMenuOpen(false); onClone(); }}>
                        <CopyPlus size={15} strokeWidth={1.75} />复制为新账号</button>
                    )}
                    <button type="button" role="menuitem" disabled={offline}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition duration-150 hover:bg-muted disabled:opacity-50 md:min-h-8"
                      onClick={() => { setMenuOpen(false); onEdit(); }}>
                      <Pencil size={15} strokeWidth={1.75} />编辑</button>
                    {__FV_EDITION__ === 'pro' && ShareEntryGate && (
                    <Suspense fallback={null}>
                      <ShareEntryGate>
                        <button type="button" role="menuitem" disabled={offline}
                          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition duration-150 hover:bg-muted disabled:opacity-50 md:min-h-8"
                          onClick={() => { setMenuOpen(false); setShareOpen(true); }}>
                          <Flame size={15} strokeWidth={1.75} />临时分享（阅后即焚）</button>
                      </ShareEntryGate>
                    </Suspense>
                    )}
                    <button type="button" role="menuitem" disabled={offline}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm text-sub transition duration-150 hover:bg-danger/10 hover:text-danger-text disabled:opacity-50 md:min-h-8"
                      onClick={() => { setMenuOpen(false); onTrash(); }}>
                      <Trash2 size={15} strokeWidth={1.75} />移入回收站</button>
                  </div>
              )}
            </div>
            {onClose && <button type="button" aria-label="关闭" title="关闭"
              className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
              onClick={onClose}><X size={17} strokeWidth={1.75} /></button>}
          </div>
        </div>
        {myIdentities.length > 0 && (
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {myIdentities.map((i) => (
              <button type="button" key={i.id} title={`查看身份「${i.payload.name}」`}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full pl-1.5 pr-3 text-[13px] font-medium transition duration-150 active:scale-[0.98] hover:opacity-75 md:min-h-8"
                style={{ background: i.payload.color + '1F', color: i.payload.color }}
                onClick={() => navigate(`/identities/${encodeURIComponent(i.id)}`)}>
                <IdentityEmblem icon={i.payload.icon} color={i.payload.color} size={16} />{i.payload.name}</button>
            ))}
          </div>
        )}

        <Section title="登录凭据">
          <CopyRow label="账号" value={p.account} />
          {p.password && (
            <FieldRow label="密码" copyTitle="点击复制密码"
              onCopy={() => copy(p.password, '密码')}
              actions={<>
                <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8" aria-label="显隐密码"
                  onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}</button>
                <CopyBtn text={p.password} label="密码" />
              </>}>
              <span className={`fv-blur-sensitive block truncate ${showPassword ? secretBlur : ''}`}>
                {showPassword ? <ColoredPassword value={p.password} /> : <span className="mono">••••••••</span>}
              </span>
            </FieldRow>
          )}
          <CopyRow label="平台 ID" value={p.platformId} />
          <CopyRow label="用户名" value={p.username} />
          <CopyRow label="辅助邮箱" value={p.recoveryEmail} />
          {!p.account && !p.password && !p.platformId && !p.username && !p.recoveryEmail
            && <p className="px-4 py-3 text-sm text-sub">暂无凭据信息</p>}
        </Section>

        {related.length > 0 && (
          <Section title="安全关联">
            <button type="button" className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm transition hover:bg-hover/50 dark:hover:bg-white/[0.04]"
              onClick={() => setShowRelated(!showRelated)} aria-expanded={showRelated}>
              <Link2 size={15} strokeWidth={1.75} className="shrink-0 text-primary" />
              <span className="flex-1">辅助邮箱关联 <span className="tabular-nums">{related.length}</span> 个账号</span>
              <ChevronDown strokeWidth={1.75} size={15} className={`text-sub transition ${showRelated ? 'rotate-180' : ''}`} />
            </button>
            {showRelated && related.map((a) => (
              <button type="button" key={a.id}
                className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left transition hover:bg-hover/50 dark:hover:bg-white/[0.04]"
                onClick={() => (onSelectAccount ? onSelectAccount(a.id) : openAccount(a.id))}>
                <ServiceBadge service={a.payload.service} serviceKey={a.payload.serviceKey} size={26} url={a.payload.url} override={a.payload.iconOverride} />
                <span className="min-w-0 flex-1">
                  <span className="fv-private block truncate text-sm font-medium">{a.payload.service}</span>
                  <span className="fv-private mono block truncate text-xs text-sub">{a.payload.account || a.payload.recoveryEmail}</span>
                </span>
              </button>
            ))}
          </Section>
        )}

        {p.totpSecret && (
          <Section title="两步验证" action={vaultTotpOn ? (
            <button type="button" aria-label="显示 2FA 二维码" title="用验证器扫码备份"
              className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
              onClick={async () => {
                const uri = totpUri(p.totpSecret, p.account || p.username || p.service, p.service);
                setQrDataUrl(uri ? await QRCode.toDataURL(uri, { width: 240, margin: 2 }) : '');
                setQrOpen(true);
              }}><QrCode size={16} strokeWidth={1.75} /></button>
          ) : undefined}>
            <div className="px-4 py-3.5">
              <TotpDisplay secret={p.totpSecret} label={p.account} issuer={p.service} big blurred={!!secretBlur} />
              {p.totpRecoveryCodes && (
                <div className="mt-3 overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
                  <EntryRow icon={KeyRound} title="2FA 恢复码"
                    summary={<><span className="tabular-nums">{p.totpRecoveryCodes.split(/[\s,;]+/).filter(Boolean).length}</span> 条</>}
                    onClick={() => setShowRecovery(true)} />
                </div>
              )}
            </div>
          </Section>
        )}

        {customFields.length > 0 && (
          <Section title="自定义字段">
            {customFields.map((f, i) => (
              <FieldRow key={i} label={f.key} copyTitle={f.value ? `点击复制${f.key}` : f.key}
                onCopy={() => { if (f.value) void copy(f.value, f.key || '字段', Boolean(f.sensitive)); }}
                actions={<>
                  {f.sensitive && (
                    <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8" aria-label="显隐字段"
                      onClick={() => { const n = new Set(revealed); n.has(i) ? n.delete(i) : n.add(i); setRevealed(n); }}>
                      {revealed.has(i) ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
                    </button>
                  )}
                  {f.value && <CopyBtn text={f.value} label={f.key || '字段'} sensitive={Boolean(f.sensitive)} />}
                </>}>
                <span className={`mono fv-blur-sensitive block truncate ${f.sensitive && revealed.has(i) ? secretBlur : ''} ${f.value ? '' : 'text-sub'}`}>
                  {!f.value ? '—' : f.sensitive && !revealed.has(i) ? '••••••••' : f.value}
                </span>
              </FieldRow>
            ))}
          </Section>
        )}

        {history.length > 0 && (
          <div className="mt-6 overflow-hidden rounded-[12px] bg-surface fv-shadow-card">
            <FeatureGate feature="password_history" title="密码历史">
              <EntryRow icon={History} title="密码历史"
                summary={<><span className="tabular-nums">{history.length}</span> 条</>}
                onClick={() => setShowHistory(true)} />
            </FeatureGate>
          </div>
        )}

        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between px-1">
            <h3 className={sectionTitleCls}>账号资产（<span className="tabular-nums">{myAssets.length}</span>）</h3>
            <GatedButton feature="digital_assets" label="添加账号资产" className={btnText} disabled={offline}>
              <button type="button" className={btnText} disabled={offline} onClick={() => setAssetEditing('new')}>+ 添加账号资产</button>
            </GatedButton>
          </div>
          <div className="space-y-2">
            {myAssets.map((a) => (
              <AssetCard key={a.id} asset={a} inset onEdit={() => setAssetEditing(a)}
                onDelete={async () => { await api('/trash/move', { method: 'POST', body: { assets: [a.id] } }); await sync(); toast('资产已移入回收站'); }} />
            ))}
            {myAssets.length === 0
              && <p className="rounded-[12px] bg-surface px-4 py-3.5 text-sm text-sub fv-shadow-card">暂无资产，如仓库、域名、服务器可挂在这里</p>}
          </div>
        </div>
        <Section title="备注">
          {notesDraft !== null ? (
            <div className="px-4 py-3"><textarea autoFocus rows={3} value={notesDraft} aria-label="编辑备注"
              className={`${inputCls} resize-none`}
              onChange={(e) => setNotesDraft(e.target.value)}
              onBlur={async () => { const v = notesDraft; setNotesDraft(null);
                if (v !== p.notes && !offline) { await saveAccount(account.id, { ...p, notes: v }); toast('备注已保存'); } }} /></div>
          ) : (
            <button type="button" disabled={offline} title="点击编辑备注"
              className="fv-private block w-full whitespace-pre-wrap break-words px-4 py-3.5 text-left text-sm leading-relaxed transition hover:bg-hover/50 disabled:opacity-60 dark:hover:bg-white/[0.04]"
              onClick={() => setNotesDraft(p.notes)}>
              {p.notes || <span className="text-sub">点击添加备注…</span>}
            </button>
          )}
        </Section>
        {(account.createdAt || account.updatedAt) && (
          <p className="mt-8 text-center text-xs tabular-nums text-faint">
            {account.createdAt ? `创建于 ${fmtDate(account.createdAt)}` : ''}
            {account.createdAt && account.updatedAt ? ' · ' : ''}
            {account.updatedAt ? `更新于 ${fmtDate(account.updatedAt)}` : ''}
          </p>
        )}
        </div>
      </div>
      {!hideFooter && (
      <div className="fv-glass shrink-0 border-t border-hairline">
        <div className="mx-auto flex w-full max-w-[660px] items-center justify-end gap-2 px-5 py-3 md:px-8">
          <button type="button" className={`${btnPrimary} px-5`} onClick={onEdit} disabled={offline}
            title={offline ? '离线只读模式' : undefined}><Pencil strokeWidth={1.75} size={16} />编辑</button>
          <button type="button" className={`${btnGhost} text-sub transition hover:bg-danger/10 hover:text-danger-text`}
            onClick={onTrash} disabled={offline} title={offline ? '离线只读模式' : undefined}>
            <Trash2 strokeWidth={1.75} size={16} />移入回收站</button>
        </div>
      </div>
      )}
      <Modal open={showRecovery} onClose={() => setShowRecovery(false)} title="2FA 恢复码">
        <p className="mb-2 text-sm text-sub">{vaultTotpOn ? '点选复制，用过请勾选。' : '只读查看，用过请勾选。'}</p>
        <div>
      {p.totpRecoveryCodes.split(/[\s,;]+/).map((c) => c.trim()).filter(Boolean).map((code, i) => {
        const used = (p.recoveryCodesUsed ?? []).includes(code);
        return (
          <div key={`${code}-${i}`} className="flex items-center gap-2 border-b border-hairline py-1.5 last:border-0">
            <Checkbox checked={used} disabled={offline} ariaLabel={`标记恢复码已使用`}
              onChange={async (v) => {
                const cur = new Set(p.recoveryCodesUsed ?? []);
                v ? cur.add(code) : cur.delete(code);
                await saveAccount(account.id, { ...p, recoveryCodesUsed: [...cur] });
              }} />
            <button type="button" title={vaultTotpOn ? '点击复制恢复码' : undefined}
              className={`mono fv-blur-sensitive flex min-h-11 min-w-0 flex-1 items-center truncate text-left text-sm transition duration-150 md:min-h-8 ${secretBlur} ${used ? 'text-sub line-through' : ''}`}
              onClick={() => { if (vaultTotpOn) void copy(code, '恢复码'); }}>{code}</button>
            {used && <span className="shrink-0 text-xs text-sub">已使用</span>}
            {vaultTotpOn && <CopyBtn text={code} label="恢复码" />}
          </div>
        );
      })}
        </div>
      </Modal>
      <Modal open={showHistory && historyEnabled} onClose={() => setShowHistory(false)} title="密码历史">
        <p className="mb-2 text-sm text-sub">最近 5 条，点击复制。</p>
        <div>
          {history.map((h, i) => (
            <div key={i} className="flex items-center justify-between gap-2 border-b border-hairline py-2.5 last:border-0">
              <div className="min-w-0">
                <span className={`mono fv-blur-sensitive block text-sm ${secretBlur}`} title="旧密码已脱敏，点击右侧复制">
                  {h.password.length > 4 ? `${h.password.slice(0, 2)}••••••${h.password.slice(-2)}` : '••••••'}</span>
                <div className="text-xs tabular-nums text-sub">{new Date(h.changedAt).toLocaleString()} 更换</div>
              </div>
              <CopyBtn text={h.password} label="旧密码" />
            </div>
          ))}
        </div>
      </Modal>
      {__FV_EDITION__ === 'pro' && ShareModal && (
        <Suspense fallback={null}>
          <ShareModal account={p} accountId={account.id} open={shareOpen} onClose={() => setShareOpen(false)} />
        </Suspense>)}
      <Modal open={qrOpen && vaultTotpOn} onClose={() => setQrOpen(false)} title="2FA 二维码">
        <div className="flex flex-col items-center gap-3 py-2">
          {qrDataUrl
            ? <img src={qrDataUrl} alt="otpauth 二维码" className="h-[240px] w-[240px] rounded-[12px] bg-white p-2" />
            : <p className="text-sm text-danger-text">2FA 密钥无效，无法生成二维码</p>}
          <p className="text-center text-sm text-sub">用手机验证器 App 扫码，即可备份「{p.service}」的两步验证。</p>
        </div>
      </Modal>
      <Modal open={!!assetEditing && (assetEditing !== 'new' || assetsEnabled)}
        onClose={() => setAssetEditing(null)}
        title={assetEditing === 'new' ? '添加账号资产' : '编辑资产'}>
        <AssetForm scope="account" initial={assetEditing !== 'new' ? assetEditing?.payload : undefined}
          onCancel={() => setAssetEditing(null)}
          onSave={async (payload: AssetPayload) => {
            await saveAsset(assetEditing !== 'new' ? assetEditing.id : null, 'account', account.id, payload);
            setAssetEditing(null); toast('资产已保存');
          }} />
      </Modal>
    </div>
  );
}

/** Mobile drawer wrapper around the same detail canvas. */
export function AccountDrawer({ account, onClose, onEdit, onTrash, onSelectAccount, onClone }: {
  account: Decrypted<AccountPayload>; onClose: () => void; onEdit: () => void; onTrash: () => void;
  onSelectAccount?: (id: string) => void; onClone?: () => void;
}) {
  return (
    <div className="fixed inset-0 z-40 lg:hidden">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={`${account.payload.service} 账号详情`}
        className="absolute right-0 top-0 flex h-full w-full flex-col border-l border-hairline bg-canvas sm:max-w-[560px]">
        <AccountDetail account={account} onClose={onClose} onEdit={onEdit} onTrash={onTrash}
          onSelectAccount={onSelectAccount} onClone={onClone} />
      </div>
    </div>
  );
}
