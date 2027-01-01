import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Copy, Check, Eye, EyeOff, Dices, Plus, Trash2, User, KeyRound, X, ChevronDown, ScanLine, Crown, Server, Globe, Ticket, Cloud, Smartphone, CreditCard, Wallet, IdCard, MonitorSmartphone, MapPin, Package, Folder, Briefcase, Shield, Database, HardDrive, Wifi, Car, Home, Gift, Star, Lock, Landmark, Bitcoin, Plane, Heart } from 'lucide-react';
import type { AccountPayload, AssetPayload, AssetCustomField, AssetTypeScope, IconOverride } from '@facetvault/shared';
import { resolveAssetType, withAssetTypeDefaults, applyAssetDefaultFields } from '@facetvault/shared';
import { suggestServices, type ServicePreset } from '../lib/services.js';
import { ServiceBadge } from './ui/index.js';
import { IconPicker, iconOverrideLabel } from './iconPicker.js';
import { daysUntil } from '../lib/security.js';
import { safeHttpUrl, normalizeUrlInput } from '../lib/safeUrl.js';
import { normalizeServiceKey } from '@facetvault/shared';
import { useVault } from '../stores/vault.js';
import { registerSessionCleanup, trackBlobUrl, revokeBlobUrl } from '../lib/cleanup.js';
import { generatePassword } from '../crypto/index.js';
import { computeTotp, cleanTotpSecret, validateTotpSecret } from '../crypto/totp.js';
import { emptyAccount } from '../lib/emptyAccount.js';
import { passwordStrength, generatePassphrase } from '../lib/password.js';
import { QUICK_FIELDS, appendQuickField, topUsernames, normalizeExpiryWarnDays, generatePin } from '../lib/convenience.js';
import { decodeTotpQrImage } from '../lib/qr.js';
import { isCardNumberLike, groupCardNumber, ungroupCardNumber } from '../lib/format.js';
import { Field, inputCls, btnPrimary, btnGhost, btnDanger, Modal, AsyncButton, modalFooterCls, Checkbox, btnText, btnTextDanger, DiscardConfirm } from './ui/index.js';
import { AppleDatePicker, AppleSelect } from './appleControls.js';
import { useDismissableLayer } from './dismiss.js';
import { FeatureGate, useFeature, type FeatureKey } from '../modules/featureGate.js';

import { toast } from '../lib/toast.js';
export { setToast, toast } from '../lib/toast.js';

// Single clipboard auto-clear timer shared by toast + countdown capsule.
let clipboardTimer: ReturnType<typeof setTimeout> | null = null;
let clipboardState: { deadline: number; label: string } | null = null;
const clipboardListeners = new Set<() => void>();
const notifyClipboard = () => clipboardListeners.forEach((fn) => fn());
async function clearClipboardNow() {
  if (clipboardTimer) clearTimeout(clipboardTimer);
  clipboardTimer = null; clipboardState = null; notifyClipboard();
  try { await navigator.clipboard.writeText(''); } catch { /* background: silent */ }
}
// Lock/logout: stop the auto-clear timer and wipe the clipboard now, so a
// copied secret never outlives the unlocked session.
registerSessionCleanup(() => { void clearClipboardNow(); });
const SENSITIVE_LABEL = /密码|验证码|动态码|恢复码|密钥|卡密|邀请码|secret|token|cvv/i;
/** Unified copy path: writes, reports honestly (never fake success), and
 *  auto-clears after the user's clipboardClearSeconds when autoClear.
 *  Returns true only when the clipboard write actually succeeded. */
export async function copyWithAutoClear(text: string, label: string, autoClear: boolean): Promise<boolean> {
  const secs = useVault.getState().prefs.clipboardClearSeconds;
  try { await navigator.clipboard.writeText(text); }
  catch { toast('复制失败，请手动长按复制'); return false; }
  toast(secs > 0 && autoClear ? `已复制${label}，${secs} 秒后自动清空剪贴板` : `已复制${label}`);
  if (clipboardTimer) clearTimeout(clipboardTimer);
  clipboardTimer = null; clipboardState = null;
  if (secs > 0 && autoClear) {
    clipboardState = { deadline: Date.now() + secs * 1000, label };
    clipboardTimer = setTimeout(() => { void clearClipboardNow(); }, secs * 1000);
  }
  notifyClipboard();
  return true;
}
/** autoClear = explicit sensitive flag OR sensitive-looking label. */
export async function copyText(text: string, label: string, sensitive?: boolean): Promise<boolean> {
  return copyWithAutoClear(text, label, Boolean(sensitive) || SENSITIVE_LABEL.test(label));
}
/** Micro capsule: 剪贴板 Ns × — click × to clear immediately. */
export function ClipboardCapsule({ variant = 'mobile' }: { variant?: 'sidebar' | 'mobile' } = {}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((x) => x + 1);
    clipboardListeners.add(fn);
    const t = setInterval(fn, 500);
    return () => { clipboardListeners.delete(fn); clearInterval(t); };
  }, []);
  if (!clipboardState) return null;
  const remain = Math.max(0, Math.ceil((clipboardState.deadline - Date.now()) / 1000));
  if (remain <= 0) return null;
  return (
    <div className={variant === 'sidebar'
        ? 'fv-capsule fv-glass flex items-center gap-1.5 rounded-full border border-hairline py-1 pl-3 pr-1 text-xs'
        : 'fv-capsule fv-glass fv-shadow-modal fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 z-[60] flex items-center gap-1.5 rounded-full border border-hairline py-1 pl-3 pr-1 text-xs md:hidden'}
      role="status" aria-label={`剪贴板将在 ${remain} 秒后清空`}>
      <span className="text-sub">剪贴板</span>
      {variant === 'sidebar' && <span className="flex-1" />}
      <span className="mono font-medium tabular-nums">{remain}s</span>
      <button type="button" aria-label="立即清空剪贴板" title="立即清空剪贴板"
        className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
        onClick={async () => { await clearClipboardNow(); toast('已清空剪贴板'); }}>
        <X size={13} strokeWidth={1.75} /></button>
    </div>
  );
}
export function CopyBtn({ text, label, icon = 'copy', sensitive }: { text: string; label: string; icon?: 'copy' | 'user' | 'key'; sensitive?: boolean }) {
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const clearSecs = useVault((st) => st.prefs.clipboardClearSeconds);
  const autoClear = Boolean(sensitive) || SENSITIVE_LABEL.test(label);
  const title = autoClear && clearSecs > 0
    ? `复制${label}（${clearSecs} 秒后自动清空剪贴板）` : `复制${label}`;
  return <button type="button" title={title} className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text disabled:opacity-50 md:min-h-8 md:min-w-8" aria-label={`复制${label}`} disabled={busy}
    onClick={async (e) => { e.stopPropagation(); if (busy) return; setBusy(true);
      try { if (await copyText(text, label, sensitive)) { setDone(true); setTimeout(() => setDone(false), 1500); } }
      finally { setBusy(false); } }}>
    {done ? <Check size={16} strokeWidth={1.75} className="text-ok-text" /> : icon === 'user' ? <User size={16} strokeWidth={1.75} /> : icon === 'key' ? <KeyRound size={16} strokeWidth={1.75} /> : <Copy size={16} strokeWidth={1.75} />}
  </button>;
}
/** Feature-gated action button: enabled renders children as-is; locked
 *  + hide renders nothing; locked + lock keeps the original button
 *  shape (same class) with a lock affordance jumping to billing. */
