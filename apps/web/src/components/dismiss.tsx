// Unified dismissable-layer mechanism for every popup menu / popover /
// modal in the vault. One global capture-phase pointerdown + Escape
// handler drives a layer stack:
//
//  - pointerdown outside a layer's trigger/menu closes it WITHOUT eating
//    the click (no preventDefault / stopPropagation — the press still
//    lands on whatever was underneath, Apple-style).
//  - Escape closes ONLY the topmost layer, and is swallowed there, so a
//    menu open inside a Modal never drags the Modal down with it, and a
//    Modal never closes together with the drawer/batch mode behind it.
//  - Layers nest by React context depth (Modal provides depth+1 to its
//    children) and then by registration order, so a menu inside a modal
//    always sits above that modal even if effects mount child-first,
//    and a later-opened popover (AppleSelect inside the ⋯ menu) sits
//    above its host menu: pressing inside it closes nothing, pressing
//    in the host menu closes only the popover.
//
// Usage: const rootRef = useRef(null);
//        useDismissableLayer(open, () => setOpen(false), [rootRef]);
// where rootRef wraps trigger + menu. Portal menus pass [triggerRef,
// popRef]. Modals pass pointerClose:false (Radix owns overlay clicks /
// dirty-discard) and still get top-only Escape via attemptClose.
import {
  createContext, useContext, useEffect, useRef,
  type ReactNode, type RefObject,
} from 'react';

interface Layer {
  seq: number;
  depth: number;
  close: () => void;
  /** Escape-specific close (e.g. also return focus to the trigger);
   *  defaults to close. Pointer dismissal never refocuses. */
  escapeClose: () => void;
  contains: (t: Node) => boolean;
  pointerClose: boolean;
}

const layers: Layer[] = [];
let nextSeq = 1;
let installed = false;
let escapeSuspended = 0;
/** While a shortcut-recording capture is active, Escape must cancel the
 *  recording instead of closing the top layer. Returns a release fn. */
export function suspendDismissEscape(): () => void {
  escapeSuspended++;
  return () => { escapeSuspended = Math.max(0, escapeSuspended - 1); };
}

const DepthContext = createContext(0);
/** Wrap children of a layer (Modal) so nested popups stack above it. */
export function DismissDepth({ children }: { children: ReactNode }) {
  const depth = useContext(DepthContext);
  return <DepthContext.Provider value={depth + 1}>{children}</DepthContext.Provider>;
}

function topFirst(): Layer[] {
  return [...layers].sort((a, b) => b.depth - a.depth || b.seq - a.seq);
}

function onPointerDown(e: PointerEvent) {
  const target = e.target as Node | null;
  if (!target) return;
  const stack = topFirst();
  // Close every pointer-closable layer above the first one containing
  // the press; if none contains it, close all pointer-closable layers.
  // Non-pointer layers (Modal) are skipped, never closed here.
  const toClose: Layer[] = [];
  for (const layer of stack) {
    if (layer.contains(target)) break;
    if (layer.pointerClose) toClose.push(layer);
  }
  for (const layer of toClose) layer.close();
  // Deliberately no preventDefault/stopPropagation: the click proceeds.
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !layers.length || escapeSuspended > 0) return;
  const top = topFirst()[0];
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  top.escapeClose();
}

function install() {
  if (installed) return;
  installed = true;
  document.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('keydown', onKeyDown, true);
}
function uninstallIfEmpty() {
  if (!installed || layers.length) return;
  installed = false;
  document.removeEventListener('pointerdown', onPointerDown, true);
  window.removeEventListener('keydown', onKeyDown, true);
}

export function useDismissableLayer(
  open: boolean,
  onClose: () => void,
  refs: RefObject<HTMLElement | null>[],
  opts?: { pointerClose?: boolean; onEscapeClose?: () => void },
) {
  const depth = useContext(DepthContext);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const escapeRef = useRef(opts?.onEscapeClose);
  escapeRef.current = opts?.onEscapeClose;
  const refsRef = useRef(refs);
  refsRef.current = refs;
  const pointerClose = opts?.pointerClose ?? true;
  useEffect(() => {
    if (!open) return;
    const layer: Layer = {
      seq: nextSeq++, depth, pointerClose,
      close: () => closeRef.current(),
      escapeClose: () => (escapeRef.current ?? closeRef.current)(),
      contains: (t) => refsRef.current.some((r) => r.current?.contains(t)),
    };
    layers.push(layer);
    install();
    return () => {
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
      uninstallIfEmpty();
    };
  }, [open, depth, pointerClose]);
}
