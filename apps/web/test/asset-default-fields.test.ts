import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESET_ASSET_TYPES, withAssetTypeDefaults, applyAssetDefaultFields,
  resolveAssetType, resolvePlan, defaultPrefs, type AssetTypeOption,
} from '@facetvault/shared';
import { buildNativeBackup, mergeBackupPrefs } from '../src/lib/backup.js';

const preset = (id: string) => PRESET_ASSET_TYPES.find((t) => t.id === id)!;

test('preset asset types carry out-of-the-box default fields', () => {
  assert.deepEqual(preset('bank-card').defaultFields, [
    { key: '持卡人', sensitive: false },
    { key: '有效期', sensitive: false },
    { key: '安全码 CVV', sensitive: true },
  ]);
  assert.deepEqual(preset('vps').defaultFields, [
    { key: 'IP地址', sensitive: false },
    { key: 'SSH端口', sensitive: false },
    { key: 'Root密码', sensitive: true },
  ]);
  assert.deepEqual(preset('phone-sim').defaultFields, [
    { key: '运营商', sensitive: false },
    { key: '归属地', sensitive: false },
    { key: 'PUK码', sensitive: true },
  ]);
  for (const t of PRESET_ASSET_TYPES)
    assert.ok(t.defaultFields?.length, `${t.id} has default fields`);
  // secret-bearing templates mark their secret rows sensitive
  const sensitiveKeys = (id: string) =>
    preset(id).defaultFields!.filter((f) => f.sensitive).map((f) => f.key);
  assert.ok(sensitiveKeys('api-key').includes('Secret Key'));
  assert.ok(sensitiveKeys('domain').includes('转移码 EPP'));
  assert.ok(sensitiveKeys('e-wallet').includes('助记词'));
  assert.ok(sensitiveKeys('id-document').includes('证件号码'));
});

test('old prefs without defaultFields backfill presets; user templates never overwritten', () => {
  const old: AssetTypeOption[] = PRESET_ASSET_TYPES.map(({ defaultFields: _d, ...t }) => t);
  const backfilled = withAssetTypeDefaults(old);
  assert.deepEqual(backfilled.find((t) => t.id === 'bank-card')!.defaultFields,
    preset('bank-card').defaultFields);
  // explicit empty list = user cleared the template: stays empty
  const cleared = withAssetTypeDefaults(
    old.map((t) => (t.id === 'vps' ? { ...t, defaultFields: [] } : t)));
  assert.deepEqual(cleared.find((t) => t.id === 'vps')!.defaultFields, []);
  // user-edited template wins over the preset
  const custom = [{ key: '我的字段', sensitive: true }];
  const edited = withAssetTypeDefaults(
    old.map((t) => (t.id === 'vps' ? { ...t, defaultFields: custom } : t)));
  assert.deepEqual(edited.find((t) => t.id === 'vps')!.defaultFields, custom);
  // malformed value on a preset id backfills; on a custom id becomes []
  const malformed = withAssetTypeDefaults([
    { ...preset('vps'), defaultFields: 'oops' as any },
    { id: 'mine', label: '我的', scope: 'account', icon: 'Package', color: '#111',
      isPreset: false, defaultFields: 42 as any },
  ]);
  assert.deepEqual(malformed[0].defaultFields, preset('vps').defaultFields);
  assert.deepEqual(malformed[1].defaultFields, []);
  // resolveAssetType also backfills on read
  assert.deepEqual(resolveAssetType('bank-card', old).defaultFields,
    preset('bank-card').defaultFields);
});

