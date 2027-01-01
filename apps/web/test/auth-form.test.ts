import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDomains, emailDomain, domainAllowed, domainBlocked, applyEmailDomain } from '../src/lib/authForm.js';
import { passwordStrength } from '../src/lib/password.js';

test('auth whitelist domains normalize', () => {
  assert.deepEqual(normalizeDomains(['@Gmail.com', ' gmail.com ', 'ICLOUD.COM', '', null]),
    ['gmail.com', 'icloud.com']);
  assert.deepEqual(normalizeDomains(undefined), []);
});

test('auth whitelist blocks only complete foreign domains', () => {
  const domains = ['gmail.com', 'icloud.com'];
  assert.equal(emailDomain('a@Gmail.com'), 'gmail.com');
  assert.equal(emailDomain('a@'), null);
  assert.equal(domainBlocked('a@qq.com', domains), true);
  assert.equal(domainBlocked('a@gmail.com', domains), false);
  assert.equal(domainBlocked('a@', domains), false);
  assert.equal(domainAllowed('a@qq.com', []), true);
});

test('auth domain chip fills and replaces suffix', () => {
  assert.equal(applyEmailDomain('', 'gmail.com'), '@gmail.com');
  assert.equal(applyEmailDomain('roy', 'gmail.com'), 'roy@gmail.com');
  assert.equal(applyEmailDomain('roy@qq.com', '@icloud.com'), 'roy@icloud.com');
});

test('master password strength segments', () => {
  assert.equal(passwordStrength('abc').score, 0);
  assert.equal(passwordStrength('correct horse battery staple extra').score >= 2, true);
});

test('whitelist combo prefix parse: paste full email strips/switches/flags', async () => {
  const { parseEmailPrefixInput } = await import('../src/lib/authForm.js');
  const domains = ['gmail.com', 'icloud.com'];
  assert.deepEqual(parseEmailPrefixInput('alice', domains),
    { local: 'alice', domain: null, foreignDomain: false });
  assert.deepEqual(parseEmailPrefixInput('alice@icloud.com', domains),
    { local: 'alice', domain: 'icloud.com', foreignDomain: false });
  assert.deepEqual(parseEmailPrefixInput('alice@qq.com', domains),
    { local: 'alice', domain: null, foreignDomain: true });
  assert.deepEqual(parseEmailPrefixInput('alice@', domains),
    { local: 'alice', domain: null, foreignDomain: false });
});
