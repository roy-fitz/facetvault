import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSafeIconDataUrl, normalizeIconDomain, dataUrlBytes, MAX_ICON_BYTES } from '../src/lib/iconImage.js';
import { buildNativeBackup, mergeBackupPrefs } from '../src/lib/backup.js';
import { defaultPrefs } from '@facetvault/shared';

test('custom icon data URL only accepts small raster images', () => {
  assert.equal(isSafeIconDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeIconDataUrl('data:image/webp;base64,UklGRg=='), true);
  // Raw SVG markup (script-bearing) is never rendered/stored as-is.
  assert.equal(isSafeIconDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false);
  assert.equal(isSafeIconDataUrl('https://example.com/icon.png'), false);
  assert.equal(isSafeIconDataUrl('data:image/png;base64,' + 'A'.repeat(MAX_ICON_BYTES * 2)), false);
  assert.equal(isSafeIconDataUrl(undefined), false);
  assert.ok(dataUrlBytes('data:image/png;base64,' + 'A'.repeat(400)) <= 300);
});

test('icon domain normalisation', () => {
  assert.equal(normalizeIconDomain('https://www.Example.com/login?x=1'), 'example.com');
  assert.equal(normalizeIconDomain('nas.home.arpa'), 'nas.home.arpa');
  assert.equal(normalizeIconDomain('localhost'), '');
  assert.equal(normalizeIconDomain('not a domain'), '');
  assert.equal(normalizeIconDomain(''), '');
});

test('group icons ride in lossless backup prefs and survive merge', () => {
  const prefs = {
    ...defaultPrefs(),
    serviceIcons: {
      github: { kind: 'custom' as const, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
      nas: { kind: 'domain' as const, domain: 'example.com' },
    },
  };
  const backup = buildNativeBackup({
    accounts: [], identities: [], links: [], assets: [], prefs,
  });
  const merged = mergeBackupPrefs(defaultPrefs(), backup.data);
  assert.deepEqual(merged?.serviceIcons, prefs.serviceIcons);
  // Malformed serviceIcons in a backup must not wipe local config.
  const guarded = mergeBackupPrefs(prefs, { prefs: { serviceIcons: 'junk' as any } });
  assert.deepEqual(guarded?.serviceIcons, prefs.serviceIcons);
  // Old backup without serviceIcons keeps current group icons.
  const old = mergeBackupPrefs(prefs, { prefs: { autoLockMinutes: 5 } });
  assert.deepEqual(old?.serviceIcons, prefs.serviceIcons);
  assert.equal(old?.autoLockMinutes, 5);
});
