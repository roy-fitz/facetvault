import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultShortcuts } from '@facetvault/shared';
import {
  normalizeShortcuts, eventCombo, matchesCombo, shortcutMatches,
  shortcutActive, navigateDirection, validateRecordedCombo,
  findShortcutConflict, formatShortcut, comboHasModifier,
} from '../src/lib/shortcuts.js';

test('defaults: 8 items, lock is Mod+Shift+L', () => {
  const d = defaultShortcuts();
  assert.equal(d.enabled, true);
  assert.equal(Object.keys(d.items).length, 8);
  assert.equal(d.items.commandPalette.key, 'Mod+K');
  assert.equal(d.items.focusSearch.key, '/');
  assert.equal(d.items.togglePrivacy.key, 'Mod+Shift+P');
  assert.equal(d.items.lockVault.key, 'Mod+Shift+L');
  assert.equal(d.items.copyPassword.key, 'Mod+Shift+C');
  assert.equal(d.items.copyUsername.key, 'Mod+Shift+U');
  assert.equal(d.items.navigateList.key, 'ArrowUp/ArrowDown');
  assert.equal(d.items.showHelp.key, '?');
});

test('normalize: absent/partial/malformed merge over defaults', () => {
  assert.deepEqual(normalizeShortcuts(undefined), defaultShortcuts());
  assert.deepEqual(normalizeShortcuts(null), defaultShortcuts());
  assert.deepEqual(normalizeShortcuts('junk'), defaultShortcuts());
  const partial = normalizeShortcuts({
    enabled: false,
    items: {
      commandPalette: { enabled: false, key: 'Mod+Shift+K' },
      lockVault: { key: 'not a combo!!' },
      bogusId: { enabled: true, key: 'Mod+B' },
    },
  });
  assert.equal(partial.enabled, false);
  assert.deepEqual(partial.items.commandPalette, { enabled: false, key: 'Mod+Shift+K' });
  assert.equal(partial.items.lockVault.key, 'Mod+Shift+L'); // malformed -> default
  assert.equal(partial.items.focusSearch.key, '/'); // untouched default
  assert.equal((partial.items as any).bogusId, undefined);
});

test('normalize: navigateList pair kept, single combo kept, bad pair defaults', () => {
  const pair = normalizeShortcuts({ items: { navigateList: { enabled: true, key: 'Mod+ArrowUp/Mod+ArrowDown' } } });
  assert.equal(pair.items.navigateList.key, 'Mod+ArrowUp/Mod+ArrowDown');
  const single = normalizeShortcuts({ items: { navigateList: { enabled: true, key: 'Mod+J' } } });
  assert.equal(single.items.navigateList.key, 'Mod+J');
  const bad = normalizeShortcuts({ items: { navigateList: { enabled: true, key: 'ArrowUp/ArrowUp' } } });
  assert.equal(bad.items.navigateList.key, 'ArrowUp/ArrowDown');
});

test('eventCombo: Mod unifies meta/ctrl, shift dropped for symbols', () => {
  assert.equal(eventCombo({ key: 'k', metaKey: true }), 'Mod+K');
  assert.equal(eventCombo({ key: 'K', ctrlKey: true, shiftKey: true }), 'Mod+Shift+K');
  assert.equal(eventCombo({ key: '?', shiftKey: true }), '?');
  assert.equal(eventCombo({ key: '/' }), '/');
  assert.equal(eventCombo({ key: 'Shift', shiftKey: true }), null);
  assert.equal(eventCombo({ key: 'Meta', metaKey: true }), null);
  assert.equal(matchesCombo({ key: 'l', metaKey: true, shiftKey: true }, 'Mod+Shift+L'), true);
  assert.equal(matchesCombo({ key: 'l', metaKey: true }, 'Mod+Shift+L'), false);
});

test('shortcutMatches respects global + per-item switches', () => {
  const prefs = defaultShortcuts();
  assert.equal(shortcutMatches(prefs, 'commandPalette', { key: 'k', ctrlKey: true }), true);
  prefs.items.commandPalette.enabled = false;
  assert.equal(shortcutMatches(prefs, 'commandPalette', { key: 'k', ctrlKey: true }), false);
  assert.equal(shortcutActive(prefs, 'commandPalette'), false);
  prefs.items.commandPalette.enabled = true;
  prefs.enabled = false;
  assert.equal(shortcutMatches(prefs, 'commandPalette', { key: 'k', ctrlKey: true }), false);
  assert.equal(shortcutActive(prefs, 'focusSearch'), false);
});

test('navigateDirection: pair and single-combo (Shift = up)', () => {
  assert.equal(navigateDirection('ArrowUp/ArrowDown', { key: 'ArrowUp' }), -1);
  assert.equal(navigateDirection('ArrowUp/ArrowDown', { key: 'ArrowDown' }), 1);
  assert.equal(navigateDirection('ArrowUp/ArrowDown', { key: 'ArrowLeft' }), 0);
  assert.equal(navigateDirection('Mod+J', { key: 'j', metaKey: true }), 1);
  assert.equal(navigateDirection('Mod+J', { key: 'J', metaKey: true, shiftKey: true }), -1);
  assert.equal(navigateDirection('Mod+J', { key: 'j' }), 0);
});

test('validateRecordedCombo: plain letters and reserved keys rejected', () => {
  assert.equal(validateRecordedCombo('Mod+K'), null);
  assert.equal(validateRecordedCombo('Alt+K'), null);
  assert.equal(validateRecordedCombo('/'), null);
  assert.equal(validateRecordedCombo('?'), null);
  assert.equal(validateRecordedCombo('ArrowDown'), null);
  assert.equal(validateRecordedCombo('F9'), null);
  assert.ok(validateRecordedCombo('K'));
  assert.ok(validateRecordedCombo('Shift+K'));
  assert.ok(validateRecordedCombo('Escape'));
  assert.ok(validateRecordedCombo('Enter'));
  assert.ok(validateRecordedCombo('Tab'));
});

test('conflict: exact, navigate-expanded, disabled items still claim', () => {
  const prefs = defaultShortcuts();
  assert.equal(findShortcutConflict(prefs, 'focusSearch', 'Mod+K'), 'commandPalette');
  assert.equal(findShortcutConflict(prefs, 'focusSearch', 'ArrowDown'), 'navigateList');
  assert.equal(findShortcutConflict(prefs, 'navigateList', 'Mod+K'), 'commandPalette');
  assert.equal(findShortcutConflict(prefs, 'commandPalette', 'Mod+K'), null); // self
  prefs.items.commandPalette.enabled = false;
  assert.equal(findShortcutConflict(prefs, 'focusSearch', 'Mod+K'), 'commandPalette');
  assert.equal(findShortcutConflict(prefs, 'focusSearch', 'Mod+J'), null);
});

test('formatShortcut: mac symbols, ctrl labels, pairs, slash key', () => {
  assert.equal(formatShortcut('Mod+K', true), '⌘K');
  assert.equal(formatShortcut('Mod+Shift+P', true), '⌘⇧P');
  assert.equal(formatShortcut('Mod+Shift+P', false), 'Ctrl+Shift+P');
  assert.equal(formatShortcut('ArrowUp/ArrowDown', true), '↑ / ↓');
  assert.equal(formatShortcut('/', true), '/');
  assert.equal(formatShortcut('?', false), '?');
  assert.equal(comboHasModifier('Mod+K'), true);
  assert.equal(comboHasModifier('/'), false);
});
