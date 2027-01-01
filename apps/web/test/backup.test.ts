import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPrefs, PRESET_ASSET_TYPES } from '@facetvault/shared';
import { encryptBackup, decryptBackup } from '../src/crypto/index.js';
import {
  buildNativeBackup, mergeBackupPrefs, planNativeImport, checkNativeQuota,
  type NativeBackupData,
} from '../src/lib/backup.js';

const acc = (id: string, over: any = {}) => ({
  id, schemaVersion: 1 as const, service: 'GitHub', serviceKey: 'github',
  url: 'https://github.com', account: 'roy', username: '', password: 'pw-123456',
  platformId: '', totpSecret: '', totpRecoveryCodes: '', recoveryEmail: '',
  statusId: 'custom-status', notes: '', ...over,
});
const idn = (id: string, over: any = {}) => ({
  id, schemaVersion: 1 as const, name: '主身份', color: '#2563EB', icon: '', tags: [], notes: '', ...over,
});
const asset = (id: string, ownerId: string, over: any = {}) => ({
  id, ownerType: 'account' as const, ownerId, schemaVersion: 1 as const,
  name: 'API Key', category: 'custom-type', value: 'sk-1', url: '', status: '', notes: '',
  customFields: [], ...over,
});
const prefsWithCustom = () => ({
  ...defaultPrefs(),
  statuses: [...defaultPrefs().statuses, { id: 'custom-status', label: '观察中', color: '#000', isPreset: false }],
  assetTypes: [...PRESET_ASSET_TYPES, { id: 'custom-type', label: '自定义类型', scope: 'account' as const, icon: 'KeyRound', color: '#111', isPreset: false }],
  iconSource: 'google' as const,
});
const sampleData = (): NativeBackupData => buildNativeBackup({
  accounts: [acc('a1')], identities: [idn('i1')],
  links: [{ identityId: 'i1', accountId: 'a1' }],
  assets: [asset('s1', 'a1')], prefs: prefsWithCustom(),
}).data;
const emptyExisting = { accounts: [], identities: [], assets: [], links: [] };

test('backup carries full prefs and merge restores custom status/asset type/icon source', () => {
  const data = sampleData();
  assert.equal(data.prefs?.iconSource, 'google');
  const merged = mergeBackupPrefs(defaultPrefs(), data)!;
  assert.ok(merged.statuses.some((s) => s.id === 'custom-status'));
  assert.ok(merged.assetTypes?.some((t) => t.id === 'custom-type'));
  assert.equal(merged.iconSource, 'google');
});

test('legacy backup (statuses only, no prefs) still restores statuses', () => {
  const legacy: NativeBackupData = { ...sampleData(), prefs: undefined };
  const merged = mergeBackupPrefs(defaultPrefs(), legacy)!;
  assert.ok(merged.statuses.some((s) => s.id === 'custom-status'));
  assert.equal(merged.iconSource, 'builtin'); // untouched current value (builtin-first default)
  assert.equal(mergeBackupPrefs(defaultPrefs(), {}), null);
});

test('encrypted backup roundtrip preserves prefs; wrong password rejected', async () => {
  const backup = buildNativeBackup({
    accounts: [acc('a1')], identities: [idn('i1')], links: [], assets: [], prefs: prefsWithCustom(),
  });
  const file = await encryptBackup(JSON.stringify(backup), 'backup-pass-123');
  const plain = JSON.parse(await decryptBackup(file, 'backup-pass-123'));
  assert.deepEqual(plain.data, backup.data);
  await assert.rejects(() => decryptBackup(file, 'wrong-password'));
});

test('re-importing the same backup creates nothing twice', () => {
  const data = sampleData();
  const first = planNativeImport(data, emptyExisting);
  assert.equal(first.accountsToCreate.length, 1);
  assert.equal(first.identitiesToCreate.length, 1);
  assert.equal(first.assetsToCreate.length, 1);
  assert.equal(first.linksToCreate.length, 1);
  // Simulate vault after first import (new ids, same content).
  const after = {
    accounts: [{ id: 'a-new', payload: acc('a-new') }],
    identities: [{ id: 'i-new', payload: idn('i-new') }],
    assets: [{ id: 's-new', ownerType: 'account' as const, ownerId: 'a-new', payload: asset('s-new', 'a-new') }],
    links: [{ identityId: 'i-new', accountId: 'a-new' }],
  };
  const second = planNativeImport(data, after);
  assert.equal(second.accountsToCreate.length, 0);
  assert.equal(second.identitiesToCreate.length, 0);
  assert.equal(second.assetsToCreate.length, 0);
  assert.equal(second.linksToCreate.length, 0);
  assert.equal(second.skipped.accounts, 1);
});

test('partial import retry only creates the missing remainder', () => {
  const data: NativeBackupData = {
    ...sampleData(),
    accounts: [acc('a1'), acc('a2', { account: 'other', password: 'pw-999' })],
    links: [],
  };
  // First attempt imported a1 then failed before a2.
  const afterPartial = {
    accounts: [{ id: 'a-new', payload: acc('a-new') }],
    identities: [{ id: 'i-new', payload: idn('i-new') }],
    assets: [], links: [],
  };
  const retry = planNativeImport(data, afterPartial);
  assert.deepEqual(retry.accountsToCreate.map((a) => a.id), ['a2']);
  assert.equal(retry.identitiesToCreate.length, 0);
});

test('same login with different password is not deduped away', () => {
  const data: NativeBackupData = { ...sampleData(), accounts: [acc('a1', { password: 'different' })], links: [], assets: [] };
  const plan = planNativeImport(data, {
    ...emptyExisting, accounts: [{ id: 'x', payload: acc('x') }],
  });
  assert.equal(plan.accountsToCreate.length, 1);
});

test('quota precheck blocks before any write', () => {
  const plan = planNativeImport(sampleData(), emptyExisting);
  assert.match(checkNativeQuota(plan, 0, 10)!, /配额不足/);
  assert.match(checkNativeQuota(plan, 10, 0)!, /配额不足/);
  assert.equal(checkNativeQuota(plan, 1, 1), null);
  assert.equal(checkNativeQuota(plan, Infinity, Infinity), null);
});
