import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeIssues, isWeakPassword, relatedByRecoveryEmail } from '../src/lib/security.js';

const acc = (id: string, patch: any = {}): any => ({
  id, version: 1, deletedAt: null, purgeAt: null,
  payload: { schemaVersion: 1, service: id, serviceKey: id, url: '', account: `${id}@x.com`,
    password: 'Str0ng!Passw0rd#42', platformId: '', username: '', totpSecret: 'JBSWY3DPEHPK3PXP',
    totpRecoveryCodes: '', recoveryEmail: '', statusId: 'active', notes: '', ...patch },
});

test('weak password detection', () => {
  assert.equal(isWeakPassword('123456'), true);
  assert.equal(isWeakPassword('onlylowercaseletters'), true);
  assert.equal(isWeakPassword('Str0ng!Passw0rd#42'), false);
  assert.equal(isWeakPassword(''), false);
});

test('issues: weak/reused/no2fa/banned/expiring with severities', () => {
  const accounts = [
    acc('a', { password: 'weak', totpSecret: '' }),
    acc('b', { password: 'Shared!Pass12345' }),
    acc('c', { password: 'Shared!Pass12345', statusId: 'banned' }),
    acc('d', { statusId: 'restricted' }),
  ];
  const assets: any[] = [
    { id: 'x1', version: 1, deletedAt: null, purgeAt: null, ownerType: 'account', ownerId: 'a',
      deletedWithOwner: false, payload: { name: '域名', expiresAt: Date.now() - 86400000 } },
    { id: 'x2', version: 1, deletedAt: null, purgeAt: null, ownerType: 'identity', ownerId: 'i1',
      deletedWithOwner: false, payload: { name: '卡', expiresAt: Date.now() + 10 * 86400000 } },
    { id: 'x3', version: 1, deletedAt: null, purgeAt: null, ownerType: 'account', ownerId: 'b',
      deletedWithOwner: false, payload: { name: '远期', expiresAt: Date.now() + 90 * 86400000 } },
  ];
  const issues = computeIssues(accounts, assets);
  const byKind = (k: string) => issues.filter((i) => i.kind === k);
  assert.equal(byKind('weak').length, 1);
  assert.equal(byKind('reused').length, 2);
  assert.equal(byKind('no2fa').length, 1);
  assert.equal(byKind('banned').length, 2);
  // default threshold 7d: only the already-expired asset warns
  assert.equal(byKind('expiring').length, 1);
  assert.equal(byKind('expiring')[0].severity, 'red');
  // widened threshold 15d also catches the 10-day asset
  const wide = computeIssues(accounts, assets, 15).filter((i) => i.kind === 'expiring');
  assert.equal(wide.length, 2);
  assert.equal(wide[1].identityId, 'i1');
});

test('recovery-email reverse lookup', () => {
  const self = acc('main', { account: 'main@x.com', recoveryEmail: 'backup@x.com' });
  const backup = acc('backup', { account: 'backup@x.com' });
  const sibling = acc('sibling', { recoveryEmail: 'backup@x.com' });
  const child = acc('child', { recoveryEmail: 'main@x.com' });
  const unrelated = acc('other', { recoveryEmail: 'nope@x.com' });
  const related = relatedByRecoveryEmail(self, [self, backup, sibling, child, unrelated]);
  assert.deepEqual(related.map((a) => a.id).sort(), ['backup', 'child', 'sibling']);
});
