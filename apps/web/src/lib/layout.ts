// Desktop three-column widths: draggable with hard guardrails so a drag or
// a window resize can never squeeze the detail pane or overflow sideways.
// Desired widths persist in localStorage; effective widths are derived per
// viewport (resize clamping never overwrites the user's saved preference).
export const LAYOUT_STORAGE_KEY = 'fv_layout_widths';

export const LEFT_DEFAULT = 228;
export const LEFT_MIN = 188;
export const LEFT_MAX = 300;
export const MIDDLE_DEFAULT = 320;
export const MIDDLE_MIN = 260;
export const MIDDLE_MAX = 460;
export const RIGHT_MIN = 420;
/** Three columns side by side (and drag-resizing) only at lg and up.
 *  Below this (tablet 768–1023) the layout falls back to sidebar + fluid
 *  list, with detail in a drawer — no squeezed third column, no overflow. */
export const THREE_COLUMN_MIN_WIDTH = 1024;

export interface LayoutWidths { left: number; middle: number }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Bounds-only clamp (used when loading persisted values / dragging). */
export function clampDesired(w: Partial<LayoutWidths> | null | undefined): LayoutWidths {
  const left = typeof w?.left === 'number' && Number.isFinite(w.left) ? w.left : LEFT_DEFAULT;
  const middle = typeof w?.middle === 'number' && Number.isFinite(w.middle) ? w.middle : MIDDLE_DEFAULT;
  return {
    left: Math.round(clamp(left, LEFT_MIN, LEFT_MAX)),
    middle: Math.round(clamp(middle, MIDDLE_MIN, MIDDLE_MAX)),
  };
}

/**
 * Effective widths for a viewport: guarantee the right detail pane keeps
 * >= RIGHT_MIN by shrinking middle first, then left. Below the lg
 * three-column breakpoint the middle width is unused (fluid list) and the
 * sidebar keeps its desired width, so no guardrail shrinking applies.
 */
export function effectiveWidths(desired: LayoutWidths, viewport: number): LayoutWidths {
  let { left, middle } = clampDesired(desired);
  if (!Number.isFinite(viewport) || viewport <= 0) return { left, middle };
  if (viewport < THREE_COLUMN_MIN_WIDTH) return { left, middle };
  let excess = left + middle + RIGHT_MIN - viewport;
  if (excess <= 0) return { left, middle };
  const shrink = (cur: number, floor: number) => {
    const cut = Math.min(excess, Math.max(0, cur - floor));
    excess -= cut;
    return cur - cut;
  };
  middle = shrink(middle, MIDDLE_MIN);
  left = shrink(left, LEFT_MIN);
  middle = shrink(middle, 200);
  left = shrink(left, 140);
  middle = shrink(middle, 120);
  left = shrink(left, 80);
  return { left: Math.round(left), middle: Math.round(middle) };
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function loadLayoutWidths(storage: StorageLike = localStorage): LayoutWidths {
  try {
    const raw = storage.getItem(LAYOUT_STORAGE_KEY);
    return clampDesired(raw ? JSON.parse(raw) : null);
  } catch { return clampDesired(null); }
}

export function storeLayoutWidths(w: LayoutWidths, storage: StorageLike = localStorage) {
  try { storage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(clampDesired(w))); } catch { /* private mode */ }
}

// --- tiny external store shared by the sidebar (App) and middle column ---
let desired: LayoutWidths | null = null;
let viewport = typeof window !== 'undefined' ? window.innerWidth : 1280;
const listeners = new Set<() => void>();
let snapshot: LayoutWidths = { left: LEFT_DEFAULT, middle: MIDDLE_DEFAULT };

function refresh() {
  if (!desired) desired = loadLayoutWidths();
  const next = effectiveWidths(desired, viewport);
  if (next.left !== snapshot.left || next.middle !== snapshot.middle) snapshot = next;
  listeners.forEach((fn) => fn());
}

export function subscribeLayout(fn: () => void): () => void {
  if (!desired) { desired = loadLayoutWidths(); snapshot = effectiveWidths(desired, viewport); }
  listeners.add(fn);
  const onResize = () => { viewport = window.innerWidth; refresh(); };
  if (listeners.size === 1) addEventListener('resize', onResize);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) removeEventListener('resize', onResize);
  };
}

export function getLayoutSnapshot(): LayoutWidths { return snapshot; }

/** Set one column's desired width (drag / double-click reset), persisted live. */
export function setColumnWidth(col: keyof LayoutWidths, value: number) {
  if (!desired) desired = loadLayoutWidths();
  desired = clampDesired({ ...desired, [col]: value });
  storeLayoutWidths(desired);
  refresh();
}

export function resetColumnWidth(col: keyof LayoutWidths) {
  setColumnWidth(col, col === 'left' ? LEFT_DEFAULT : MIDDLE_DEFAULT);
}
