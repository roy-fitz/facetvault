import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateDek, encryptEntity, decryptEntity, deriveKeys, wrapDek }
  from '../src/crypto/index.js';
import {
  savePersistCredential, restorePersistDek, clearPersistCredential,
  clearPersistAll, readPersistHint, hasPersistCredential,
  createPersistFromPassword, persistExpiresAt, isPersistExpired,
  touchPersistCredential,
} from '../src/lib/sessionPersist.js';
import { featureState, planEnabledFeatures }
  from '../src/modules/featureModules.js';

// Minimal sessionStorage shim (tab-local store under test).
class Shim {
  map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}
(globalThis as any).sessionStorage = new Shim();

test('registry: session_persist seeds free off, pro/enterprise on', () => {
  assert.ok(!planEnabledFeatures({ id: 'free' }).includes('session_persist'));
  assert.ok(planEnabledFeatures({ id: 'pro' }).includes('session_persist'));
  assert.ok(planEnabledFeatures({ id: 'enterprise' }).includes('session_persist'));
  // Community/demo built-in whitelist enables it.
  assert.equal(featureState(null, 'session_persist', 'community').enabled, true);
  // Pro fail-closed until permissions load.
  assert.deepEqual(
    (({ enabled, known }) => ({ enabled, known }))(
      featureState({ enabledFeatures: undefined }, 'session_persist', 'pro')),
    { enabled: false, known: false });
});

test('expiry follows auto-lock minutes; 0 still capped at 12h idle', () => {
  assert.equal(persistExpiresAt(0, 1000), 1000 + 12 * 60 * 60000);
  assert.equal(persistExpiresAt(15, 1000), 1000 + 15 * 60000);
  assert.equal(persistExpiresAt(24 * 60, 1000), 1000 + 12 * 60 * 60000);
  assert.equal(isPersistExpired({ expiresAt: null }, 10 ** 15), false);
  assert.equal(isPersistExpired({ expiresAt: 1000 }, 1000), true);
  assert.equal(isPersistExpired({ expiresAt: 1000 }, 999), false);
});

test('save/restore roundtrip recovers a working non-extractable DEK', async () => {
  clearPersistAll();
  const dek = await generateDek();
  await savePersistCredential('u1', dek, 15);
  assert.equal(hasPersistCredential('u1'), true);
  assert.deepEqual(readPersistHint(), { userId: 'u1', autoLockMinutes: 15 });
  const restored = await restorePersistDek('u1');
  assert.ok(restored);
  assert.equal(restored.extractable, false);
  const enc = await encryptEntity(dek, 'u1', 'account', 'a1', { password: 'x' });
  assert.deepEqual(
    await decryptEntity(restored, 'u1', 'account', 'a1', enc.encryptedBlob, enc.iv),
    { password: 'x' });
  // Another user never restores it, and the record is cleared.
  assert.equal(await restorePersistDek('u2'), null);
  assert.equal(hasPersistCredential('u1'), false);
});

test('lock clears credential but keeps hint; opt-out clears both', async () => {
  const dek = await generateDek();
  await savePersistCredential('u1', dek, 30);
  clearPersistCredential();
  assert.equal(hasPersistCredential('u1'), false);
  assert.equal(readPersistHint()?.userId, 'u1');
  await savePersistCredential('u1', dek, 30);
  clearPersistAll();
  assert.equal(hasPersistCredential('u1'), false);
  assert.equal(readPersistHint(), null);
});

test('expired credential restores null and is cleared; touch slides', async () => {
  const dek = await generateDek();
  await savePersistCredential('u1', dek, 5);
  const raw = JSON.parse((globalThis as any).sessionStorage.getItem('fv-session-persist'));
  raw.expiresAt = Date.now() - 1;
  (globalThis as any).sessionStorage.setItem('fv-session-persist', JSON.stringify(raw));
  assert.equal(await restorePersistDek('u1'), null);
  assert.equal(hasPersistCredential('u1'), false);
  await savePersistCredential('u1', dek, 5);
  touchPersistCredential(60);
  const after = JSON.parse((globalThis as any).sessionStorage.getItem('fv-session-persist'));
  assert.ok(after.expiresAt > Date.now() + 59 * 60000);
  assert.equal(readPersistHint()?.autoLockMinutes, 60);
  clearPersistAll();
});

test('legacy unbounded (null expiry) credential is refused and cleared', async () => {
  clearPersistAll();
  const dek = await generateDek();
  await savePersistCredential('u1', dek, 0);
  const raw = JSON.parse((globalThis as any).sessionStorage.getItem('fv-session-persist'));
  assert.ok(raw.expiresAt > Date.now());
  raw.expiresAt = null;
  (globalThis as any).sessionStorage.setItem('fv-session-persist', JSON.stringify(raw));
  assert.equal(await restorePersistDek('u1'), null);
  assert.equal(hasPersistCredential('u1'), false);
  clearPersistAll();
});

test('create from master password; wrong password creates nothing', async () => {
  clearPersistAll();
  const dek = await generateDek();
  const { kek } = await deriveKeys('a@b.c', 'master-pass-123', 'c2FsdA==', 1000);
  const wrappedDek = await wrapDek(dek, kek);
  const wrong = await deriveKeys('a@b.c', 'wrong-pass-123', 'c2FsdA==', 1000);
  await assert.rejects(createPersistFromPassword({
    userId: 'u1', kek: wrong.kek, wrappedDek, autoLockMinutes: 15 }));
  assert.equal(hasPersistCredential('u1'), false);
  await createPersistFromPassword({
    userId: 'u1', kek, wrappedDek, autoLockMinutes: 15 });
  assert.ok(await restorePersistDek('u1'));
  clearPersistAll();
});
