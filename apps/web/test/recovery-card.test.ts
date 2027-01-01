import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRecoveryCardHtml } from '../src/lib/recoveryCard.js';

const html = buildRecoveryCardHtml({
  origin: 'https://facetvault-pro-web.pages.dev',
  email: 'roy@example.com',
  date: '2026/12/28',
});

test('recovery card print html: A4 single page white on black text', () => {
  assert.match(html, /@page \{ size: A4; margin: 18mm; \}/);
  assert.match(html, /background: #fff; color: #000/);
  assert.match(html, /border: 1\.5px dashed/);
  assert.match(html, /page-break-inside: avoid/);
});

test('recovery card print html: content and handwriting lines', () => {
  assert.match(html, /FacetVault 紧急恢复卡/);
  assert.match(html, /https:\/\/facetvault-pro-web\.pages\.dev/);
  assert.match(html, /roy@example\.com/);
  assert.match(html, /主密码（手写）/);
  // Core card carries no platform second-factor row (pro injects it
  // via extraRowsHtml); only the 2 master-password handwriting lines.
  assert.doesNotMatch(html, /2FA/);
  assert.match(html, /填写日期/);
  assert.match(html, /2026\/12\/28/);
  assert.match(html, /离线保管提示/);
  assert.equal((html.match(/class="line"/g) ?? []).length, 2);
  const withExtra = buildRecoveryCardHtml({
    origin: 'https://facetvault-pro-web.pages.dev', email: 'roy@example.com',
    date: '2026/12/28',
    extraRowsHtml: '<div class="row"><dt>extra</dt><dd class="line"></dd></div>',
  });
  assert.equal((withExtra.match(/class="line"/g) ?? []).length, 3);
  // 内联棱镜 SVG
  assert.match(html, /<svg[^>]*viewBox="0 0 100 100"/);
});

test('recovery card print html: zero external dependencies, escaped values', () => {
  assert.doesNotMatch(html, /https?:\/\/(?!facetvault-pro-web\.pages\.dev|www\.w3\.org\/2000\/svg)/);
  assert.doesNotMatch(html, /<script|<link|@import|url\(/);
  const evil = buildRecoveryCardHtml({
    origin: 'https://x.example', email: '"><script>alert(1)</script>', date: '<b>2026</b>',
  });
  assert.doesNotMatch(evil, /<script>alert/);
  assert.match(evil, /&lt;script&gt;/);
});

test('recovery card print html: &<>"\' escaped in origin, email and date', () => {
  const payload = `a&b<c>d"e'f`;
  const escaped = 'a&amp;b&lt;c&gt;d&quot;e&#39;f';
  const out = buildRecoveryCardHtml({ origin: payload, email: payload, date: payload });
  assert.equal(out.split(escaped).length - 1, 3);
  assert.doesNotMatch(out, /a&b<c>d"e'f/);
});
