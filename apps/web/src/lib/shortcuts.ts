// Keyboard-shortcut preferences: normalization (backward-compatible merge
// with defaults), combo parsing/formatting, event matching, recording
// validation and conflict detection. Pure functions — unit-tested in
// test/shortcuts.test.ts. Stored shape lives in encrypted prefs
// (ShortcutsPrefs in @facetvault/shared); old prefs lack it entirely.
import {
  SHORTCUT_IDS, defaultShortcuts,
  type ShortcutId, type ShortcutsPrefs,
} from '@facetvault/shared';

export type { ShortcutId, ShortcutsPrefs };

export const SHORTCUT_META: Record<ShortcutId, { name: string; purpose: string }> = {
  commandPalette: { name: '命令面板', purpose: '打开命令面板搜索账号、身份、资产与指令' },
  focusSearch: { name: '聚焦搜索', purpose: '把焦点移到账号搜索框' },
  togglePrivacy: { name: '防窥模式', purpose: '切换防窥模式（敏感信息默认模糊）' },
  lockVault: { name: '立即锁库', purpose: '立即锁定密码库，回到解锁界面' },
  copyPassword: { name: '复制密码', purpose: '复制当前选中账号的密码' },
  copyUsername: { name: '复制登录 ID', purpose: '复制当前选中账号的登录 ID / 用户名' },
  navigateList: { name: '上下切换账号', purpose: '在账号列表中切换上一条 / 下一条（录制单个组合时，Shift+该组合为上一条）' },
  showHelp: { name: '快捷键速查', purpose: '打开 / 关闭快捷键速查浮层' },
};

const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Shift', 'Alt', 'CapsLock']);
/** Keys that may stand alone without a modifier (never typed into inputs
 *  by accident in a harmful way; plain letters/digits require Mod/Alt). */
const STANDALONE_OK = new Set([
  '/', '?', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown',
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);
const FORBIDDEN_KEYS = new Set(['Escape', 'Tab', 'Enter', ' ', 'Backspace', 'Delete']);

/** Normalize one key name: single letters upper-case, space spelled out. */
export function normalizeKeyName(key: string): string {
  if (key === ' ') return 'Space';
  if (key.length === 1 && /[a-z]/i.test(key)) return key.toUpperCase();
  return key;
}

/** Canonical combo string from parts, e.g. comboString({mod,shift,key:'p'})
 *  -> 'Mod+Shift+P'. Shift is dropped for symbol keys whose shifted form
 *  is a different character ('?' already implies Shift on most layouts,
 *  '/' with Shift is '?'), so matching stays layout-tolerant. */
export function comboString(parts: {
  mod?: boolean; shift?: boolean; alt?: boolean; key: string;
}): string {
  const key = normalizeKeyName(parts.key);
  const symbol = key.length === 1 && !/[A-Za-z0-9]/.test(key);
  const out: string[] = [];
  if (parts.mod) out.push('Mod');
  if (parts.shift && !symbol) out.push('Shift');
  if (parts.alt) out.push('Alt');
  out.push(key);
  return out.join('+');
}

/** Parse a stored combo back into parts (null when malformed). */
export function parseCombo(combo: string): {
  mod: boolean; shift: boolean; alt: boolean; key: string;
} | null {
  if (typeof combo !== 'string' || !combo.trim()) return null;
  const parts = combo.split('+').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (mods.some((m) => !['Mod', 'Shift', 'Alt'].includes(m))) return null;
  if (MODIFIER_KEYS.has(key)) return null;
  // 'ArrowUp/ArrowDown' is a navigate pair, not a single combo.
  if (key.includes('/') && key !== '/') return null;
  // Key must be one character or a known named key (rejects junk
  // stored values so normalization can fall back to defaults).
  if (key.length > 1 && !/^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Space|Escape|Tab|Enter|Backspace|Delete|Insert|F([1-9]|1[0-2]))$/.test(key))
    return null;
  return {
    mod: mods.includes('Mod'), shift: mods.includes('Shift'),
    alt: mods.includes('Alt'), key: normalizeKeyName(key),
  };
}

/** Canonical form of a stored combo (null when malformed). */
export function normalizeCombo(combo: unknown): string | null {
  if (typeof combo !== 'string') return null;
  const p = parseCombo(combo);
  return p ? comboString(p) : null;
}

export interface KeyEventLike {
  key: string; metaKey?: boolean; ctrlKey?: boolean;
  shiftKey?: boolean; altKey?: boolean;
}

/** Combo for a keyboard event; null for pure modifier presses. */
export function eventCombo(e: KeyEventLike): string | null {
  if (!e.key || MODIFIER_KEYS.has(e.key)) return null;
  return comboString({
    mod: !!(e.metaKey || e.ctrlKey), shift: !!e.shiftKey,
    alt: !!e.altKey, key: e.key,
  });
}

export function matchesCombo(e: KeyEventLike, combo: string): boolean {
  const want = normalizeCombo(combo);
  return !!want && eventCombo(e) === want;
}

/** Expanded combos an item claims (navigateList claims both directions). */
export function shortcutCombos(id: ShortcutId, key: string): string[] {
  if (id !== 'navigateList') {
    const c = normalizeCombo(key);
    return c ? [c] : [];
  }
  if (key.includes('/')) {
    return key.split('/').map((s) => normalizeCombo(s.trim()))
      .filter((c): c is string => !!c);
  }
  const down = parseCombo(key);
  if (!down) return [];
  const up = comboString({ ...down, shift: true });
  const downStr = comboString(down);
  return up === downStr ? [downStr] : [up, downStr];
}

