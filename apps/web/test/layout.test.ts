import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampDesired, effectiveWidths, loadLayoutWidths, storeLayoutWidths,
  LEFT_DEFAULT, MIDDLE_DEFAULT, RIGHT_MIN,
} from '../src/lib/layout.js';

test('defaults and bounds clamp', () => {
  assert.deepEqual(clampDesired(null), { left: LEFT_DEFAULT, middle: MIDDLE_DEFAULT });
  assert.deepEqual(clampDesired({ left: 100, middle: 999 }), { left: 188, middle: 460 });
  assert.deepEqual(clampDesired({ left: 999, middle: 100 }), { left: 300, middle: 260 });
  assert.deepEqual(clampDesired({ left: NaN as any, middle: 'x' as any }),
    { left: LEFT_DEFAULT, middle: MIDDLE_DEFAULT });
});

test('right pane guardrail shrinks middle first, then left', () => {
  // Wide: untouched.
  assert.deepEqual(effectiveWidths({ left: 300, middle: 460 }, 1440), { left: 300, middle: 460 });
  // 1024: excess 300+460+420-1024=156 -> middle 460-156=304, left stays.
  assert.deepEqual(effectiveWidths({ left: 300, middle: 460 }, 1024), { left: 300, middle: 304 });
  // 1024 is the tightest three-column viewport: right pane still >= RIGHT_MIN.
  const w = effectiveWidths({ left: 300, middle: 460 }, 1024);
  assert.ok(1024 - w.left - w.middle >= RIGHT_MIN);
});

test('tablet (768-1023) falls back: desired widths untouched, no guardrail shrink', () => {
  for (const vw of [768, 834, 1023]) {
    assert.deepEqual(effectiveWidths({ left: 300, middle: 460 }, vw), { left: 300, middle: 460 });
    assert.deepEqual(effectiveWidths({ left: 228, middle: 320 }, vw), { left: 228, middle: 320 });
  }
});

test('persisted widths round-trip and are re-validated on load', () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  storeLayoutWidths({ left: 260, middle: 400 }, storage);
  assert.deepEqual(loadLayoutWidths(storage), { left: 260, middle: 400 });
  store.set('fv_layout_widths', JSON.stringify({ left: 5000, middle: -3 }));
  assert.deepEqual(loadLayoutWidths(storage), { left: 300, middle: 260 });
  store.set('fv_layout_widths', 'not-json');
  assert.deepEqual(loadLayoutWidths(storage), { left: LEFT_DEFAULT, middle: MIDDLE_DEFAULT });
});
