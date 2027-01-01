// shadcn/ui-style primitives (Radix Dialog) per docs/05 §5.
// Vault-side UI (service badges, identity emblems, modal). Basic
// dependency-free primitives live in ./primitives.tsx and are
// re-exported here so existing imports keep working.
import * as Dialog from '@radix-ui/react-dialog';
import {
  X, ChevronRight, Briefcase, Globe, Shield, Sparkles, User, Users, CreditCard,
  Terminal, Home, Wallet, Lock, Star, Heart, Plane, Landmark, Building2,
  KeyRound, Mail, Cloud, Server, ShoppingBag, Gamepad2, Music, Camera,
  MessageCircle, type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { IconOverride } from '@facetvault/shared';
import { matchServicePreset, domainOf, faviconUrl } from '../../lib/services.js';
import { isSafeIconDataUrl, normalizeIconDomain } from '../../lib/iconImage.js';
import { useVault } from '../../stores/vault.js';
import { effectiveIconSource } from '../../lib/webPrefs.js';
import { subscribePrivacyMode, privacyModeSnapshot } from '../../lib/privacy.js';
import { btnGhost, btnDanger } from './primitives.js';
import { useDismissableLayer, DismissDepth } from '../dismiss.js';
export * from './primitives.js';

const SERVICE_PALETTE = ['#7D8C74', '#8A7D6B', '#6B7F8A', '#7A6B8A', '#8A6B6B', '#6B8A7D', '#857A5C', '#5F7A8C', '#7C6A7E', '#6E8577'];
function hashKey(serviceKey: string) {
  let h = 0;
  for (let i = 0; i < serviceKey.length; i++) h = (h * 31 + serviceKey.charCodeAt(i)) >>> 0;
  return h;
}
export function serviceColor(serviceKey: string) {
  return SERVICE_PALETTE[hashKey(serviceKey) % SERVICE_PALETTE.length];
}
function luminance(hex: string) {
  const n = parseInt(hex, 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
/** Curated Lucide icons for manual account-icon overrides (name -> component). */
export const ACCOUNT_ICONS: Record<string, LucideIcon> = {
  KeyRound, Globe, Shield, Briefcase, User, CreditCard, Terminal, Home, Mail,
  Lock, Cloud, Server, Wallet, Star, Heart, ShoppingBag, Gamepad2, Music,
  Camera, MessageCircle,
};
export const ACCOUNT_ICON_NAMES = Object.keys(ACCOUNT_ICONS);
/** Soft low-saturation base colours for Lucide overrides. */
export const ACCOUNT_ICON_COLORS = ['#7D8C74', '#6B7F8A', '#7A6B8A', '#8A6B6B', '#857A5C', '#5F7A8C', '#7C6A7E', '#6E8577'];
/** Identity emblem icons (IdentityPayload.icon stores the PascalCase name;
 *  legacy lowercase values like 'user' are normalised on read). */
export const IDENTITY_ICONS: Record<string, LucideIcon> = {
  Briefcase, Globe, Shield, Sparkles, User, Users, CreditCard, Terminal, Home,
  Wallet, Lock, Star, Heart, Plane, Landmark, Building2,
};
export const IDENTITY_ICON_NAMES = Object.keys(IDENTITY_ICONS);
export function normalizeIdentityIcon(icon?: string | null): string {
  if (!icon) return 'User';
  return IDENTITY_ICON_NAMES.find((n) => n.toLowerCase() === icon.trim().toLowerCase()) ?? 'User';
}
/** Identity emblem: colour squircle + white icon. Shared by sidebar,
 *  identity list/detail headers, account detail capsules and filter pills. */
export function IdentityEmblem({ icon, color, size = 28, className = '' }: {
  icon?: string | null; color?: string | null; size?: number; className?: string;
}) {
  const Icon = IDENTITY_ICONS[normalizeIdentityIcon(icon)];
  const bg = color && HEX_COLOR.test(color) ? color : '#86868b';
  return <span aria-hidden
    className={`flex shrink-0 items-center justify-center text-white ring-1 ring-inset ring-black/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] ${className}`}
    style={{
      width: size, height: size, borderRadius: '28%',
      background: `linear-gradient(135deg, ${bg}, ${bg}D9)`,
    }}>
    <Icon size={Math.max(12, size * 0.55)} strokeWidth={1.75} />
  </span>;
}
/** Squircle container shared by preset glyphs and third-party favicons:
 *  near-white in both themes so dark logos never disappear on dark UI. */
const squircleCls = 'flex shrink-0 items-center justify-center overflow-hidden bg-white ring-1 ring-inset ring-black/[0.06] shadow-[inset_0_-1px_2px_rgba(0,0,0,0.05)] dark:bg-white/[0.92] dark:ring-black/[0.08] dark:shadow-[inset_0_-1px_3px_rgba(0,0,0,0.12),inset_0_1px_0_rgba(255,255,255,0.6)]';
/** Service icon. Manual override wins (preset / Lucide); otherwise the
 *  three-tier fallback: ① built-in preset SVG -> ② online favicon when
 *  加载网站图标 is on and privacy mode is off -> ③ initial-letter frosted
 *  gradient. onError always falls
 *  through to the letter block (never a broken image). */
export function ServiceBadge({ service, serviceKey, size = 36, url, override, inheritGroup = true }: {
  service: string; serviceKey?: string; size?: number; url?: string;
  override?: IconOverride | null;
  /** Inherit the service-group icon (prefs.serviceIcons) when the account
   *  has no override of its own. Picker previews disable this. */
  inheritGroup?: boolean;
}) {
  const prefs = useVault((st) => st.prefs);
  const iconTemplate = prefs.iconCustomTemplate ?? '';
  // Privacy mode (防窥) blocks third-party icon requests outright,
  // as does turning off 加载网站图标: both fall back to the letter.
  const privacyOn = useSyncExternalStore(subscribePrivacyMode, privacyModeSnapshot);
  const iconSource = effectiveIconSource(prefs, privacyOn);
  const key = serviceKey || service.toLowerCase();
  const groupIcon = useVault((st) => inheritGroup ? st.prefs.serviceIcons?.[key] : undefined);
  const eff: IconOverride | null | undefined =
    override && override.kind !== 'auto' ? override : groupIcon ?? override;
  const preset = (eff?.kind === 'preset' && eff.preset
    ? matchServicePreset(eff.preset) : null)
    ?? (eff && eff.kind !== 'auto' ? null : matchServicePreset(service));
  const customDomain = eff?.kind === 'domain' ? normalizeIconDomain(eff.domain ?? '') : '';
  const domain = customDomain || domainOf(url || preset?.url || '');
  const favicon = preset || eff?.kind === 'lucide' || eff?.kind === 'custom'
    ? '' : faviconUrl(iconSource, iconTemplate, domain);
  const customImg = eff?.kind === 'custom' && isSafeIconDataUrl(eff.dataUrl) ? eff.dataUrl : '';
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => { setImgFailed(false); }, [favicon, customImg]);
  const color = serviceColor(key);
  const base = {
    width: size, height: size, borderRadius: '28%',
  } as const;
  if (customImg && !imgFailed) {
    return <div aria-hidden className={squircleCls} style={base}>
      <img src={customImg} alt="" width={size * 0.8} height={size * 0.8}
        className="object-contain" style={{ borderRadius: '28%' }} loading="lazy"
        onError={() => setImgFailed(true)} />
    </div>;
  }
  if (eff?.kind === 'lucide' && eff.icon && ACCOUNT_ICONS[eff.icon]) {
    const Icon = ACCOUNT_ICONS[eff.icon];
    const bg = eff.color && HEX_COLOR.test(eff.color) ? eff.color : color;
    return <div aria-hidden
      className="flex shrink-0 items-center justify-center text-white ring-1 ring-inset ring-black/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]"
      style={{ ...base, background: `linear-gradient(135deg, ${bg}, ${bg}D9)` }}>
      <Icon size={Math.max(10, size * 0.55)} strokeWidth={1.75} />
    </div>;
  }
  if (preset) {
    // Container stays near-white in dark mode too, so dark brand glyphs keep
    // a dark fill (never dark:fill-white) and light glyphs get slate.
    const dark = luminance(preset.hex) < 0.18;
    const light = luminance(preset.hex) > 0.85;
    const glyphColor = dark ? '#1d1d1f' : light ? '#515154' : `#${preset.hex}`;
    return <div aria-hidden className={squircleCls} style={base}>
      {preset.path
        ? <svg viewBox="0 0 24 24" width={size * 0.58} height={size * 0.58} aria-hidden
            style={{ fill: glyphColor }}>
            <path d={preset.path} /></svg>
        : <span className="font-bold leading-none" style={{
            color: glyphColor, fontSize: Math.max(12, size * 0.44),
          }}>{preset.glyph ?? preset.name.slice(0, 1)}</span>}
    </div>;
  }
  if (favicon && !imgFailed) {
    return <div aria-hidden className={squircleCls} style={base}>
      <img src={favicon} alt="" width={size * 0.72} height={size * 0.72}
        className="object-contain" style={{ borderRadius: '28%' }} loading="lazy" referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)} />
    </div>;
  }
  const h = hashKey(key);
  const c1 = SERVICE_PALETTE[h % SERVICE_PALETTE.length];
  const c2 = SERVICE_PALETTE[(h + 3) % SERVICE_PALETTE.length];
  return <div aria-hidden
    className="flex shrink-0 items-center justify-center font-semibold text-white ring-1 ring-inset ring-black/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]"
    style={{
      ...base, fontSize: Math.max(12, size * 0.42),
      background: `linear-gradient(135deg, ${c1}, ${c2})`,
    }}>
    {(service || '?').slice(0, 1).toUpperCase()}</div>;
}