test('switching type brings defaults, drops empty template rows, never overwrites filled values', () => {
  const vps = preset('vps'); const card = preset('bank-card');
  const first = applyAssetDefaultFields([], [], vps);
  assert.deepEqual(first.fields.map((f) => f.key), ['IP地址', 'SSH端口', 'Root密码']);
  assert.equal(first.fields[2].sensitive, true);
  // user fills IP, adds a manual row, leaves the rest empty -> switch to card
  const edited = first.fields.map((f) =>
    (f.key === 'IP地址' ? { ...f, value: '1.2.3.4' } : f));
  edited.push({ key: '备注字段', value: 'keep', sensitive: false });
  const second = applyAssetDefaultFields(edited, first.templateKeys, card);
  assert.deepEqual(second.fields.map((f) => f.key),
    ['IP地址', '备注字段', '持卡人', '有效期', '安全码 CVV']);
  assert.equal(second.fields[0].value, '1.2.3.4');
  // existing key (even filled under another type) is not duplicated/overwritten
  const withHolder = [...second.fields];
  withHolder[2] = { ...withHolder[2], value: 'Roy' };
  const third = applyAssetDefaultFields(withHolder, second.templateKeys, card);
  assert.equal(third.fields.filter((f) => f.key === '持卡人').length, 1);
  assert.equal(third.fields.find((f) => f.key === '持卡人')!.value, 'Roy');
  // blank manual rows survive a switch (only template rows are pruned)
  const manual = applyAssetDefaultFields(
    [{ key: '', value: '', sensitive: false }], [], vps);
  assert.equal(manual.fields.length, 1 + 3);
});

test('backup roundtrip keeps custom default fields; old/malformed backup does not wipe local template', () => {
  const customFields = [{ key: '机房编号', sensitive: false }];
  const prefs = { ...defaultPrefs(), assetTypes: withAssetTypeDefaults(undefined)
    .map((t) => (t.id === 'vps' ? { ...t, defaultFields: customFields } : t)) };
  const data = buildNativeBackup({
    accounts: [], identities: [], links: [], assets: [], prefs }).data;
  const merged = mergeBackupPrefs(defaultPrefs(), data)!;
  assert.deepEqual(merged.assetTypes!.find((t) => t.id === 'vps')!.defaultFields, customFields);

  // old backup: assetTypes without defaultFields -> local custom template kept,
  // other preset types backfill
  const oldData = { prefs: { assetTypes: PRESET_ASSET_TYPES
    .map(({ defaultFields: _d, ...t }) => t) } };
  const mergedOld = mergeBackupPrefs(prefs, oldData as any)!;
  assert.deepEqual(mergedOld.assetTypes!.find((t) => t.id === 'vps')!.defaultFields, customFields);
  assert.deepEqual(mergedOld.assetTypes!.find((t) => t.id === 'bank-card')!.defaultFields,
    preset('bank-card').defaultFields);

  // malformed defaultFields in backup -> local template kept, not overwritten
  const badData = { prefs: { assetTypes: withAssetTypeDefaults(undefined)
    .map((t) => (t.id === 'vps' ? { ...t, defaultFields: 'broken' as any } : t)) } };
  const mergedBad = mergeBackupPrefs(prefs, badData as any)!;
  assert.deepEqual(mergedBad.assetTypes!.find((t) => t.id === 'vps')!.defaultFields, customFields);

  // explicit [] in backup is user intent and wins over local custom
  const clearedData = { prefs: { assetTypes: withAssetTypeDefaults(undefined)
    .map((t) => (t.id === 'vps' ? { ...t, defaultFields: [] } : t)) } };
  const mergedCleared = mergeBackupPrefs(prefs, clearedData as any)!;
  assert.deepEqual(mergedCleared.assetTypes!.find((t) => t.id === 'vps')!.defaultFields, []);
});

test('resolvePlan uses dynamic definitions and falls back safely', () => {
  const plans = [{ id: 'team', name: '团队版', color: '#34c759',
    maxAccounts: 500, maxIdentities: 5, maxAssets: 1000 }];
  assert.equal(resolvePlan(plans, 'team').name, '团队版');
  assert.equal(resolvePlan(plans, 'pro').name, '专业版'); // legacy fallback
  assert.equal(resolvePlan(undefined, 'ghost').name, 'ghost'); // never blank
  assert.equal(resolvePlan(plans, 'team').color, '#34c759');
});
