// Dependency-free UI primitives (no Radix / service presets / store).
// The login/lock first screen imports from here so Radix Dialog and
// Simple Icons (via ./index.tsx) stay in the vault chunk.
import { useState, type ReactNode, type ButtonHTMLAttributes, type MouseEvent } from 'react';
import { Check, Loader2 } from 'lucide-react';

/* Button tiers: mobile >=44px; desktop primary/form h-9 (36px). */
export const btn = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-medium transition duration-150 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50 disabled:pointer-events-none md:min-h-9';
export const btnPrimary = `${btn} bg-primary-solid text-white hover:opacity-90`;
export const btnGhost = `${btn} bg-hover/70 text-text hover:bg-hover dark:bg-white/[0.08] dark:hover:bg-hover`;
export const btnDanger = `${btn} bg-danger text-white hover:opacity-90`;
// 移动端 text-base(16px) 防 iOS Safari 点击输入框自动放大，桌面 sm:text-sm 不变
export const inputCls = 'min-h-11 w-full rounded-lg border border-transparent bg-hover/60 px-3 py-[7px] text-base text-text placeholder:text-faint sm:text-sm md:min-h-9 dark:bg-white/[0.06]';
export const labelCls = 'block text-xs font-medium text-sub mb-1.5';
/* Radius tiers (DESIGN.md): 14 popover/calendar · 12 card/modal/inset ·
   8-10 button/input/menu-item · full capsule/segmented/switch. Cards
   float on canvas by background contrast, near-zero shadow. */
export const cardCls = 'rounded-[12px] bg-surface fv-shadow-card';
export const h1Cls = 'font-display text-[22px] font-semibold leading-[1.15] tracking-[-0.022em]';
export const sectionTitleCls = 'text-[15px] font-semibold tracking-[-0.01em] text-sub';
/** Narrow reading column (settings / security / trash). Mobile keeps extra
 *  bottom room for the fixed tab bar; md restores the exact py-8. */
export const pageNarrowCls = 'mx-auto w-full max-w-[660px] px-5 pt-6 pb-24 md:px-8 md:py-6';
export const pageWideCls = 'mx-auto w-full max-w-5xl px-5 pt-6 pb-24 md:px-8 md:py-8';
/** Compact primary action for empty states (not a full-width slab). */
export const btnPrimaryCompact = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-primary-solid px-3.5 text-[13px] font-medium text-white transition duration-150 active:scale-[0.98] hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50 md:min-h-9';
/** Lightweight text action: neutral, soft hover surface; danger only on hover. */
/** Minimal centered placeholder for lazy-loaded pages (Suspense fallback). */
export function PageLoading() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center py-16 text-sub" role="status" aria-label="加载中">
      <Loader2 size={20} strokeWidth={1.75} className="animate-spin" />
    </div>
  );
}
/* Secondary text action: mobile 44px, desktop h-8, 13px medium. */
export const btnText = 'inline-flex min-h-11 items-center gap-1 rounded-lg px-2.5 text-[13px] font-medium text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text disabled:opacity-50 md:min-h-8';
export const btnTextDanger = 'inline-flex min-h-11 items-center gap-1 rounded-lg px-2.5 text-[13px] font-medium text-sub transition duration-150 active:scale-[0.98] hover:bg-danger/10 hover:text-danger-text disabled:opacity-50 md:min-h-8';
/** shadcn-style checkbox (no native white box in dark mode). */
export function Checkbox({ checked, onChange, ariaLabel, disabled }: {
  checked: boolean; onChange: (v: boolean) => void; ariaLabel?: string; disabled?: boolean;
}) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={ariaLabel} disabled={disabled}
      onClick={(e) => { e.stopPropagation(); if (!disabled) onChange(!checked); }}
      className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg transition duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-40 md:min-h-8 md:min-w-8">
      <span aria-hidden className={`flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border transition-colors ${checked ? 'border-primary-solid bg-primary-solid text-white' : 'border-hairline bg-surface dark:bg-white/[0.04]'}`}>
        {checked && <Check size={12} strokeWidth={1.75} />}</span>
    </button>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 size={size} strokeWidth={1.75} className="animate-spin shrink-0" aria-hidden />;
}
/** Async submit button: disabled + spinner while its onClick promise (or `busy` prop) is pending. */
export function AsyncButton({ busy, busyLabel, onClick, disabled, children, type = 'button', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; busyLabel?: ReactNode }) {
  const [innerBusy, setInnerBusy] = useState(false);
  const isBusy = !!busy || innerBusy;
  return (
    <button type={type} {...rest} disabled={disabled || isBusy} aria-busy={isBusy}
      onClick={async (e: MouseEvent<HTMLButtonElement>) => {
        if (isBusy || !onClick) return;
        const r: any = onClick(e);
        if (r && typeof r.then === 'function') {
          setInnerBusy(true);
          try { await r; } finally { setInnerBusy(false); }
        }
      }}>
      {isBusy && <Spinner />}
      {isBusy && busyLabel !== undefined ? busyLabel : children}
    </button>
  );
}
/** Sticky footer for forms inside Modal: stays pinned while the modal body scrolls. */
export const modalFooterCls = 'sticky -bottom-5 z-10 -mx-5 flex justify-end gap-2 border-t border-hairline bg-surface px-5 py-3';
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className={labelCls}>{label}</span>{children}</label>;
}