export function GatedButton({ feature, label, className, disabled, children }: {
  feature: FeatureKey; label: string; className?: string;
  disabled?: boolean; children: ReactNode;
}) {
  return (
    <FeatureGate feature={feature} locked={(f) => (
      <button type="button" className={className} disabled={disabled}
        aria-label={`${label}未开通，升级套餐解锁`}
        title={`${label}未开通，升级套餐解锁`}
        onClick={() => void f.goUpgrade()}>
        <Lock size={14} strokeWidth={1.75} aria-hidden />{label}
        <span className="text-xs font-medium text-primary">升级解锁</span>
      </button>
    )}>{children}</FeatureGate>
  );
}
/** Feature-gated menu item: same contract as GatedButton, menu shape. */
export function GatedMenuItem({ feature, label, icon: Icon, className, children }: {
  feature: FeatureKey; label: string; icon: any; className?: string;
  children: ReactNode;
}) {
  return (
    <FeatureGate feature={feature} locked={(f) => (
      <button type="button" role="menuitem" className={className}
        aria-label={`${label}未开通，升级套餐解锁`}
        onClick={() => void f.goUpgrade()}>
        <Icon size={15} strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate text-left">{label}</span>
        <Lock size={13} strokeWidth={1.75} aria-hidden className="shrink-0" />
        <span className="shrink-0 text-xs font-medium text-primary">升级解锁</span>
      </button>
    )}>{children}</FeatureGate>
  );
}
/** Password with soft per-class coloring: letters main, digits soft blue, symbols soft amber. */
export function ColoredPassword({ value, className = '' }: { value: string; className?: string }) {
  return (
    <span className={`mono tabular-nums break-all ${className}`}>
      {[...value].map((ch, i) => (
        <span key={i} className={/\d/.test(ch) ? 'text-primary dark:text-primary'
          : /[A-Za-z]/.test(ch) ? '' : 'text-warn-text'}>{ch}</span>
      ))}
    </span>
  );
}
const FIELD_TEMPLATES: { label: string; fields: { key: string; sensitive?: boolean }[] }[] = [
  { label: '服务器 / VPS', fields: [
    { key: 'IP 地址' }, { key: 'SSH 端口' }, { key: 'Root 密码', sensitive: true },
    { key: '地区 / 机房' }, { key: '续费日期' }] },
  { label: '银行卡 / 信用卡', fields: [
    { key: '持卡人' }, { key: '有效期 (MM/YY)' }, { key: '安全码 CVV', sensitive: true },
    { key: '账单邮编' }, { key: '发卡行' }] },
  { label: '域名 / DNS', fields: [
    { key: '注册商' }, { key: 'DNS 服务商' }, { key: '续费日期' },
    { key: '转移码 EPP', sensitive: true }] },
  { label: 'API / 开发者', fields: [
    { key: 'API Key', sensitive: true }, { key: 'Secret Key', sensitive: true },
    { key: 'Endpoint' }, { key: '权限范围' }] },
];
export function CustomFieldsEditor({ fields, onChange, gated = true }: {
  fields: AssetCustomField[]; onChange: (f: AssetCustomField[]) => void;
  /** Account/identity fields follow the custom_fields module; asset
   *  fields ride on digital_assets instead, so AssetForm opts out. */
  gated?: boolean;
}) {
  const customFieldsFeature = useFeature('custom_fields');
  // Downgrade: stored fields stay visible read-only (never trapped),
  // adding/editing is locked; with nothing stored the entry vanishes
  // (hide) or becomes a locked row (lock).
  const readOnly = gated && !customFieldsFeature.enabled;
  const [tplOpen, setTplOpen] = useState(false);
  const tplMenuRef = useRef<HTMLSpanElement>(null);
  // Unified stack: outside press / Escape close only this menu, never
  // the enclosing Modal (form data stays put).
  useDismissableLayer(tplOpen, () => setTplOpen(false), [tplMenuRef]);
  const applyTemplate = (tpl: typeof FIELD_TEMPLATES[number]) => {
    setTplOpen(false);
    const existing = new Set(fields.map((f) => f.key.trim()));
    const additions = tpl.fields
      .filter((f) => !existing.has(f.key))
      .map((f) => ({ key: f.key, value: '', sensitive: !!f.sensitive }));
    if (!additions.length) { toast('该模板字段已全部存在'); return; }
    // Drop untouched blank rows so the template lands cleanly; never
    // overwrite anything the user already filled in.
    const kept = fields.filter((f) => f.key.trim() || f.value.trim());
    onChange([...kept, ...additions]);
    toast(`已套用「${tpl.label}」模板，新增 ${additions.length} 个字段`);
  };
  if (readOnly && fields.length === 0) {
    return (
      <div className="overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
        <FeatureGate feature="custom_fields" title="自定义字段"><></></FeatureGate>
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-medium text-sub">自定义字段</span>
        {readOnly && customFieldsFeature.display === 'lock' && (
          <button type="button" aria-label="自定义字段未开通，升级套餐解锁"
            className="fv-textbtn flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-medium text-sub transition duration-150 hover:bg-muted md:min-h-8"
            onClick={() => void customFieldsFeature.goUpgrade()}>
            <Lock size={13} strokeWidth={1.75} aria-hidden />
            <span className="text-xs font-medium text-primary">升级解锁</span></button>
        )}
        {!readOnly && (<span className="flex items-center gap-1">
          <span className="relative" ref={tplMenuRef}>
            <button type="button" aria-haspopup="menu" aria-expanded={tplOpen}
              className="fv-textbtn flex min-h-11 items-center gap-0.5 rounded-lg px-2 text-sm font-medium text-primary transition duration-150 hover:bg-muted md:min-h-8"
              onClick={() => setTplOpen(!tplOpen)}>
              套用模板<ChevronDown size={14} strokeWidth={1.75}
                className={`transition-transform ${tplOpen ? 'rotate-180' : ''}`} /></button>
            {tplOpen && (
              <span role="menu" className="fv-menu fv-shadow-modal absolute right-0 top-full z-20 mt-1 block w-44 rounded-[14px] bg-surface p-1">
                {FIELD_TEMPLATES.map((tpl) => (
                  <button type="button" key={tpl.label} role="menuitem"
                    className="flex min-h-11 w-full items-center rounded-lg px-3 text-left text-sm transition duration-150 hover:bg-muted md:min-h-8"
                    onClick={() => applyTemplate(tpl)}>{tpl.label}</button>
                ))}
              </span>)}
          </span>
          <button type="button" className="fv-textbtn flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-medium text-primary transition duration-150 hover:bg-muted md:min-h-8"
            onClick={() => onChange([...fields, { key: '', value: '', sensitive: false }])}>
            <Plus strokeWidth={1.75} size={14} />添加</button>
        </span>)}
      </div>
      {!readOnly && (<div className="mb-2 flex flex-wrap gap-1.5" aria-label="常用字段快捷添加">
        {QUICK_FIELDS.map((q) => {
          const exists = fields.some((f) => f.key.trim() === q.key);
          return (
            <button type="button" key={q.key} disabled={exists}
              aria-label={`添加字段 ${q.key}`}
              className="inline-flex min-h-11 items-center rounded-full bg-muted px-3 text-[13px] font-medium text-sub transition duration-150 active:scale-[0.98] hover:text-text disabled:opacity-40 md:min-h-8 dark:bg-white/[0.06]"
              onClick={() => onChange(appendQuickField(fields, q,
                (qq) => ({ key: qq.key, value: '', sensitive: qq.sensitive })))}>
              + {q.key}</button>
          );
        })}
      </div>)}
      {fields.map((f, i) => (
        <div key={i} className="flex gap-2 mb-2 items-center">
          <input className={`${inputCls} min-w-0 flex-[1]`} placeholder="字段名" autoComplete="off" value={f.key}
            readOnly={readOnly} aria-readonly={readOnly || undefined}
            onChange={(e) => { const cf = [...fields]; cf[i] = { ...f, key: e.target.value }; onChange(cf); }} />
          <input className={`${inputCls} mono min-w-0 flex-[2]`} placeholder="值" autoComplete="off" value={f.value}
            readOnly={readOnly} aria-readonly={readOnly || undefined}
            onChange={(e) => { const cf = [...fields]; cf[i] = { ...f, value: e.target.value }; onChange(cf); }} />
          <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-1 text-xs md:min-h-8">
            <Checkbox checked={f.sensitive} ariaLabel="敏感字段" disabled={readOnly}
              onChange={(v) => { const cf = [...fields]; cf[i] = { ...f, sensitive: v }; onChange(cf); }} />敏感</label>
          {!readOnly && (
          <button type="button" className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8" aria-label="删除字段"
            onClick={() => onChange(fields.filter((_, x) => x !== i))}>
            <Trash2 size={16} strokeWidth={1.75} /></button>)}
        </div>
      ))}
    </div>
  );
}
export function TotpRing({ remaining, period }: { remaining: number; period: number }) {
  const r = 6.5, c = 2 * Math.PI * r;
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90 shrink-0" aria-hidden>
      <circle cx="8" cy="8" r={r} fill="none" strokeWidth="1.75" className="stroke-hairline dark:stroke-white/10" />
      <circle cx="8" cy="8" r={r} fill="none" strokeWidth="1.75" strokeLinecap="round"
        stroke="var(--primary)"
        strokeDasharray={c} strokeDashoffset={c * (1 - remaining / period)}
        style={{ transition: 'stroke-dashoffset 1s linear' }} />
    </svg>
  );
}
export function TotpDisplay({ secret, label, issuer, big, blurred }: { secret: string; label?: string; issuer?: string; big?: boolean; blurred?: boolean }) {
  // Downgrade: a stored secret stays viewable read-only, but the copy
  // entry disappears with the vault_totp module.
  const vaultTotpOn = useFeature('vault_totp').enabled;
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const result = computeTotp(secret, label, issuer);
  if (!result) return <span className="text-sm text-danger-text">2FA 密钥无效</span>;
  return (
    <div className="flex items-center gap-2">
      <span key={result.code} className={`fv-totp-code mono font-semibold tabular-nums tracking-wider fv-blur-sensitive ${big ? 'text-3xl' : 'text-base'} ${result.remaining <= 5 ? 'text-primary' : ''} ${blurred ? 'blur-md select-none' : ''}`}>
        {result.code.slice(0, 3)} {result.code.slice(3)}
      </span>
      <TotpRing remaining={result.remaining} period={result.period} />
      <span className="mono w-7 text-xs tabular-nums text-sub">{result.remaining}s</span>
      {vaultTotpOn && <CopyBtn text={result.code} label="验证码" />}
    </div>
  );
}
/** Real-time strength bar: 弱 / 中 / 强 / 极强. */
export function PasswordStrengthBar({ value }: { value: string }) {
  if (!value) return null;
  const st = passwordStrength(value);
  const color = ['bg-danger', 'bg-warn', 'bg-ok', 'bg-ok'][st.score];
  const text = ['text-danger-text', 'text-warn-text', 'text-ok-text', 'text-ok-text'][st.score];
  return (
    <div className="mt-1.5 flex items-center gap-2" aria-label={`密码强度${st.label}`}>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${st.percent}%` }} />
      </div>
      <span className={`text-xs font-medium ${text}`}>{st.label}</span>
    </div>
  );
}
export function PasswordField({ value, onChange, placeholder }: {
  value: string; onChange?: (v: string) => void; placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const [len, setLen] = useState(20);
  const [opts, setOpts] = useState({ upper: true, lower: true, digits: true, symbols: true, excludeAmbiguous: true });
  const [genMode, setGenMode] = useState<'random' | 'passphrase'>('random');
  const [wordCount, setWordCount] = useState(5);
  const [separator, setSeparator] = useState('-');
  return (
    <div>
      <div className="relative">
        <input className={`${inputCls} mono ${onChange ? 'pr-[8.75rem] md:pr-28' : 'pr-24 md:pr-[4.5rem]'}`} type={show ? 'text' : 'password'} value={value}
          placeholder={placeholder} readOnly={!onChange}
          onChange={(e) => onChange?.(e.target.value)} autoComplete="new-password" />
        <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center">
          <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8" onClick={() => setShow(!show)} aria-label="显隐密码">
            {show ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
          </button>
          {value && <CopyBtn text={value} label="密码" />}
          {onChange && <button type="button" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8" onClick={() => setGenOpen(!genOpen)} aria-label="密码生成器">
            <Dices size={16} strokeWidth={1.75} /></button>}
        </div>
      </div>
      <PasswordStrengthBar value={value} />
      {genOpen && onChange && (
        <div className="mt-2 rounded-[12px] bg-canvas dark:bg-white/[0.04] p-3 space-y-2">
          <div className="flex flex-wrap gap-1.5" aria-label="场景预设">
            {([
              ['16位强密', () => generatePassword(16, { upper: true, lower: true, digits: true, symbols: true, excludeAmbiguous: true })],
              ['24位高强', () => generatePassword(24, { upper: true, lower: true, digits: true, symbols: true, excludeAmbiguous: true })],
              ['易读短语', () => generatePassphrase(5, '-')],
              ['纯数字 PIN', () => generatePin(6)],
            ] as const).map(([label, gen]) => (
              <button type="button" key={label}
                className="inline-flex min-h-11 items-center rounded-full bg-muted px-3 text-[13px] font-medium text-sub transition duration-150 active:scale-[0.98] hover:text-text md:min-h-8 dark:bg-white/[0.06]"
                onClick={() => { onChange(gen()); setShow(true); }}>{label}</button>
            ))}
          </div>
          <div className="flex gap-1 rounded-full bg-hover/70 p-0.5 dark:bg-white/[0.06]" role="tablist" aria-label="生成模式">
            {([['random', '随机密码'], ['passphrase', '易记词组']] as const).map(([m, label]) => (
              <button type="button" key={m} role="tab" aria-selected={genMode === m}
                className={`min-h-11 flex-1 rounded-full px-2 text-sm transition duration-150 active:scale-[0.98] md:min-h-8 ${genMode === m ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]' : 'text-sub hover:text-text'}`}
                onClick={() => setGenMode(m)}>{label}</button>
            ))}
          </div>
          {genMode === 'random' ? (<>
          <div className="flex items-center gap-2 text-sm">
            <span className="tabular-nums">长度 {len}</span>
            <input type="range" min={8} max={64} value={len} onChange={(e) => setLen(+e.target.value)} className="flex-1" />
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            {([['upper', '大写'], ['lower', '小写'], ['digits', '数字'], ['symbols', '符号'], ['excludeAmbiguous', '排除易混淆']] as const).map(([k, label]) => (
              <label key={k} className="flex min-h-11 cursor-pointer items-center gap-1 md:min-h-8">
                <Checkbox checked={opts[k]} onChange={(v) => setOpts({ ...opts, [k]: v })} ariaLabel={label} />{label}
              </label>
            ))}
          </div>
          </>) : (<>
          <div className="flex items-center gap-2 text-sm">
            <span className="tabular-nums">词数 {wordCount}</span>
            <input type="range" min={4} max={6} value={wordCount} onChange={(e) => setWordCount(+e.target.value)} className="flex-1" />
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span>分隔符</span>
            {['-', '_', '.', ' '].map((sep) => (
              <button type="button" key={sep} aria-pressed={separator === sep}
                className={`inline-flex min-h-11 items-center rounded-lg border px-3 text-[13px] font-medium mono transition duration-150 active:scale-[0.98] md:min-h-8 ${separator === sep ? 'border-primary bg-primary/10 text-primary' : 'border-hairline text-sub'}`}
                onClick={() => setSeparator(sep)}>{sep === ' ' ? '空格' : sep}</button>
            ))}
          </div>
          </>)}
          <button type="button" className={btnPrimary} onClick={() => {
            onChange(genMode === 'random' ? generatePassword(len, opts) : generatePassphrase(wordCount, separator));
            setShow(true);
          }}>生成并填入</button>
        </div>
      )}
    </div>
  );
}

