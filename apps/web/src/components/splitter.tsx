import { useRef, useState, useSyncExternalStore } from 'react';
import {
  getLayoutSnapshot, subscribeLayout, setColumnWidth, resetColumnWidth,
  type LayoutWidths,
} from '../lib/layout.js';

export function useLayoutWidths(): LayoutWidths {
  return useSyncExternalStore(subscribeLayout, getLayoutSnapshot, getLayoutSnapshot);
}

/**
 * 6px transparent drag hot-zone over the existing 1px divider (desktop only).
 * Hover/drag lights a 2px theme glow line; double-click resets the column.
 * Pointer capture keeps fast drags attached; text selection is disabled
 * for the duration of the drag.
 */
export function ColumnSplitter({ column, label }: { column: keyof LayoutWidths; label: string }) {
  const widths = useLayoutWidths();
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, width: widths[column] };
    setDragging(true);
    document.body.classList.add('select-none');
    document.body.style.cursor = 'col-resize';
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    setColumnWidth(column, start.current.width + (e.clientX - start.current.x));
  };
  const endDrag = () => {
    if (!start.current) return;
    start.current = null;
    setDragging(false);
    document.body.classList.remove('select-none');
    document.body.style.cursor = '';
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title="拖动调节栏宽，双击重置"
      data-testid={`splitter-${column}`}
      className="group relative z-30 hidden w-0 shrink-0 touch-none lg:block"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={() => resetColumnWidth(column)}
    >
      <div className="absolute inset-y-0 -left-[3px] w-[6px] cursor-col-resize">
        <div className={`absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full bg-primary/50 transition-opacity duration-150 ${
          dragging ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} />
      </div>
    </div>
  );
}
