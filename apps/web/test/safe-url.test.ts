import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeHttpUrl } from '../src/lib/safeUrl.js';

test('safeHttpUrl: http/https pass through', () => {
  assert.equal(safeHttpUrl('https://example.com/login?x=1'), 'https://example.com/login?x=1');
  assert.equal(safeHttpUrl('http://example.com'), 'http://example.com/');
  assert.equal(safeHttpUrl('HTTPS://Example.COM/Path'), 'https://example.com/Path');
  assert.equal(safeHttpUrl('  https://example.com/a  '), 'https://example.com/a');
});

test('safeHttpUrl: bare domains get https:// prepended', () => {
  assert.equal(safeHttpUrl('example.com'), 'https://example.com/');
  assert.equal(safeHttpUrl('www.example.com/login'), 'https://www.example.com/login');
  assert.equal(safeHttpUrl('example.com:8080/path'), 'https://example.com:8080/path');
  assert.equal(safeHttpUrl('localhost:3000/admin'), 'https://localhost:3000/admin');
  assert.equal(safeHttpUrl('//example.com/x'), 'https://example.com/x');
  assert.equal(safeHttpUrl('192.168.1.1:8080'), 'https://192.168.1.1:8080/');
});

test('safeHttpUrl: dangerous schemes are rejected', () => {
  for (const evil of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    '\u0001javascript:alert(1)',
    '   javascript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://example.com/1234',
    'about:blank',
    'mailto:someone@example.com',
    'tel:+8613800000000',
    'ftp://example.com/file',
    'ws://example.com/socket',
  ]) {
    assert.equal(safeHttpUrl(evil), '', evil);
  }
});

test('safeHttpUrl: non-links and malformed input return empty', () => {
  for (const bad of ['', '   ', null, undefined, 'not a url', 'justtext',
    'https://', 'http://', '://example.com', 'example .com']) {
    assert.equal(safeHttpUrl(bad as any), '', String(bad));
  }
});
