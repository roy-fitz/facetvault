// Unified popover positioning: real DOM measurement only (never a
// hard-coded estimated height), first frame hidden until measured,
// below -> above -> right -> left -> clamped, margin 8px, dynamic
// maxHeight so the popover never leaves the viewport.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDismissableLayer } from './dismiss.js';

export function usePopover(open: boolean, onClose: () => void, preferredWidth: number, maxHeightCap = Infinity, align: 'left' | 'right' = 'left') {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  // Measure the mounted popover's real size (never a hard-coded estimate)
  // and place it below -> above -> right -> left -> clamped, margin 8px.
  const measure = useCallback(() => {
    const el = triggerRef.current; const pop = popRef.current;
    if (!el || !pop) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth; const vh = window.innerHeight; const margin = 8;
    const width = Math.min(preferredWidth, Math.max(0, vw - margin * 2));
    // offset* = layout size, immune to the fv-pop scale-in transform
    // (getBoundingClientRect would shrink the popover frame by frame).
    const realW = Math.min(pop.offsetWidth || width, Math.max(0, vw - margin * 2));
    const naturalH = Math.max(pop.offsetHeight,
      Math.min(pop.scrollHeight + 2, maxHeightCap, Math.max(0, vh - margin * 2)));
    const realH = Math.min(naturalH, maxHeightCap, Math.max(0, vh - margin * 2));
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
    let top: number; let left: number;
    const alignedLeft = align === 'right' ? r.right - realW : r.left;
    if (vh - r.bottom - margin >= realH + 6) {
      top = r.bottom + 6; left = clamp(alignedLeft, margin, vw - realW - margin);
    } else if (r.top - margin >= realH + 6) {
      top = r.top - realH - 6; left = clamp(alignedLeft, margin, vw - realW - margin);
    } else if (vw - r.right >= realW + 12) {
      left = r.right + margin; top = clamp(r.top, margin, vh - realH - margin);
    } else if (r.left >= realW + 12) {
      left = r.left - realW - margin; top = clamp(r.top, margin, vh - realH - margin);
    } else {
      left = clamp(alignedLeft, margin, vw - realW - margin);
      top = clamp(r.top, margin, vh - realH - margin);
    }
    const maxHeight = Math.min(maxHeightCap, Math.max(0, vh - top - margin));
    setPos((prev) => (prev && Math.abs(prev.top - top) < 0.5 && Math.abs(prev.left - left) < 0.5
      && Math.abs(prev.width - realW) < 0.5 && Math.abs(prev.maxHeight - maxHeight) < 0.5
      ? prev : { top, left, width: realW, maxHeight }));
  }, [preferredWidth, maxHeightCap, align]);
  useLayoutEffect(() => { if (open) measure(); else setPos(null); }, [open, measure]);
  useEffect(() => {
    if (!open || !popRef.current || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(popRef.current);
    return () => ro.disconnect();
  }, [open, measure]);
  // Unified dismiss stack: outside pointerdown closes without eating
  // the click; Escape closes only this popover (never the Modal or
  // host menu beneath) and returns focus to the trigger.
  useDismissableLayer(open, onClose, [triggerRef, popRef], {
    onEscapeClose: () => { onClose(); triggerRef.current?.focus(); },
  });
  useEffect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      if (popRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', measure);
    };
  }, [open, onClose, measure]);
  const provisionalWidth = typeof window === 'undefined' ? preferredWidth
    : Math.min(preferredWidth, Math.max(0, window.innerWidth - 16));
  return { triggerRef, popRef, pos, provisionalWidth };
}