export const capsuleCls = (active: boolean) => `inline-flex min-h-11 items-center justify-center rounded-full px-3 text-[13px] font-medium tabular-nums transition duration-150 active:scale-[0.98] md:min-h-8 ${active
  ? 'bg-primary/15 text-primary' : 'bg-muted text-sub hover:text-text dark:bg-white/[0.06]'}`;
/** Asset expiry: AppleDatePicker, no-expiry wording is 无到期 (not 永久). */
export function ExpiryField({ value, onChange }: {
  value: number | null; onChange: (v: number | null) => void;
}) {
  return <AppleDatePicker value={value} onChange={onChange}
    ariaLabel="到期日期" permanentLabel="无到期" />;
}

/** Expiry date + advance-reminder segmented control, gated by
 *  expiry_reminders. Existing values survive a downgrade (form
 *  state keeps them; only the editor hides / locks). */
export function ExpiryReminderFields({ expiresAt, remindDays, onChange }: {
  expiresAt: number | null | undefined; remindDays: number | undefined;
  onChange: (expiresAt: number | null, remindDays: number) => void;
}) {
  const f = useFeature('expiry_reminders');
  if (!f.known) return null;
  if (!f.enabled)
    return f.display === 'lock'
      ? <div className="overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
          <FeatureGate feature="expiry_reminders" title="到期提醒"><></></FeatureGate>
        </div>
      : null;
  const remind = remindDays === 14 || remindDays === 30 ? remindDays : 7;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="到期日（可选）"><ExpiryField value={expiresAt ?? null}
        onChange={(v) => onChange(v, remind)} /></Field>
      <Field label="提前提醒">
        <div className="flex rounded-[10px] bg-hover/70 p-0.5 dark:bg-white/[0.08]"
          role="tablist" aria-label="提前提醒">
          {[7, 14, 30].map((d) => (
            <button key={d} type="button" role="tab" aria-selected={remind === d}
              onClick={() => onChange(expiresAt ?? null, d)}
              className={`min-h-9 flex-1 rounded-[8px] px-2 text-[13px] font-medium transition ${remind === d ? 'bg-surface text-text fv-shadow-card' : 'text-sub'}`}>
              提前 {d} 天</button>))}
        </div>
      </Field>
    </div>
  );
}

