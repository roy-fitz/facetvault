import { test } from 'node:test';
import assert from 'node:assert';
import { normalizeUrlForSearch, accountMatchesQuery } from '../src/lib/search.js';
import { passwordStrength, generatePassphrase } from '../src/lib/password.js';
import { bulkRowError } from '../src/lib/bulk.js';

test('search: full URL paste matches after normalization', () => {
  assert.equal(normalizeUrlForSearch('https://www.GitHub.com/'), 'github.com');
  assert.equal(normalizeUrlForSearch('http://github.com///'), 'github.com');
  assert.ok(accountMatchesQuery(['GitHub', 'me@x'], 'https://github.com/login', 'https://github.com'));
  assert.ok(accountMatchesQuery(['GitHub'], 'www.github.com/', 'https://www.github.com/'));
  assert.ok(accountMatchesQuery(['GitHub'], 'https://github.com', 'github'));
  assert.ok(!accountMatchesQuery(['GitHub'], 'https://github.com', 'https://gitlab.com'));
});

test('password strength + passphrase', () => {
  assert.equal(passwordStrength('abc').label, '弱');
  assert.ok(passwordStrength('Correct-Horse-Battery-Staple-42!').score >= 2);
  assert.equal(passwordStrength('X9!kQ2#mZ8$pL4&vN7@wR3').label, '极强');
  const phrase = generatePassphrase(5, '-');
  assert.equal(phrase.split('-').length, 5);
  assert.ok(/^[a-z]+(-[a-z]+){4}$/.test(phrase));
  assert.equal(generatePassphrase(99, '_').split('_').length, 6);
  assert.equal(generatePassphrase(1, '-').split('-').length, 4);
});

test('bulk row error reasons', () => {
  const cols = ['service', 'account', 'password'];
  assert.equal(bulkRowError(['only'], cols, { service: 'only' }), '字段不足');
  assert.equal(bulkRowError(['', 'a', 'p'], cols, { service: '', account: 'a', password: 'p' }), '缺少服务名');
  assert.equal(bulkRowError(['GitHub', '', 'p'], cols, { service: 'GitHub', account: '', password: 'p' }), '缺少账号');
  assert.equal(bulkRowError(['GitHub', 'a', ''], cols, { service: 'GitHub', account: 'a', password: '' }), '缺少密码');
  assert.equal(bulkRowError(['GitHub', 'a', 'p'], cols, { service: 'GitHub', account: 'a', password: 'p' }), null);
});
