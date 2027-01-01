import { test } from 'node:test';
import assert from 'node:assert';
import { sortAccounts } from '../src/lib/sort.js';
import { cloneAccountPayload } from '../src/lib/clone.js';
import { emptyAccount } from '../src/importers/index.js';

const acc = (id: string, patch: any = {}, meta: any = {}) => ({
  id, version: 1, deletedAt: null, purgeAt: null,
  createdAt: meta.createdAt ?? 0, updatedAt: meta.updatedAt ?? 0,
  payload: { ...emptyAccount(), service: id, account: id + '@x', ...patch },
}) as any;

test('sort: pinned_recent puts pinned first then recent', () => {
  const list = [acc('a', {}, { updatedAt: 300 }), acc('b', { pinned: true }, { updatedAt: 100 }),
    acc('c', {}, { updatedAt: 200 })];
  assert.deepEqual(sortAccounts(list, 'pinned_recent').map((x) => x.id), ['b', 'a', 'c']);
});
test('sort: service_az / risk_first / created', () => {
  const list = [acc('zeta', { statusId: 'active' }, { createdAt: 1 }),
    acc('alpha', { statusId: 'restricted' }, { createdAt: 3 }),
    acc('mid', { statusId: 'banned' }, { createdAt: 2 })];
  assert.deepEqual(sortAccounts(list, 'service_az').map((x) => x.id), ['alpha', 'mid', 'zeta']);
  assert.deepEqual(sortAccounts(list, 'risk_first').map((x) => x.id), ['mid', 'alpha', 'zeta']);
  assert.deepEqual(sortAccounts(list, 'created').map((x) => x.id), ['alpha', 'mid', 'zeta']);
});
test('clone: keeps service/url/status/field keys, clears secrets', () => {
  const src = { ...emptyAccount(), service: 'GitHub', serviceKey: 'github',
    url: 'https://github.com', statusId: 'restricted', account: 'me@x.com',
    password: 'secret', totpSecret: 'JBSWY3DPEHPK3PXP', totpRecoveryCodes: 'abc',
    recoveryEmail: 'r@x.com', notes: 'n', pinned: true,
    passwordHistory: [{ password: 'old', changedAt: 1 }],
    customFields: [{ key: 'PIN', value: '1234', sensitive: true }] };
  const c = cloneAccountPayload(src as any);
  assert.equal(c.service, 'GitHub'); assert.equal(c.url, 'https://github.com');
  assert.equal(c.statusId, 'restricted');
  assert.deepEqual(c.customFields, [{ key: 'PIN', value: '', sensitive: true }]);
  assert.equal(c.password, ''); assert.equal(c.totpSecret, '');
  assert.equal(c.account, ''); assert.equal(c.recoveryEmail, '');
  assert.equal(c.pinned, false); assert.deepEqual(c.passwordHistory, []);
});
