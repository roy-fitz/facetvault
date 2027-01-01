import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPrivacyMode, storePrivacyMode, PRIVACY_STORAGE_KEY } from '../src/lib/privacy.js';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
};

test('privacy mode local persistence', () => {
  const s = mem();
  assert.equal(loadPrivacyMode(s), null); // never set -> caller may adopt synced prefs once
  storePrivacyMode(true, s);
  assert.equal(s.getItem(PRIVACY_STORAGE_KEY), '1');
  assert.equal(loadPrivacyMode(s), true);
  storePrivacyMode(false, s);
  assert.equal(loadPrivacyMode(s), false); // explicit off must not re-adopt synced value
});
test('privacy mode storage failure is non-fatal', () => {
  const bad = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(loadPrivacyMode(bad), null);
  storePrivacyMode(true, bad); // must not throw
});
