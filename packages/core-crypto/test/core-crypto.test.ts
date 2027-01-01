import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CRYPTO_VERSION, PAYLOAD_VERSION, DEFAULT_KDF_ITERATIONS,
  deriveKeys, generateDek, wrapDek, unwrapDek,
  encryptEntity, decryptEntity, encryptEnvelope, decryptEnvelope,
  migrateVaultPayload, encodeFvBackup, decodeFvBackup, parseFvBackup,
  FvBackupError, randomSaltB64, toBase64, fromBase64,
} from '../src/index.ts';

// Fast iterations for tests; production default stays 600k.
const ITER = 1_000;

test('base64 roundtrip incl. chunk boundary', () => {
  const bytes = new Uint8Array(100_000).map((_, i) => (i * 31 + 7) % 256);
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  assert.equal(fromBase64(randomSaltB64()).length, 16);
});

test('KDF: deterministic, email-normalised, authHash separate from KEK', async () => {
  const salt = randomSaltB64();
  const a = await deriveKeys('User@Example.com ', 'master-pw', salt, ITER);
  const b = await deriveKeys('user@example.com', 'master-pw', salt, ITER);
  assert.equal(a.authHash, b.authHash);
  assert.equal(a.kdfVersion, 1);
  assert.equal(a.iterations, ITER);
  const c = await deriveKeys('user@example.com', 'other-pw', salt, ITER);
  assert.notEqual(a.authHash, c.authHash);
  assert.equal(DEFAULT_KDF_ITERATIONS, 600_000);
});

test('DEK/KEK envelope: wrap -> unwrap -> entity roundtrip', async () => {
  const { kek } = await deriveKeys('u@example.com', 'pw', randomSaltB64(), ITER);
  const dek = await generateDek();
  const wrapped = await wrapDek(dek, kek);
  assert.equal(wrapped.cryptoVersion, CRYPTO_VERSION);
  const dek2 = await unwrapDek(wrapped.encryptedDek, wrapped.dekIv, kek);
  const payload = { schemaVersion: 1, service: 'GitHub', password: 's3cret' };
  const { encryptedBlob, iv } = await encryptEntity(dek, 'user1', 'account', 'rec1', payload);
  assert.deepEqual(
    await decryptEntity(dek2, 'user1', 'account', 'rec1', encryptedBlob, iv), payload);
});

test('wrong KEK cannot unwrap DEK; AAD mismatch cannot decrypt entity', async () => {
  const salt = randomSaltB64();
  const { kek } = await deriveKeys('u@example.com', 'pw', salt, ITER);
  const { kek: wrongKek } = await deriveKeys('u@example.com', 'nope', salt, ITER);
  const dek = await generateDek();
  const wrapped = await wrapDek(dek, kek);
  await assert.rejects(unwrapDek(wrapped.encryptedDek, wrapped.dekIv, wrongKek));
  const { encryptedBlob, iv } = await encryptEntity(dek, 'user1', 'account', 'rec1', { a: 1 });
  await assert.rejects(decryptEntity(dek, 'user1', 'account', 'rec2', encryptedBlob, iv));
  await assert.rejects(decryptEntity(dek, 'user2', 'account', 'rec1', encryptedBlob, iv));
});

test('envelope stamps versions; decryptEnvelope migrates old payloads', async () => {
  const dek = await generateDek();
  const env = await encryptEnvelope(dek, 'u', 'account', 'r', { schemaVersion: 1, service: 'x' });
  assert.equal(env.cryptoVersion, CRYPTO_VERSION);
  assert.equal(env.payloadVersion, PAYLOAD_VERSION);
  assert.deepEqual(await decryptEnvelope(dek, 'u', 'account', 'r', env, 'account'),
    { schemaVersion: 1, service: 'x' });
  // Simulate a v0 row: same ciphertext, payloadVersion 0, missing fields.
  const old = await encryptEntity(dek, 'u', 'account', 'r2', { service: 'legacy' });
  const migrated = await decryptEnvelope(dek, 'u', 'account', 'r2',
    { cryptoVersion: 1, payloadVersion: 0, ...old }, 'account');
  assert.deepEqual(migrated, {
    service: 'legacy', schemaVersion: 1, pinned: false, passwordHistory: [], customFields: [],
  });
  await assert.rejects(decryptEnvelope(dek, 'u', 'account', 'r',
    { ...env, cryptoVersion: CRYPTO_VERSION + 1 }));
});

test('migrateVaultPayload: defaults per kind, no overwrite, future throws', () => {
  assert.deepEqual(migrateVaultPayload({ name: 'id' }, 0, 'identity'),
    { name: 'id', schemaVersion: 1, tags: [] });
  assert.deepEqual(migrateVaultPayload({ name: 'a', customFields: [{ x: 1 }] }, 0, 'asset'),
    { name: 'a', customFields: [{ x: 1 }], schemaVersion: 1, expiresAt: null });
  const v1 = { schemaVersion: 1, service: 'x' };
  assert.equal(migrateVaultPayload(v1, 1, 'account'), v1); // already current: untouched
  assert.throws(() => migrateVaultPayload(v1, PAYLOAD_VERSION + 1), /newer than supported/);
  assert.throws(() => migrateVaultPayload(v1, -1), /invalid payloadVersion/);
});

test('.fvbackup codec: roundtrip, header, wrong password, garbage', async () => {
  const plain = JSON.stringify({ format: 'facetvault-native-v1', accounts: [1, 2] });
  const text = await encodeFvBackup(plain, 'backup-pw', ITER);
  const header = parseFvBackup(text);
  assert.equal(header.format, 'facetvault-native-v1');
  assert.equal(header.kdfIterations, ITER);
  assert.equal(await decodeFvBackup(text, 'backup-pw'), plain);
  await assert.rejects(decodeFvBackup(text, 'wrong'), FvBackupError);
  assert.throws(() => parseFvBackup('not json'), FvBackupError);
  assert.throws(() => parseFvBackup('{"format":"other"}'), FvBackupError);
  // Tampered ciphertext must not decrypt.
  const j = JSON.parse(text);
  j.data = toBase64(fromBase64(j.data).map((b: number) => b ^ 1));
  await assert.rejects(decodeFvBackup(JSON.stringify(j), 'backup-pw'), FvBackupError);
});

test('.fvbackup legacy container (no kdfIterations) still decodes', async () => {
  // Early backups omitted kdfIterations and always used 600k.
  const text = await encodeFvBackup('legacy-plain', 'pw');
  const j = JSON.parse(text);
  delete j.kdfIterations;
  assert.equal(await decodeFvBackup(JSON.stringify(j), 'pw'), 'legacy-plain');
});