/** Discard-changes confirmation (custom, not native confirm). */
export function DiscardConfirm({ open, onKeep, onDiscard }: {
  open: boolean; onKeep: () => void; onDiscard: () => void;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  // Topmost layer while shown: Escape keeps editing, never closes the
  // Modal underneath in the same press.
  useDismissableLayer(open, onKeep, [contentRef], { pointerClose: false });
  if (!open) return null;
  return (
    <div className="fv-overlay fixed inset-0 z-[80] flex items-center justify-center bg-black/30 p-4 backdrop-blur-[2px]"
      role="alertdialog" aria-modal="true" aria-label="放弃未保存的更改">
      <div ref={contentRef} className="fv-menu fv-shadow-modal w-full max-w-xs rounded-[12px] bg-surface p-5">
        <p className="text-[15px] font-semibold tracking-[-0.01em]">放弃未保存的更改？</p>
        <p className="mt-1 text-sm text-sub">你有尚未保存的修改，关闭后将丢失。</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" autoFocus className={btnGhost} onClick={onKeep}>继续编辑</button>
          <button type="button" className={btnDanger} onClick={onDiscard}>放弃更改</button>
        </div>
      </div>
    </div>
  );
}
export function Modal({ open, onClose, title, children, wide, dirty }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean;
  /** When true, Esc / overlay click / X ask before discarding. */
  dirty?: boolean;
}) {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const attemptClose = () => { if (dirty) setConfirmDiscard(true); else onClose(); };
  // Unified layer stack: Escape closes only the topmost layer (a menu
  // open inside this Modal closes first, Modal stays). Pointer clicks
  // stay with Radix (overlay / dirty-discard semantics unchanged).
  useDismissableLayer(open, attemptClose, [contentRef], { pointerClose: false });
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && attemptClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fv-overlay fixed inset-0 bg-black/40 backdrop-blur-[2px] z-40" />
        <Dialog.Content ref={contentRef}
          onOpenAutoFocus={(e) => {
            // Focus the first real input instead of the close button.
            const el = contentRef.current?.querySelector<HTMLElement>(
              'input:not([type="hidden"]):not([disabled]), textarea:not([disabled])');
            if (el) { e.preventDefault(); requestAnimationFrame(() => el.focus()); }
          }}
          onEscapeKeyDown={(e) => { if (dirty) { e.preventDefault(); setConfirmDiscard(true); } }}
          onPointerDownOutside={(e) => { if (dirty) { e.preventDefault(); setConfirmDiscard(true); } }}
          className={`fv-modal fixed z-50 left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex max-h-[90dvh] w-[calc(100vw-2rem)] flex-col overflow-hidden ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-[12px] bg-surface fv-shadow-modal`}>
          <div className="flex shrink-0 items-center justify-between px-5 pb-3 pt-5">
            <Dialog.Title className="font-display text-[17px] font-semibold leading-[1.15] tracking-[-0.022em]">{title}</Dialog.Title>
            <button type="button" onClick={attemptClose} className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg transition duration-150 active:scale-[0.98] hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 md:min-h-8 md:min-w-8" aria-label="关闭"><X size={18} strokeWidth={1.75} /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
            <DismissDepth>{children}</DismissDepth>
          </div>
          <DismissDepth>
            <DiscardConfirm open={confirmDiscard}
              onKeep={() => setConfirmDiscard(false)}
              onDiscard={() => { setConfirmDiscard(false); onClose(); }} />
          </DismissDepth>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function StatusBadge({ label, color }: { label: string; color: string }) {
  const fg = color.toUpperCase() === '#86868B' ? undefined : color;
  return <span className={`inline-flex min-h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ${fg ? '' : 'text-sub'}`}
    style={{ background: color + '1F', color: fg }}>
    <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />{label}</span>;
}
/** Shared empty state: 48px soft disc icon + 14px semibold title +
 *  13px muted description + compact centred action. `icon` is a Lucide
 *  component; a ReactNode is still accepted for bespoke glyphs. */
export function Empty({ icon, title, text, description, action, tone }: {
  icon: LucideIcon | ReactNode; title?: string; text?: string;
  description?: ReactNode; action?: ReactNode; tone?: 'default' | 'success';
}) {
  // Lucide icons are forwardRef objects ({ $$typeof, render }), not functions.
  const Icon = (icon && typeof icon === 'object' && 'render' in icon
    ? icon : null) as LucideIcon | null;
  const desc = description ?? (title ? text : undefined);
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span aria-hidden className={`flex h-12 w-12 items-center justify-center rounded-full ${
        tone === 'success'
          ? 'bg-ok/10 text-ok-text'
          : 'bg-muted text-sub dark:bg-white/[0.06]'}`}>
        {Icon ? <Icon size={22} strokeWidth={1.75} /> : icon as ReactNode}
      </span>
      <p className="mt-3.5 text-[15px] font-semibold leading-snug tracking-[-0.01em]">{title ?? text}</p>
      {desc && <p className="mt-1 max-w-[320px] text-[13px] leading-relaxed text-sub">{desc}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Apple grouped-list single-line entry: icon + title, summary + chevron.
 *  Used to collapse heavy sections into modals (settings / export / detail). */
export function EntryRow({ icon: Icon, title, summary, onClick }: {
  icon: LucideIcon; title: string; summary?: ReactNode; onClick: () => void;
}) {
  // No self border: the parent grouped card owns separators via
  // divide-y, so a permission-hidden row never leaves a stray line.
  return (
    <button type="button" onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left transition hover:bg-hover/50 active:bg-hover dark:hover:bg-white/[0.04]">
      <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-hover/70 text-sub dark:bg-white/[0.08]">
        <Icon size={16} strokeWidth={1.75} /></span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
      {summary != null && summary !== '' && (
        <span className="shrink-0 text-sm tabular-nums text-sub">{summary}</span>)}
      <ChevronRight size={16} strokeWidth={1.75} className="shrink-0 text-faint" />
    </button>
  );
}
