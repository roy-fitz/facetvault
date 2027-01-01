// Apple-style custom controls replacing every native <select> /
// <input type="date"> (DESIGN.md: surface/glass, #0071e3 accent only,
// 44px touch / >=36px desktop, keyboard + reduced-motion).
// Popovers render in a body Portal with fixed positioning, flip above
// the trigger when space below is short, and clamp inside the viewport.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  calendarGrid, daysUntilCeil, endOfDay, formatDateISO, quickPickExpiry,
  shiftMonthsClamped,
} from '../lib/quickDate.js';
import { usePopover } from './popover.js';

const iconBtnCls = 'grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 hover:bg-muted hover:text-text active:scale-[0.98] disabled:opacity-35 disabled:pointer-events-none md:min-h-8 md:min-w-8';
// Date-picker density: mobile keeps 44px touch, desktop macOS-compact h-7/h-8.
const dateCapsuleCls = (active: boolean) => `inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-xs font-medium tabular-nums transition duration-150 active:scale-[0.98] md:h-7 md:min-h-7 md:px-2 ${active
  ? 'bg-primary/15 text-primary' : 'bg-muted text-sub hover:text-text dark:bg-white/[0.06]'}`;
const dateIconBtnCls = 'grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 hover:bg-muted hover:text-text active:scale-[0.98] md:h-8 md:min-h-8 md:w-8 md:min-w-8';
// Quick-expiry capsules share the row equally: no wrap, no edge squeeze,
// mobile keeps the 44px touch height.
const quickCapsuleCls = (active: boolean) => `inline-flex min-h-11 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full px-1 text-xs font-medium tabular-nums transition duration-150 active:scale-[0.98] md:h-7 md:min-h-7 ${active
  ? 'bg-primary/15 text-primary' : 'bg-muted text-sub hover:text-text dark:bg-white/[0.06]'}`;

// pointer-events-auto: Radix Modal sets body pointer-events:none; the
// body-portal popover must re-enable it or it renders but ignores clicks.
const popCls = 'fv-pop bg-surface fv-shadow-modal pointer-events-auto fixed z-[90] overflow-y-auto rounded-[14px] border border-hairline p-3 text-text';

/* ---------------- AppleSelect ---------------- */
export interface AppleSelectOption { value: string; label: string; disabled?: boolean }
export function AppleSelect({ value, onChange, options, ariaLabel, id, disabled, className = '' }: {
  value: string; onChange: (v: string) => void; options: AppleSelectOption[];
  ariaLabel?: string; id?: string; disabled?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [popWidth, setPopWidth] = useState(220);
  const close = useCallback(() => setOpen(false), []);
  const keyboardNav = useRef(false);
  const { triggerRef, popRef, pos, provisionalWidth } = usePopover(open, close, popWidth, 320);
  const selected = options.find((o) => o.value === value);
  const openPop = () => {
    if (disabled) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setPopWidth(Math.max(triggerRef.current?.offsetWidth ?? 200, 200));
    setOpen(true);
  };
  useEffect(() => {
    if (open) popRef.current?.querySelector<HTMLElement>('[data-active="1"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [open, active, popRef]);
  const pick = (o: AppleSelectOption) => {
    if (o.disabled) return;
    onChange(o.value); setOpen(false); triggerRef.current?.focus();
  };
  const move = (dir: 1 | -1) => setActive((a) => {
    let n = a;
    for (let i = 0; i < options.length; i++) {
      n = (n + dir + options.length) % options.length;
      if (!options[n].disabled) break;
    }
    return n;
  });
  return (
    <>
      <button type="button" id={id} ref={triggerRef} disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel}
        className={`flex min-h-11 w-full items-center gap-2 rounded-lg border border-transparent bg-hover/60 px-3 text-left text-base text-text transition duration-150 hover:bg-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50 sm:text-sm md:min-h-9 dark:bg-white/[0.06] ${className}`}
        onClick={() => (open ? setOpen(false) : openPop())}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          else if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openPop(); }
        }}>
        <span className="min-w-0 flex-1 truncate">{selected?.label ?? value}</span>
        <ChevronDown size={15} strokeWidth={1.75} aria-hidden
          className={`shrink-0 text-sub transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && createPortal(
        <div ref={popRef} role="listbox" aria-label={ariaLabel} tabIndex={-1}
          className={popCls} style={{ top: pos?.top ?? 8, left: pos?.left ?? 8, width: pos?.width ?? provisionalWidth, maxHeight: pos ? pos.maxHeight : 'calc(100dvh - 16px)', visibility: pos ? 'visible' : 'hidden' }}
          onKeyDownCapture={(e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); triggerRef.current?.focus(); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); keyboardNav.current = true; move(1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); keyboardNav.current = true; move(-1); }
            else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
            else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); }
            else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (options[active]) pick(options[active]); }
            else if (e.key === 'Tab') setOpen(false);
          }}>
          {options.map((o, i) => (
            <button type="button" key={o.value} role="option" aria-selected={o.value === value}
              data-active={i === active ? '1' : undefined} disabled={o.disabled}
              autoFocus={i === active}
              className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition duration-150 md:min-h-8 ${i === active ? 'bg-muted dark:bg-white/[0.08]' : 'hover:bg-muted/60'} disabled:opacity-40`}
              onMouseMove={() => { keyboardNav.current = false; setActive(i); }} onMouseEnter={() => { if (!keyboardNav.current) setActive(i); }} onClick={() => pick(o)}>
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.value === value && <Check size={15} strokeWidth={1.75} className="shrink-0 text-primary" aria-hidden />}
            </button>
          ))}
          {options.length === 0 && <p className="px-2.5 py-2 text-sm text-sub">无可选项</p>}
        </div>, document.body)}
    </>
  );
}