export function AccountForm({ initial, onSave, onCancel, saving, onDirtyChange, warnDuplicate }: {
  initial?: AccountPayload; onSave: (p: AccountPayload) => Promise<void>; onCancel: () => void; saving?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  /** New/clone only: warn (never block) when service + login already exist. */
  warnDuplicate?: boolean;
}) {
  const prefs = useVault((s) => s.prefs);
  const accounts = useVault((s) => s.accounts);
  const identities = useVault((s) => s.identities);
  const currentUser = useVault((s) => s.user);
  const totpFeature = useFeature('vault_totp');
  const [accountFocused, setAccountFocused] = useState(false);
  const frequentIds = topUsernames([
    ...accounts.filter((a) => !a.deletedAt).flatMap((a) => [
      a.payload.account, a.payload.username, a.payload.recoveryEmail]),
    ...identities.filter((i) => !i.deletedAt).map((i) => i.payload.name),
    currentUser?.email,
  ].filter((v) => !!v && (v.includes('@') || v.length >= 3)));
  const [form, setForm] = useState<AccountPayload>(initial ?? emptyAccount());
  const [error, setError] = useState('');
  const [innerBusy, setInnerBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const busy = !!saving || innerBusy;
  const initialSnapshot = useRef(JSON.stringify(initial ?? emptyAccount()));
  const dirty = JSON.stringify(form) !== initialSnapshot.current;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  const totpError = validateTotpSecret(form.totpSecret);
  const services = [...new Set(accounts.filter((a) => !a.deletedAt).map((a) => a.payload.service))];
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [iconPanelOpen, setIconPanelOpen] = useState(false);
  const setIconOverride = (iconOverride: IconOverride) =>
    setForm((f) => ({ ...f, iconOverride }));
  const [qrMsg, setQrMsg] = useState('');
  // First screen = core fields only; secondary sections collapse.
  // New account: both closed. Editing with existing data: auto-open.
  const [twoFaOpen, setTwoFaOpen] = useState(!!(initial?.totpSecret || initial?.totpRecoveryCodes));
  const [moreOpen, setMoreOpen] = useState(!!(initial?.username || initial?.platformId
    || initial?.recoveryEmail || initial?.customFields?.length));
  const qrFileRef = useRef<HTMLInputElement>(null);
  const handleQrImage = async (file: Blob | null | undefined) => {
    if (!file) return;
    setQrMsg('正在本地识别二维码…');
    const secret = await decodeTotpQrImage(file).catch(() => null);
    if (secret) { set('totpSecret', cleanTotpSecret(secret)); setQrMsg('已识别并填入 2FA 密钥'); }
    else setQrMsg('未能识别二维码，请换一张更清晰的截图重试');
  };
  const suggestRef = useRef<HTMLSpanElement>(null);
  const presetSuggestions = suggestOpen ? suggestServices(form.service) : [];
  const existingSuggestions = suggestOpen
    ? services.filter((x) => x.toLowerCase().includes(form.service.trim().toLowerCase()))
        .slice(0, 4)
        .map((name) => ({ name,
          url: accounts.find((a) => !a.deletedAt && a.payload.service === name && a.payload.url)?.payload.url ?? '' }))
    : [];
  const presetOnly = presetSuggestions.filter(
    (pr) => !existingSuggestions.some((x) => x.name === pr.name));
  // Only claim the top Escape slot while suggestions are actually shown.
  useDismissableLayer(
    suggestOpen && (presetOnly.length > 0 || existingSuggestions.length > 0),
    () => setSuggestOpen(false), [suggestRef]);
  const pickPreset = (preset: ServicePreset) => {
    setForm((f) => ({ ...f, service: preset.name, url: f.url.trim() ? f.url : preset.url }));
    setSuggestOpen(false);
  };
  const set = (k: keyof AccountPayload, v: string) => setForm({ ...form, [k]: v });
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      if (busy) return;
      const normalizedUrl = normalizeUrlInput(form.url);
      if (normalizedUrl === null) { setError('网址不合法：仅支持 http/https 链接或域名'); return; }
      if (!form.service.trim() && !normalizedUrl) { setError('服务名或网址至少填一项'); return; }
      // A stored secret the plan no longer covers is preserved as-is:
      // never block saving other fields on its (unfixable) format.
      if (totpFeature.enabled && totpError) { setTwoFaOpen(true); setError(totpError); return; }
      const n = normalizeServiceKey(form.service, normalizedUrl);
      setInnerBusy(true);
      try { await onSave({ ...form, url: normalizedUrl, service: n.service, serviceKey: n.serviceKey }); }
      catch (err: any) { setError(err.message); }
      finally { setInnerBusy(false); }
    }}>
      <div>
        <button type="button" aria-expanded={iconPanelOpen} aria-label="选择账号图标"
          className="flex w-full items-center gap-3 rounded-[12px] bg-canvas px-3 py-2.5 text-left transition hover:bg-muted dark:bg-white/[0.03]"
          onClick={() => setIconPanelOpen(!iconPanelOpen)}>
          <ServiceBadge service={form.service || '?'} serviceKey={form.serviceKey}
            size={44} url={form.url} override={form.iconOverride} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{form.service || '未命名服务'}</span>
            <span className="block text-xs text-sub">
              图标：{iconOverrideLabel(form.iconOverride)} · 点击更换</span>
          </span>
          <ChevronDown size={16} strokeWidth={1.75}
            className={`shrink-0 text-sub transition-transform ${iconPanelOpen ? 'rotate-180' : ''}`} />
        </button>
        {iconPanelOpen && (
          <div className="mt-2">
            <IconPicker value={form.iconOverride} onChange={setIconOverride}
              service={form.service} serviceKey={form.serviceKey} url={form.url}
              autoHint="自动匹配图标，失败用首字母。" />
          </div>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="服务名称">
          <span className="relative block" ref={suggestRef}>
            <input className={inputCls} value={form.service} autoComplete="off"
              onChange={(e) => { set('service', e.target.value); setSuggestOpen(true); }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && suggestOpen) {
                  e.preventDefault(); e.stopPropagation(); setSuggestOpen(false);
                }
              }}
              onBlur={() => setTimeout(() => setSuggestOpen(false), 150)}
              placeholder="GitHub" aria-label="服务名称" />
            {suggestOpen && (presetOnly.length > 0 || existingSuggestions.length > 0) && (
              <span className="fv-menu fv-shadow-modal absolute left-0 right-0 top-full z-30 mt-1.5 block overflow-hidden rounded-[14px] bg-surface p-1">
                {existingSuggestions.length > 0 && (
                  <span className="block px-2.5 pb-0.5 pt-1.5 text-xs font-medium text-sub">库内已有</span>)}
                {existingSuggestions.map(({ name, url }) => (
                  <button type="button" key={name}
                    className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition duration-150 hover:bg-muted md:min-h-9"
                    onMouseDown={(e) => { e.preventDefault();
                      setForm((f) => ({ ...f, service: name, url: f.url.trim() ? f.url : url }));
                      setSuggestOpen(false); }}>
                    <ServiceBadge service={name} size={24} url={url} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{name}</span>
                      {url && <span className="block truncate text-xs text-sub">{url.replace(/^https:\/\//, '')}</span>}
                    </span>
                  </button>
                ))}
                {presetOnly.length > 0 && (
                  <span className="block px-2.5 pb-0.5 pt-1.5 text-xs font-medium text-sub">热门服务</span>)}
                {presetOnly.map((preset) => (
                  <button type="button" key={preset.name}
                    className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition duration-150 hover:bg-muted md:min-h-9"
                    onMouseDown={(e) => { e.preventDefault(); pickPreset(preset); }}>
                    <ServiceBadge service={preset.name} size={24} url={preset.url} inheritGroup={false} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{preset.name}</span>
                      <span className="block truncate text-xs text-sub">{preset.url.replace(/^https:\/\//, '')}</span>
                    </span>
                  </button>
                ))}
              </span>
            )}
          </span>
        </Field>
        <Field label="网址 URL"><input className={inputCls} value={form.url} placeholder="https://github.com"
          onChange={(e) => set('url', e.target.value)}
          onBlur={(e) => { const v = normalizeUrlInput(e.target.value); if (v !== null) set('url', v); }} /></Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="账号（登录 ID）">
          <input className={`${inputCls} mono`} value={form.account} autoComplete="off"
            onFocus={() => setAccountFocused(true)}
            onBlur={() => setTimeout(() => setAccountFocused(false), 150)}
            onChange={(e) => set('account', e.target.value)} />
          {(accountFocused || !form.account.trim()) && frequentIds.length > 0 && (
            <span className="mt-1.5 flex flex-wrap gap-1.5" aria-label="常用账号">
              {frequentIds.filter((v) => v !== form.account).map((v) => (
                <button type="button" key={v}
                  className="inline-flex min-h-11 max-w-full items-center truncate rounded-full bg-muted px-3 text-[13px] font-medium text-sub transition duration-150 active:scale-[0.98] hover:text-text md:min-h-8 dark:bg-white/[0.06]"
                  onMouseDown={(e) => { e.preventDefault(); set('account', v); }}>{v}</button>
              ))}
            </span>
          )}
        </Field>
        <Field label="状态"><AppleSelect value={form.statusId} ariaLabel="状态"
          onChange={(v) => set('statusId', v)}
          options={prefs.statuses.map((s) => ({ value: s.id, label: s.label }))} /></Field>
      </div>
      <Field label="密码"><PasswordField value={form.password} onChange={(v) => set('password', v)} /></Field>
      <Field label="备注"><textarea className={`${inputCls} resize-none`} rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      <ExpiryReminderFields expiresAt={form.expiresAt}
        remindDays={form.remindDaysBefore}
        onChange={(expiresAt, remindDaysBefore) =>
          setForm({ ...form, expiresAt, remindDaysBefore })} />
      <label className="flex min-h-11 cursor-pointer items-center gap-1 text-sm md:min-h-9">
        <Checkbox checked={!!form.pinned} ariaLabel="置顶"
          onChange={(v) => setForm({ ...form, pinned: v })} />置顶（星标，排在列表最前）</label>
      {totpFeature.enabled ? (
        <div className="overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
          <button type="button" aria-expanded={twoFaOpen} onClick={() => setTwoFaOpen(!twoFaOpen)}
            className="flex min-h-11 w-full items-center gap-2 px-3.5 text-left text-sm font-medium transition duration-150 hover:bg-muted/60 md:min-h-9">
            <span className="flex-1">2FA 与恢复码</span>
            {(form.totpSecret || form.totpRecoveryCodes) && <span className="text-xs font-normal text-sub">已配置</span>}
            <ChevronDown size={15} strokeWidth={1.75} className={`shrink-0 text-sub transition-transform ${twoFaOpen ? 'rotate-180' : ''}`} />
          </button>
          {twoFaOpen && (
            <div className="space-y-3 border-t border-hairline px-3.5 py-3">
          <div className="grid grid-cols-1 gap-3">
            <Field label="2FA 密钥（Base32 或 otpauth://）">
              <span className="relative block"
                onPaste={(e) => {
                  const img = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'));
                  if (img) { e.preventDefault(); void handleQrImage(img.getAsFile()); }
                }}>
                <input className={`${inputCls} mono pr-12 md:pr-10 ${totpError ? 'border-danger' : ''}`} value={form.totpSecret}
                  onChange={(e) => set('totpSecret', cleanTotpSecret(e.target.value))} placeholder="JBSWY3DPEHPK3PXP"
                  aria-invalid={!!totpError} />
                <button type="button" aria-label="扫码识别二维码" title="选择二维码图片识别（本地解析，不上传）"
                  className="absolute right-1 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-sub transition duration-150 hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
                  onClick={() => qrFileRef.current?.click()}>
                  <ScanLine size={16} strokeWidth={1.75} /></button>
                <input ref={qrFileRef} type="file" accept="image/*" className="hidden" aria-hidden tabIndex={-1}
                  onChange={(e) => { void handleQrImage(e.target.files?.[0]); e.target.value = ''; }} />
              </span>
              <span className="mt-1 block text-xs text-sub">选图或粘贴截图，本地识别</span>
              {qrMsg && <span className="mt-0.5 block text-xs text-sub" role="status">{qrMsg}</span>}
            </Field>
          </div>
          {totpError && form.totpSecret && <p className="text-sm text-danger-text" role="alert">密钥格式无效：{totpError}</p>}
          {form.totpSecret && !totpError && <div className="rounded-lg bg-muted p-3"><TotpDisplay secret={form.totpSecret} label={form.account} issuer={form.service} /></div>}
          <Field label="2FA 恢复码"><textarea className={`${inputCls} mono resize-none`} rows={2} value={form.totpRecoveryCodes}
            onChange={(e) => set('totpRecoveryCodes', e.target.value)} /></Field>
            </div>
          )}
        </div>
      ) : (form.totpSecret || form.totpRecoveryCodes) ? (
        <div className="overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
          <div className="flex min-h-11 w-full items-center gap-2 px-3.5 text-sm font-medium md:min-h-9">
            <span className="flex-1">2FA 与恢复码</span>
            <span className="text-xs font-normal text-sub">已配置 · 只读</span>
            {totpFeature.display === 'lock' && (
              <button type="button" aria-label="保险库动态码未开通，升级套餐解锁"
                className="fv-textbtn flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-medium text-sub transition duration-150 hover:bg-muted md:min-h-8"
                onClick={() => void totpFeature.goUpgrade()}>
                <Lock size={13} strokeWidth={1.75} aria-hidden />
                <span className="text-xs font-medium text-primary">升级解锁</span></button>
            )}
          </div>
          <div className="space-y-3 border-t border-hairline px-3.5 py-3">
            {form.totpSecret && !totpError && (
              <div className="rounded-lg bg-muted p-3">
                <TotpDisplay secret={form.totpSecret} label={form.account} issuer={form.service} /></div>)}
            {form.totpSecret && totpError && (
              <p className="text-sm text-sub">已存 2FA 密钥格式无效，只读保留，升级后可修改。</p>)}
            {form.totpRecoveryCodes && (
              <Field label="2FA 恢复码"><textarea className={`${inputCls} mono resize-none`} rows={2}
                value={form.totpRecoveryCodes} readOnly aria-readonly /></Field>)}
            <p className="text-xs text-sub">当前套餐未开通保险库动态码，已存密钥与恢复码只读保留，不会丢失。</p>
          </div>
        </div>
      ) : totpFeature.display === 'lock' ? (
        <div className="overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
          <FeatureGate feature="vault_totp" title="2FA 与恢复码"><></></FeatureGate>
        </div>
      ) : null}
      <div className="overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
        <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}
          className="flex min-h-11 w-full items-center gap-2 px-3.5 text-left text-sm font-medium transition duration-150 hover:bg-muted/60 md:min-h-9">
          <span className="flex-1">更多字段</span>
          <span className="hidden text-xs font-normal text-sub sm:block">平台 ID、用户名、辅助邮箱、自定义字段</span>
          <ChevronDown size={15} strokeWidth={1.75} className={`shrink-0 text-sub transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
        </button>
        {moreOpen && (
          <div className="space-y-3 border-t border-hairline px-3.5 py-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="用户名 / Handle"><input className={`${inputCls} mono`} value={form.username} autoComplete="off" onChange={(e) => set('username', e.target.value)} /></Field>
          <Field label="平台 ID / UID"><input className={`${inputCls} mono`} value={form.platformId} onChange={(e) => set('platformId', e.target.value)} /></Field>
          <Field label="辅助邮箱"><input className={inputCls} value={form.recoveryEmail} onChange={(e) => set('recoveryEmail', e.target.value)} /></Field>
        </div>
        <CustomFieldsEditor fields={form.customFields ?? []}
          onChange={(customFields) => setForm({ ...form, customFields })} />
          </div>
        )}
      </div>
      {warnDuplicate && form.service.trim() && (form.account.trim() || form.username.trim())
        && accounts.some((a) => {
          if (a.deletedAt) return false;
          const sameService = (a.payload.serviceKey
            || normalizeServiceKey(a.payload.service, a.payload.url).serviceKey)
            === normalizeServiceKey(form.service, form.url).serviceKey;
          if (!sameService) return false;
          const ids = [a.payload.account, a.payload.username]
            .map((x) => x.trim().toLowerCase()).filter(Boolean);
          return [form.account, form.username]
            .some((x) => x.trim() && ids.includes(x.trim().toLowerCase()));
        }) && (
        <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn-text" role="status">
          该服务下已存在相同用户名，确定要重复添加吗？</p>
      )}
      {error && <p className="text-sm text-danger-text">{error}</p>}
      <div className={modalFooterCls}>
        <button type="button" className={btnGhost} disabled={busy}
          onClick={() => dirty ? setConfirmDiscard(true) : onCancel()}>取消</button>
        <AsyncButton type="submit" className={btnPrimary} busy={busy} busyLabel="保存中…">保存</AsyncButton>
      </div>
      <DiscardConfirm open={confirmDiscard} onKeep={() => setConfirmDiscard(false)}
        onDiscard={() => { setConfirmDiscard(false); onCancel(); }} />
    </form>
  );
}
export const ASSET_TYPE_ICONS: Record<string, any> = {
  KeyRound, Crown, Server, Globe, Ticket, Cloud, Smartphone, CreditCard, Wallet,
  IdCard, MonitorSmartphone, MapPin, Package, Folder, Briefcase, Shield,
  Database, HardDrive, Wifi, Car, Home, Gift, Star, Lock, Landmark, Bitcoin,
  Plane, Heart,
};
export const ASSET_TYPE_ICON_NAMES = Object.keys(ASSET_TYPE_ICONS);
export function AssetTypeIcon({ icon, color, size = 16 }: { icon: string; color: string; size?: number }) {
  const Icon = ASSET_TYPE_ICONS[icon] ?? Package;
  return <span aria-hidden className="flex shrink-0 items-center justify-center rounded-lg"
    style={{ width: size + 10, height: size + 10, background: color + '1F', color }}>
    <Icon size={size} strokeWidth={1.75} /></span>;
}
export function AssetForm({ initial, onSave, onCancel, scope = 'general' }: {
  initial?: AssetPayload; onSave: (p: AssetPayload) => Promise<void>; onCancel: () => void;
  scope?: AssetTypeScope;
}) {
  const prefs = useVault((st) => st.prefs);
  const allTypes = withAssetTypeDefaults(prefs.assetTypes);
  const types = allTypes.filter((t) => t.scope === scope || t.scope === 'general');
  // New assets pre-fill the type's default-field template; editing an
  // existing asset never injects fields (its stored fields are the truth).
  const [seed] = useState(() => {
    if (initial) return { fields: initial.customFields ?? [], templateKeys: [] as string[] };
    return applyAssetDefaultFields([], [], types[0]);
  });
  const [templateKeys, setTemplateKeys] = useState<string[]>(seed.templateKeys);
  const [form, setForm] = useState<AssetPayload>(() => initial
    ? { ...initial, category: resolveAssetType(initial.category, allTypes).id }
    : {
      schemaVersion: 1, name: '', category: types[0]?.id ?? 'other', value: '', url: '',
      status: '正常', notes: '', customFields: seed.fields, expiresAt: null,
    });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof AssetPayload, v: any) => setForm({ ...form, [k]: v });
  const switchType = (category: string) => {
    if (initial) { set('category', category); return; }
    const next = types.find((t) => t.id === category);
    const applied = applyAssetDefaultFields(form.customFields, templateKeys, next);
    setTemplateKeys(applied.templateKeys);
    setForm({ ...form, category, customFields: applied.fields });
  };
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      if (busy) return;
      if (!form.name.trim()) { setError('资产名称必填'); return; }
      const normalizedUrl = normalizeUrlInput(form.url);
      if (normalizedUrl === null) { setError('链接不合法：仅支持 http/https 链接或域名'); return; }
      setBusy(true);
      try { await onSave({ ...form, url: normalizedUrl }); } catch (err: any) { setError(err.message); }
      finally { setBusy(false); }
    }}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="资产名称"><input className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="类型"><AppleSelect value={form.category} ariaLabel="资产类型"
          onChange={switchType}
          options={types.map((t) => ({ value: t.id, label: t.label }))} /></Field>
        <Field label="核心值（卡号/号码/IP/仓库名）"><input className={`${inputCls} mono`} value={form.value} onChange={(e) => set('value', e.target.value)} /></Field>
        <Field label="状态"><input className={inputCls} value={form.status} onChange={(e) => set('status', e.target.value)} /></Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="链接 URL"><input className={inputCls} value={form.url}
          onChange={(e) => set('url', e.target.value)}
          onBlur={(e) => { const v = normalizeUrlInput(e.target.value); if (v !== null) set('url', v); }} /></Field>
      </div>
      <ExpiryReminderFields expiresAt={form.expiresAt}
        remindDays={form.remindDaysBefore}
        onChange={(expiresAt, remindDaysBefore) =>
          setForm({ ...form, expiresAt, remindDaysBefore })} />
      <CustomFieldsEditor gated={false} fields={form.customFields} onChange={(customFields) => set('customFields', customFields)} />
      <Field label="备注"><textarea className={`${inputCls} resize-none`} rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
      {error && <p className="text-sm text-danger-text">{error}</p>}
      <div className={modalFooterCls}>
        <button type="button" className={btnGhost} onClick={onCancel} disabled={busy}>取消</button>
        <AsyncButton type="submit" className={btnPrimary} busy={busy} busyLabel="保存中…">保存</AsyncButton>
      </div>
    </form>
  );
}
export function AssetCard({ asset, onEdit, onDelete, inset }: {
  asset: { id: string; payload: AssetPayload }; onEdit?: () => void; onDelete?: () => Promise<void> | void; inset?: boolean;
}) {
  const p = asset.payload;
  const prefs = useVault((st) => st.prefs);
  const type = resolveAssetType(p.category, prefs.assetTypes);
  const warnDays = normalizeExpiryWarnDays(prefs.assetExpiryWarnDays);
  return (
    <div className="rounded-[12px] border border-hairline bg-surface px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,.04)] dark:shadow-none">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 gap-2.5">
          <AssetTypeIcon icon={type.icon} color={type.color} />
          <div className="min-w-0">
          <div className="font-medium text-sm truncate">{p.name}
            <span className="ml-2 text-xs" style={{ color: type.color }}>{type.label}</span>
            <span className="ml-1 text-xs text-sub">· {p.status}</span></div>
          {p.value && (() => {
            const isCard = type.id === 'bank-card' && isCardNumberLike(p.value);
            return <div className="flex items-center gap-1">
              <span className="fv-private mono text-sm truncate tabular-nums">{isCard ? groupCardNumber(p.value) : p.value}</span>
              <CopyBtn text={isCard ? ungroupCardNumber(p.value) : p.value} label={isCard ? '卡号' : '资产值'} />
            </div>;
          })()}
          {p.expiresAt != null && (() => { const d = daysUntil(p.expiresAt); return (
            <div className={`text-xs tabular-nums ${d < 0 ? 'text-danger-text font-medium' : d <= warnDays ? 'text-warn-text font-medium' : 'text-sub'}`}>
              {d < 0 ? `已过期 ${-d} 天` : d === 0 ? '今天到期' : d <= warnDays ? `${d} 天后到期` : `到期 ${new Date(p.expiresAt).toLocaleDateString()}`}
            </div>); })()}
          {p.url && (safeHttpUrl(p.url)
            ? <a href={safeHttpUrl(p.url)} target="_blank" rel="noreferrer" className="fv-textbtn inline-block break-all py-3 -my-3 text-xs text-primary transition duration-150 md:py-2 md:-my-2">{p.url}</a>
            : <span className="text-xs text-sub break-all">{p.url}</span>)}
          {p.customFields.map((f, i) => (
            <div key={i} className="flex items-center gap-1 text-sm">
              <span className="text-sub text-xs">{f.key}:</span>
              <span className={`fv-private mono break-all tabular-nums ${f.value ? '' : 'text-sub'}`}>{!f.value ? '—'
                : f.sensitive ? '••••••••'
                : (type.id === 'bank-card' || /卡号/.test(f.key)) && isCardNumberLike(f.value)
                  ? groupCardNumber(f.value) : f.value}</span>
              {f.value && <CopyBtn text={(type.id === 'bank-card' || /卡号/.test(f.key)) && isCardNumberLike(f.value)
                ? ungroupCardNumber(f.value) : f.value} label={f.key} sensitive={Boolean(f.sensitive)} />}
            </div>
          ))}
          {p.notes && <p className="fv-private text-xs text-sub mt-1 whitespace-pre-wrap break-words">{p.notes}</p>}
          </div>
        </div>
        <div className="flex shrink-0">
          {onEdit && <button type="button" className={btnText} onClick={onEdit}>编辑</button>}
          {onDelete && <AsyncButton className={btnTextDanger} onClick={onDelete}>删除</AsyncButton>}
        </div>
      </div>
    </div>
  );
}
export function ConfirmModal({ open, title, text, confirmLabel, danger, onConfirm, onClose }: {
  open: boolean; title: string; text: string; confirmLabel: string; danger?: boolean;
  onConfirm: () => Promise<void>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <p className="text-sm text-sub mb-4 whitespace-pre-wrap">{text}</p>
      <div className={modalFooterCls}>
        <button type="button" className={btnGhost} onClick={onClose} disabled={busy}>取消</button>
        <AsyncButton className={danger ? btnDanger : btnPrimary}
          busy={busy} onClick={async () => { setBusy(true); try { await onConfirm(); onClose(); } finally { setBusy(false); } }}>
          {confirmLabel}</AsyncButton>
      </div>
    </Modal>
  );
}
export function download(filename: string, content: string, type = 'text/plain;charset=utf-8') {
  const url = trackBlobUrl(URL.createObjectURL(new Blob([content], { type })));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => revokeBlobUrl(url), 1000);
}