/** Direction for a navigateList key press: -1 up, +1 down, 0 no match. */
export function navigateDirection(key: string, e: KeyEventLike): -1 | 0 | 1 {
  const combo = eventCombo(e);
  if (!combo) return 0;
  if (key.includes('/')) {
    const [up, down] = key.split('/').map((s) => normalizeCombo(s.trim()));
    if (combo === up) return -1;
    if (combo === down) return 1;
    return 0;
  }
  const [up, down] = shortcutCombos('navigateList', key);
  if (down && combo === down) return 1;
  if (up && combo === up) return -1;
  return 0;
}

/** Merge stored (possibly absent/partial/malformed) shortcuts over the
 *  defaults. Unknown ids are dropped; a malformed key falls back to the
 *  default for that item; explicit enabled=false is preserved. */
export function normalizeShortcuts(input: unknown): ShortcutsPrefs {
  const out = defaultShortcuts();
  if (!input || typeof input !== 'object') return out;
  const raw = input as { enabled?: unknown; items?: unknown };
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  const items = (raw.items && typeof raw.items === 'object')
    ? raw.items as Record<string, unknown> : {};
  for (const id of SHORTCUT_IDS) {
    const item = items[id];
    if (!item || typeof item !== 'object') continue;
    const { enabled, key } = item as { enabled?: unknown; key?: unknown };
    if (typeof enabled === 'boolean') out.items[id].enabled = enabled;
    if (id === 'navigateList' && typeof key === 'string' && key.includes('/')) {
      const pair = key.split('/').map((s) => normalizeCombo(s.trim()));
      if (pair.length === 2 && pair[0] && pair[1] && pair[0] !== pair[1])
        out.items[id].key = `${pair[0]}/${pair[1]}`;
      continue;
    }
    const combo = normalizeCombo(key);
    if (combo) out.items[id].key = combo;
  }
  return out;
}

/** Global + per-item switch both on. */
export function shortcutActive(prefs: ShortcutsPrefs, id: ShortcutId): boolean {
  return prefs.enabled && prefs.items[id].enabled;
}

/** True when the event triggers this shortcut (switches respected). */
export function shortcutMatches(
  prefs: ShortcutsPrefs, id: ShortcutId, e: KeyEventLike,
): boolean {
  if (!shortcutActive(prefs, id)) return false;
  if (id === 'navigateList') return navigateDirection(prefs.items[id].key, e) !== 0;
  return matchesCombo(e, prefs.items[id].key);
}

/** Whether a combo uses a Mod/Alt modifier (safe inside text inputs). */
export function comboHasModifier(combo: string): boolean {
  const p = parseCombo(combo);
  return !!p && (p.mod || p.alt);
}

/** Validate a freshly recorded combo. Returns an error message or null. */
export function validateRecordedCombo(combo: string): string | null {
  const p = parseCombo(combo);
  if (!p) return '无法识别这个组合键，请重试';
  if (FORBIDDEN_KEYS.has(p.key)) return '该按键不能用作快捷键';
  if (!p.mod && !p.alt && !STANDALONE_OK.has(p.key))
    return '请使用带 ⌘/Ctrl 或 Alt 的组合键（/、?、方向键、F 键可单独使用）';
  return null;
}

/** First other shortcut claiming any of this combo's expanded keys
 *  (checked against every item, enabled or not, so re-enabling a
 *  disabled item can never create a silent clash). */
export function findShortcutConflict(
  prefs: ShortcutsPrefs, id: ShortcutId, key: string,
): ShortcutId | null {
  const mine = new Set(shortcutCombos(id, key));
  if (!mine.size) return null;
  for (const other of SHORTCUT_IDS) {
    if (other === id) continue;
    if (shortcutCombos(other, prefs.items[other].key).some((c) => mine.has(c)))
      return other;
  }
  return null;
}

/** Human label, e.g. '⌘⇧P' on macOS, 'Ctrl+Shift+P' elsewhere,
 *  '↑ / ↓' for the default navigate pair. */
export function formatShortcut(key: string, isMac: boolean): string {
  const fmtOne = (combo: string): string => {
    const p = parseCombo(combo);
    if (!p) return combo;
    const keyLabel = p.key === 'ArrowUp' ? '↑' : p.key === 'ArrowDown' ? '↓'
      : p.key === 'ArrowLeft' ? '←' : p.key === 'ArrowRight' ? '→' : p.key;
    if (isMac)
      return `${p.mod ? '⌘' : ''}${p.shift ? '⇧' : ''}${p.alt ? '⌥' : ''}${keyLabel}`;
    const parts: string[] = [];
    if (p.mod) parts.push('Ctrl');
    if (p.shift) parts.push('Shift');
    if (p.alt) parts.push('Alt');
    parts.push(keyLabel);
    return parts.join('+');
  };
  if (key.includes('/') && !parseCombo(key))
    return key.split('/').map((s) => fmtOne(s.trim())).join(' / ');
  return fmtOne(key);
}

export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined'
    && /Mac|iPhone|iPad/.test(navigator.platform || '');
}