/* ---------------- AppleDatePicker ---------------- */
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const QUICK: { label: string; add: { days?: number; months?: number } }[] = [
  { label: '+7 天', add: { days: 7 } },
  { label: '+1 月', add: { months: 1 } },
  { label: '+3 月', add: { months: 3 } },
  { label: '+半年', add: { months: 6 } },
  { label: '+1 年', add: { months: 12 } },
];
export function AppleDatePicker({ value, onChange, ariaLabel = '到期日期',
  permanentLabel = '永久', clearLabel }: {
  value: number | null; onChange: (v: number | null) => void;
  ariaLabel?: string; permanentLabel?: string; clearLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'calendar' | 'yearMonth'>('calendar');
  const [base, setBase] = useState<'extend' | 'today'>('extend');
  const init = value ?? Date.now();
  const [view, setView] = useState(() => { const d = new Date(init); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [focusTs, setFocusTs] = useState(() => { const d = new Date(init); d.setHours(0, 0, 0, 0); return d.getTime(); });
  const close = useCallback(() => setOpen(false), []);
  const { triggerRef, popRef, pos, provisionalWidth } = usePopover(open, close, 372);
  const cellRefs = useRef(new Map<string, HTMLButtonElement>());
  const wheelAt = useRef(0);
  const touchAt = useRef<{ x: number; y: number } | null>(null);
  const suppressClickAt = useRef(0);
  const now = Date.now();
  const todayTs = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }, [open]);
  const canExtend = value != null && value > now;

  const syncTo = (ts: number) => {
    const d = new Date(ts);
    setView({ y: d.getFullYear(), m: d.getMonth() });
    const f = new Date(ts); f.setHours(0, 0, 0, 0); setFocusTs(f.getTime());
  };
  const openPop = () => {
    syncTo(value ?? Date.now());
    setBase(value != null && value > Date.now() ? 'extend' : 'today');
    setMode('calendar'); setOpen(true);
  };
  // Focus the roving cell when opening / keyboard-moving across months.
  const focusCell = useCallback((ts: number) => {
    requestAnimationFrame(() => cellRefs.current.get(formatDateISO(ts))?.focus());
  }, []);
  // Keep DOM focus on the roving cell after cross-month re-renders
  // (the previously focused cell unmounts, dropping focus to body).
  useLayoutEffect(() => {
    if (open && mode === 'calendar'
      && document.activeElement !== cellRefs.current.get(formatDateISO(focusTs))
      && popRef.current?.contains(document.activeElement) === false
      && document.activeElement === document.body) focusCell(focusTs);
  }, [open, mode, focusTs, focusCell, popRef]);
  useEffect(() => { if (open && mode === 'calendar') focusCell(focusTs); }, [open]); // eslint-disable-line
  // Wheel switches month, debounced/throttled; non-passive to stop page scroll.
  useEffect(() => {
    const el = popRef.current; if (!open || !el) return;
    const onWheel = (e: WheelEvent) => {
      if (mode !== 'calendar') return;
      e.preventDefault();
      const t = Date.now();
      if (t - wheelAt.current < 180 || Math.abs(e.deltaY) < 4) return;
      wheelAt.current = t;
      setView((v) => { const d = new Date(v.y, v.m + (e.deltaY > 0 ? 1 : -1), 1);
        return { y: d.getFullYear(), m: d.getMonth() }; });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [open, mode, popRef, pos]);

  const pick = (ts: number) => { onChange(endOfDay(ts)); syncTo(ts); };
  const shiftView = (months: number) => setView((v) => {
    const d = new Date(v.y, v.m + months, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const moveFocus = (next: number) => { syncTo(next); focusCell(next); };
  const onGridKey = (e: React.KeyboardEvent) => {
    const d = new Date(focusTs);
    const day = (n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveFocus(day(-1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); moveFocus(day(1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveFocus(day(-7)); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveFocus(day(7)); }
    else if (e.key === 'PageUp') { e.preventDefault(); moveFocus(shiftMonthsClamped(focusTs, e.shiftKey ? -12 : -1)); }
    else if (e.key === 'PageDown') { e.preventDefault(); moveFocus(shiftMonthsClamped(focusTs, e.shiftKey ? 12 : 1)); }
    else if (e.key === 'Home') { e.preventDefault(); moveFocus(day(-((d.getDay() + 6) % 7))); }
    else if (e.key === 'End') { e.preventDefault(); moveFocus(day(6 - ((d.getDay() + 6) % 7))); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(focusTs); }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); triggerRef.current?.focus(); }
  };
  const cells = calendarGrid(view.y, view.m);
  const selISO = value != null ? formatDateISO(value) : null;
  const days = value != null ? daysUntilCeil(value, now) : null;
  const semantic = value == null ? (permanentLabel === '永久' ? '永久有效' : '无到期日期')
    : days! < 0 ? `已过期 ${-days!} 天` : days === 0 ? '今天到期' : `剩余 ${days} 天`;
  const triggerMain = value == null ? permanentLabel
    : `${new Date(value).getFullYear()}年${new Date(value).getMonth() + 1}月${new Date(value).getDate()}日`;
  return (
    <span className="flex items-center gap-1.5">
      <button type="button" ref={triggerRef} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`${ariaLabel}：${triggerMain}，${semantic}`}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-transparent bg-hover/60 px-3 text-left transition duration-150 hover:bg-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 md:min-h-9 dark:bg-white/[0.06]"
        onClick={() => (open ? setOpen(false) : openPop())}>
        <CalendarDays size={16} strokeWidth={1.75} className="shrink-0 text-sub" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm tabular-nums">{triggerMain}</span>
        <span className={`shrink-0 text-xs tabular-nums ${days != null && days < 0 ? 'font-medium text-danger-text'
          : days != null && days <= 7 ? 'font-medium text-warn-text' : 'text-sub'}`}>{semantic}</span>
        <ChevronDown size={15} strokeWidth={1.75} aria-hidden
          className={`shrink-0 text-sub transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {value != null && (
        <button type="button" className={iconBtnCls} title="清除到期日期"
          aria-label={clearLabel ?? `清除${ariaLabel}（设为${permanentLabel}）`}
          onClick={() => onChange(null)}><X size={15} strokeWidth={1.75} /></button>
      )}
      {open && createPortal(
        <div ref={popRef} role="dialog" aria-label={ariaLabel} className={`${popCls} fv-datepicker p-2.5 md:p-3`}
          style={{ top: pos?.top ?? 8, left: pos?.left ?? 8, width: pos?.width ?? provisionalWidth,
            maxHeight: pos ? `calc(100dvh - ${pos.top + 8}px)` : 'calc(100dvh - 16px)',
            visibility: pos ? 'visible' : 'hidden' }}
          onKeyDownCapture={(e) => {
            // Capture + stop: Esc closes only the picker, never the
            // enclosing Modal (which would discard the whole form).
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); triggerRef.current?.focus(); }
          }}>
          {mode === 'calendar' ? (
            <>
              <div className="flex items-center gap-1 md:h-8">
                <button type="button" className={dateIconBtnCls} aria-label="上个月"
                  onClick={() => shiftView(-1)}><ChevronLeft size={16} strokeWidth={1.75} /></button>
                <button type="button" aria-label={`${view.y}年${view.m + 1}月，点击快选年月`}
                  className="min-h-11 flex-1 rounded-lg text-[15px] font-semibold tabular-nums transition hover:bg-muted md:h-8 md:min-h-8 md:text-sm"
                  onClick={() => setMode('yearMonth')}>{view.y}年{view.m + 1}月</button>
                <button type="button" className={dateIconBtnCls} aria-label="下个月"
                  onClick={() => shiftView(1)}><ChevronRight size={16} strokeWidth={1.75} /></button>
              </div>
              {/* Quick capsules get the full row (equal width, 12px, never
                  wrap or squeeze); the extend/today switch sits on its own
                  h-7 row below so it cannot crowd the capsules. */}
              <div className="mt-1.5 flex flex-nowrap items-center gap-1" role="group" aria-label="快捷到期">
                <button type="button" aria-pressed={value == null}
                  className={quickCapsuleCls(value == null)}
                  onClick={() => onChange(null)}>{permanentLabel}</button>
                {QUICK.map((q) => (
                  <button type="button" key={q.label}
                    className={quickCapsuleCls(false)}
                    onClick={() => { const ts = quickPickExpiry(value, q.add, canExtend ? base : 'today'); onChange(ts); syncTo(ts); }}>
                    {q.label}</button>
                ))}
              </div>
              {canExtend && (
                <div className="mt-1.5 flex items-center justify-between gap-2 md:h-7">
                  <span className="text-xs text-sub">快捷延长起算</span>
                  <div className="flex shrink-0 rounded-full bg-muted p-0.5 dark:bg-white/[0.06]"
                    role="group" aria-label="快捷延长期算方式">
                    {([['extend', '顺延'], ['today', '今日起算']] as const).map(([k, label]) => (
                      <button type="button" key={k} aria-pressed={base === k}
                        className={`min-h-11 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition duration-150 active:scale-[0.98] md:h-6 md:min-h-6 md:px-2 ${base === k
                          ? 'bg-surface text-text shadow-sm dark:bg-hover' : 'text-sub hover:text-text'}`}
                        onClick={() => setBase(k)}>{label}</button>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-0.5 grid grid-cols-7 text-center" aria-hidden>
                {WEEKDAYS.map((w) => <span key={w} className="py-1 text-xs font-medium text-sub md:py-0.5">{w}</span>)}
              </div>
              <div className="grid grid-cols-7" role="grid" aria-label={`${view.y}年${view.m + 1}月日历`}
                onKeyDown={onGridKey}
                onTouchStart={(e) => { const t = e.touches[0]; touchAt.current = { x: t.clientX, y: t.clientY }; }}
                onTouchEnd={(e) => {
                  const start = touchAt.current; touchAt.current = null;
                  if (!start) return;
                  const t = e.changedTouches[0];
                  const dx = t.clientX - start.x; const dy = t.clientY - start.y;
                  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
                    suppressClickAt.current = Date.now();
                    shiftView(dx < 0 ? 1 : -1);
                  }
                }}>
                {cells.map((c) => {
                  const d = new Date(c.ts); const iso = formatDateISO(c.ts);
                  const selected = iso === selISO; const isToday = c.ts === todayTs;
                  return (
                    <button type="button" key={iso} role="gridcell"
                      ref={(el) => { if (el) cellRefs.current.set(iso, el); else cellRefs.current.delete(iso); }}
                      tabIndex={c.ts === focusTs ? 0 : -1}
                      aria-label={`${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日${isToday ? '（今天）' : ''}`}
                      aria-selected={selected} data-date={iso}
                      className="grid min-h-11 place-items-center rounded-full text-sm tabular-nums transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 md:h-8 md:min-h-8 md:text-[13px]"
                      onClick={() => { if (Date.now() - suppressClickAt.current < 350) return; pick(c.ts); }} onFocus={() => setFocusTs(c.ts)}>
                      <span aria-hidden className={`grid h-9 w-9 place-items-center rounded-full transition md:h-7 md:w-7 ${selected
                        ? 'bg-[#0071e3] font-semibold text-white'
                        : `${c.inMonth ? 'text-text' : 'text-faint'} hover:bg-muted dark:hover:bg-white/[0.08] ${isToday ? 'font-semibold text-primary ring-1 ring-inset ring-primary' : ''}`}`}>
                        {d.getDate()}</span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1 md:h-8">
                <button type="button" className={dateIconBtnCls} aria-label="上一年"
                  onClick={() => setView((v) => ({ ...v, y: v.y - 1 }))}><ChevronLeft size={16} strokeWidth={1.75} /></button>
                <span className="min-h-11 flex-1 text-center text-[15px] font-semibold leading-[44px] tabular-nums md:min-h-8 md:text-sm md:leading-8">{view.y}年</span>
                <button type="button" className={dateIconBtnCls} aria-label="下一年"
                  onClick={() => setView((v) => ({ ...v, y: v.y + 1 }))}><ChevronRight size={16} strokeWidth={1.75} /></button>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-1.5" role="group" aria-label="选择月份">
                {Array.from({ length: 12 }, (_, m) => (
                  <button type="button" key={m} aria-pressed={m === view.m}
                    className={`min-h-11 rounded-lg text-sm tabular-nums transition md:h-9 md:min-h-9 ${m === view.m
                      ? 'bg-[#0071e3] font-semibold text-white' : 'bg-muted text-text hover:bg-hover dark:bg-white/[0.06]'}`}
                    onClick={() => { setView((v) => ({ ...v, m })); setMode('calendar'); }}>
                    {m + 1}月</button>
                ))}
              </div>
              <button type="button" className="mt-2 min-h-11 w-full rounded-lg text-sm text-primary transition hover:bg-muted md:h-8 md:min-h-8"
                onClick={() => setMode('calendar')}>返回日历</button>
            </>
          )}
          <div className="mt-1 flex flex-nowrap items-center gap-1.5 border-t border-hairline pt-1.5 md:gap-1">
            <span className="min-w-0 flex-1 truncate text-xs tabular-nums text-sub" aria-live="polite"
              title={value == null ? semantic : `至 ${formatDateISO(value)} 23:59`}>
              {value == null ? semantic
                : days! < 0 ? `已过期 ${-days!} 天` : `共 ${days} 天`}
            </span>
            <button type="button" className={dateCapsuleCls(false)}
              onClick={() => pick(Date.now())}>今天</button>
            <button type="button" className={dateCapsuleCls(value == null)}
              onClick={() => onChange(null)}>设为{permanentLabel}</button>
            <button type="button"
              className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full bg-primary-solid px-3.5 text-xs font-medium text-white transition duration-150 active:scale-[0.98] md:h-7 md:min-h-7 md:px-2.5"
              onClick={() => { setOpen(false); triggerRef.current?.focus(); }}>完成</button>
          </div>
        </div>, document.body)}
    </span>
  );
}
