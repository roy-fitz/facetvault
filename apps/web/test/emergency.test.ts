import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPrefs } from '@facetvault/shared';
import { decryptBackup } from '../src/crypto/index.js';
import { buildNativeBackup } from '../src/lib/backup.js';
import { buildEmergencyHtml } from '../src/lib/emergency.js';

const PASSWORD = 'master-pass-123';
const SECRET_PW = 'SuperSecretPw!123';
const EVIL = '</script><script>alert(1)</script>';

const samplePlain = () => JSON.stringify(buildNativeBackup({
  accounts: [{
    id: 'a1', schemaVersion: 1 as const, service: 'GitHub', serviceKey: 'github',
    url: 'https://github.com', account: 'roy', username: '', password: SECRET_PW,
    platformId: '', totpSecret: 'JBSWY3DPEHPK3PXP', totpRecoveryCodes: 'aaaa-bbbb',
    recoveryEmail: '', statusId: 'active', notes: `note with ${EVIL} inside`,
    customFields: [{ key: 'PIN', value: '9876', sensitive: true }],
  }],
  identities: [{
    id: 'i1', schemaVersion: 1 as const, name: '主身份', color: '#2563EB',
    icon: '', tags: ['个人'], notes: '',
  }],
  links: [{ identityId: 'i1', accountId: 'a1' }],
  assets: [{
    id: 's1', ownerType: 'account' as const, ownerId: 'a1', schemaVersion: 1 as const,
    name: 'API Key', category: 'api-key', value: 'sk-live-123', url: '', status: '',
    notes: '', customFields: [],
  }],
  prefs: defaultPrefs(),
}));

const extractEmbedded = (html: string): string => {
  const m = html.match(/var EMBEDDED = (\{[^\n]*\});/);
  assert.ok(m, 'embedded ciphertext JSON not found');
  return m[1];
};

test('emergency html is fully self-contained: no external resources', async () => {
  const html = await buildEmergencyHtml(samplePlain(), PASSWORD);
  // No external references of any kind (the only URLs in the vault data are
  // inside the ciphertext, never in plaintext).
  assert.ok(!html.includes('http://'), 'must not contain http:// references');
  assert.ok(!html.includes('https://'), 'must not contain https:// references');
  assert.ok(!/<link\b/i.test(html), 'must not contain <link>');
  assert.ok(!/<img\b/i.test(html), 'must not contain <img>');
  assert.ok(!/\bsrc\s*=/i.test(html), 'must not load external scripts/media');
  assert.ok(!/@import/i.test(html), 'must not @import CSS');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  assert.ok(css.length > 0, 'inline CSS present');
  assert.ok(!/url\s*\(/i.test(css), 'must not reference CSS url() resources');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(html),
    'must not make network requests');
  // Inline pieces are present instead.
  assert.match(html, /<style>[\s\S]*<\/style>/);
  assert.match(html, /离线应急包/);
  assert.match(html, /Content-Security-Policy/);
});

test('embedded blob is ciphertext only and decrypts back to the original', async () => {
  const plain = samplePlain();
  const html = await buildEmergencyHtml(plain, PASSWORD);
  assert.ok(!html.includes(SECRET_PW), 'plaintext password must not appear');
  assert.ok(!html.includes('sk-live-123'), 'plaintext asset value must not appear');
  assert.ok(!html.includes('JBSWY3DPEHPK3PXP'), 'plaintext TOTP secret must not appear');
  const embedded = extractEmbedded(html);
  const parsed = JSON.parse(embedded);
  assert.equal(parsed.format, 'facetvault-native-v1');
  assert.equal(parsed.encrypted, true);
  assert.equal(await decryptBackup(embedded, PASSWORD), plain);
});

test('wrong password is rejected', async () => {
  const html = await buildEmergencyHtml(samplePlain(), PASSWORD);
  await assert.rejects(() => decryptBackup(extractEmbedded(html), 'wrong-password'));
});

test('data containing </script> cannot break the document structure', async () => {
  const plain = samplePlain();
  assert.ok(plain.includes(EVIL));
  const html = await buildEmergencyHtml(plain, PASSWORD);
  assert.ok(!html.includes('alert(1)'), 'injected markup must stay encrypted');
  assert.equal((html.match(/<script\b/g) || []).length, 1, 'exactly one script block');
  assert.equal((html.match(/<\/script>/g) || []).length, 1, 'exactly one closing tag');
  // And the payload survives the roundtrip untouched.
  const back = await decryptBackup(extractEmbedded(html), PASSWORD);
  assert.ok(back.includes(EVIL));
});

test('inline renderer mirrors backup KDF and renders via textContent only', async () => {
  const html = await buildEmergencyHtml(samplePlain(), PASSWORD);
  // Same derivation as deriveKeys('backup@facetvault.local', pw, kdfSalt, 600000).
  assert.ok(html.includes("'backup@facetvault.local:' + EMBEDDED.kdfSalt"));
  assert.ok(html.includes('iterations: 600000'));
  assert.ok(html.includes("hash: 'SHA-256'"));
  assert.ok(html.includes("{ name: 'AES-GCM' }"));
  // XSS-safe rendering + offline features.
  assert.ok(!html.includes('innerHTML'), 'renderer must not use innerHTML');
  assert.ok(html.includes('textContent'));
  assert.ok(html.includes('otpauth'), 'TOTP otpauth:// parsing present');
  assert.ok(html.includes('HMAC'), 'TOTP HMAC present');
  assert.ok(html.includes('crypto.subtle'), 'WebCrypto decryption present');
  assert.match(html, /生成于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
});
