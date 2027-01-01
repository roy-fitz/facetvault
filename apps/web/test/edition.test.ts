import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES, adminSections, canGenerateCodes, isStaff, isOps,
  isSuper, roleRank } from '../src/lib/editionRegistry.js';
import { fvbackupFileName, parseBackupEnvelope, isFvbackupFileName,
  buildNativeBackup } from '../src/lib/backup.js';
import { defaultPrefs } from '@facetvault/shared';
import { encryptBackup } from '../src/crypto/index.js';

test('edition features: demo is backend-free and hides auth/admin/2FA', () => {
  const d = FEATURES.demo;
  assert.equal(d.backend, false);
  assert.equal(d.auth, false);
  assert.equal(d.register, false);
  assert.equal(d.admin, false);
  assert.equal(d.billing, false);
  assert.equal(d.tickets, false);
  assert.equal(d.secondFactor, false);
  assert.equal(d.deviceUnlock, false);
  assert.equal(d.recoveryReset, false);
});

test('edition features: community hides register/admin/billing/tickets/share/notify', () => {
  const c = FEATURES.community;
  assert.equal(c.backend, true);
  assert.equal(c.setup, true);
  assert.equal(c.register, false);
  assert.equal(c.admin, false);
  assert.equal(c.billing, false);
  assert.equal(c.tickets, false);
  assert.equal(c.notifications, false);
  assert.equal(c.share, false);
  // Platform second factor / device unlock / recovery key are pro-only.
  assert.equal(c.secondFactor, false);
  assert.equal(c.deviceUnlock, false);
  assert.equal(c.recoveryReset, false);
});

test('edition features: pro has everything', () => {
  const p = FEATURES.pro;
  assert.equal(p.setup, false); // pro bootstraps a super admin instead
  assert.ok(Object.entries(p).every(([k, v]) => k === 'setup' || v));
});

test('role ranks ascend user < support < ops < super (legacy admin = super)', () => {
  assert.ok(roleRank('user') < roleRank('support'));
  assert.ok(roleRank('support') < roleRank('ops_admin'));
  assert.ok(roleRank('ops_admin') < roleRank('super_admin'));
  assert.equal(roleRank('admin'), roleRank('super_admin'));
  assert.equal(isStaff('support'), true);
  assert.equal(isStaff('user'), false);
  assert.equal(isOps('ops_admin'), true);
  assert.equal(isOps('support'), false);
  assert.equal(isSuper('admin'), true);
});

test('admin sections converge by role', () => {
  assert.deepEqual(adminSections('support'), ['tickets']);
  assert.deepEqual(adminSections('user'), []);
  const ops = adminSections('ops_admin');
  assert.ok(ops.includes('users') && ops.includes('tickets') && ops.includes('codes'));
  assert.ok(!ops.includes('settings') && !ops.includes('plans'));
  assert.equal(canGenerateCodes('ops_admin'), false);
  const sup = adminSections('super_admin');
  assert.ok(sup.includes('settings') && sup.includes('plans'));
  assert.equal(canGenerateCodes('super_admin'), true);
});

test('.fvbackup filename + envelope accepts new and legacy backups', async () => {
  assert.match(fvbackupFileName(true, new Date('2026-12-29T00:00:00Z')),
    /^facetvault-backup-encrypted-2026-12-29\.fvbackup$/);
  assert.match(fvbackupFileName(false, new Date('2026-12-29T00:00:00Z')),
    /^facetvault-backup-2026-12-29\.fvbackup$/);
  assert.equal(isFvbackupFileName('a.FVBACKUP'), true);
  assert.equal(isFvbackupFileName('a.json'), false);

  const plain = buildNativeBackup({ accounts: [], identities: [], links: [],
    assets: [], prefs: defaultPrefs() });
  const plainEnv = parseBackupEnvelope(JSON.stringify(plain));
  assert.equal(plainEnv.kind, 'plain-native');

  const encrypted = await encryptBackup(JSON.stringify(plain), 'backup-pass-123');
  assert.equal(parseBackupEnvelope(encrypted).kind, 'encrypted');

  // Legacy/other JSON is not mistaken for a native backup.
  assert.equal(parseBackupEnvelope('{"items":[]}').kind, 'other');
  assert.equal(parseBackupEnvelope('not json').kind, 'other');
  assert.equal(parseBackupEnvelope('{"format":"facetvault-native-v1"}').kind, 'other');
});
