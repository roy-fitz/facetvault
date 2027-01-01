// Quick expiry helpers for asset renewal capsules and admin plan expiry.
// Calendar-month arithmetic with end-of-month clamping (Jan 31 + 1 month
// lands on Feb 28/29, not Mar 3), preserving the time of day.

export function addMonthsClamped(ts: number, months: number): number {
  const d = new Date(ts);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d.getTime();
}

/** Extend an expiry by N months: from the existing date when it is still
 *  in the future (renewal stacks), otherwise from now. */
export function extendExpiry(current: number | null | undefined, months: number, now = Date.now()): number {
  const base = current != null && current > now ? current : now;
  const end = new Date(addMonthsClamped(base, months));
  end.setHours(23, 59, 59, 0);
  return end.getTime();
}

/** Plan expiry from a quick pick: days and/or calendar months from the
 *  later of now / current unexpired expiry. */
export function extendPlanExpiry(
  current: number | null | undefined,
  add: { days?: number; months?: number },
  now = Date.now(),
): number {
  const base = current != null && current > now ? current : now;
  let ts = add.months ? addMonthsClamped(base, add.months) : base;
  if (add.days) ts += add.days * 86400000;
  const end = new Date(ts);
  end.setHours(23, 59, 59, 0);
  return end.getTime();
}

export function expirySummary(ts: number | null | undefined, now = Date.now()): string {
  if (ts == null) return '无到期日期';
  const d = daysUntilCalendar(ts, now);
  if (d < 0) return `已过期 ${-d} 天`;
  if (d === 0) return '今天到期';
  return `剩余 ${d} 天`;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
/** Local YYYY-MM-DD for a timestamp. */
export function formatDateISO(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
/** End of the local day (23:59:59) containing ts — the expiry convention. */
export function endOfDay(ts: number): number {
  const d = new Date(ts); d.setHours(23, 59, 59, 0); return d.getTime();
}
/** Calendar-day difference: today 23:59 = 0 （今天到期）, tomorrow 23:59
 *  = 1 （剩余 1 天）, yesterday 23:59 = -1. Millisecond ceil overcounted
 *  by one for most of the day. */
export function daysUntilCalendar(ts: number, now = Date.now()): number {
  const a = new Date(now); a.setHours(0, 0, 0, 0);
  const b = new Date(ts); b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}
/** Back-compat alias (calendar semantics). */
export function daysUntilCeil(ts: number, now = Date.now()): number {
  return daysUntilCalendar(ts, now);
}
/** Quick-pick target: extend from the unexpired current expiry when
 *  base='extend', otherwise from now. Month arithmetic clamps month-end
 *  (Jan 31 +1月 -> Feb 28/29); result ends 23:59:59. */
export function quickPickExpiry(
  current: number | null | undefined,
  add: { days?: number; months?: number },
  base: 'extend' | 'today',
  now = Date.now(),
): number {
  const from = base === 'extend' && current != null && current > now ? current : now;
  let ts = add.months ? addMonthsClamped(from, add.months) : from;
  if (add.days) { const d = new Date(ts); d.setDate(d.getDate() + add.days); ts = d.getTime(); }
  return endOfDay(ts);
}
/** 42-cell Monday-first calendar grid for (year, month0): includes grey
 *  spill days from adjacent months. Each cell is local midnight. */
export function calendarGrid(year: number, month0: number): { ts: number; inMonth: boolean }[] {
  const first = new Date(year, month0, 1);
  const lead = (first.getDay() + 6) % 7; // Mon=0
  const start = new Date(year, month0, 1 - lead);
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    return { ts: d.getTime(), inMonth: d.getMonth() === month0 };
  });
}
/** Move a date by whole months keeping the day, clamped to month end. */
export function shiftMonthsClamped(ts: number, months: number): number {
  return addMonthsClamped(ts, months);
}
