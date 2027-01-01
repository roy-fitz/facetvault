import { test } from 'node:test';
import assert from 'node:assert';
import {
  deriveKeys, generateDek, wrapDek, unwrapDek, encryptEntity, decryptEntity,
} from '../src/crypto/index.js';
import { computeTotp } from '../src/crypto/totp.js';
import { exportAppleCsv, parseCsv, rowsToAccounts, emptyAccount } from '../src/importers/index.js';
import { PRESET_STATUSES } from '@facetvault/shared';

test('AAD tamper: decrypt fails when user/record changed', async () => {
  const dek = await generateDek();
  const payload = { service: 'GitHub', password: 'secret' };
  const { encryptedBlob, iv } = await encryptEntity(dek, 'user-1', 'account', 'rec-1', payload);
  assert.deepEqual(await decryptEntity(dek, 'user-1', 'account', 'rec-1', encryptedBlob, iv), payload);
  await assert.rejects(decryptEntity(dek, 'user-2', 'account', 'rec-1', encryptedBlob, iv));
  await assert.rejects(decryptEntity(dek, 'user-1', 'account', 'rec-2', encryptedBlob, iv));
  await assert.rejects(decryptEntity(dek, 'user-1', 'identity', 'rec-1', encryptedBlob, iv));
});

test('envelope: derive, wrap, unwrap; wrong password fails', async () => {
  const salt = Buffer.from('0123456789abcdef').toString('base64');
  const { kek } = await deriveKeys('a@example.com', 'correct horse battery', salt, 100000);
  const dek = await generateDek();
  const { encryptedDek, dekIv } = await wrapDek(dek, kek);
  const unwrapped = await unwrapDek(encryptedDek, dekIv, kek);
  const enc = await encryptEntity(unwrapped, 'u', 'account', 'r', { x: 1 });
  assert.deepEqual(await decryptEntity(dek, 'u', 'account', 'r', enc.encryptedBlob, enc.iv), { x: 1 });
  const wrong = await deriveKeys('a@example.com', 'wrong password', salt, 100000);
  await assert.rejects(unwrapDek(encryptedDek, dekIv, wrong.kek));
});

test('TOTP computes 6-digit code from base32 and otpauth URI', () => {
  const a = computeTotp('JBSWY3DPEHPK3PXP');
  assert.ok(a && /^\d{6}$/.test(a.code));
  const b = computeTotp('otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub');
  assert.equal(a!.code, b!.code);
});

test('Apple CSV round-trip preserves fields incl TOTP/assets', () => {
  const account = { ...emptyAccount(), service: 'GitHub', serviceKey: 'github',
    url: 'https://github.com', account: 'me@example.com', password: 'p@ss,"word"',
    platformId: '12345', username: 'octocat', totpSecret: 'JBSWY3DPEHPK3PXP',
    totpRecoveryCodes: 'aaaa-bbbb\ncccc-dddd', recoveryEmail: 'backup@example.com',
    statusId: 'restricted', notes: 'main account' };
  const asset = { schemaVersion: 1 as const, name: 'my-repo', category: '项目', value: 'octocat/my-repo',
    url: '', status: '正常', notes: '', customFields: [] };
  const csv = exportAppleCsv([{ account, assets: [asset] }], PRESET_STATUSES);
  assert.ok(csv.startsWith('Title,URL,Username,Password,Notes,OTPAuth'));
  assert.ok(csv.includes('otpauth://totp/'));
  const { rows } = parseCsv(csv);
  const [back] = rowsToAccounts('apple', rows);
  assert.equal(back.service, 'GitHub');
  assert.equal(back.account, 'me@example.com');
  assert.equal(back.password, 'p@ss,"word"');
  assert.equal(back.platformId, '12345');
  assert.equal(back.username, 'octocat');
  assert.equal(back.recoveryEmail, 'backup@example.com');
  assert.equal(back.statusId, 'restricted');
  assert.equal(back.totpRecoveryCodes, 'aaaa-bbbb\ncccc-dddd');
  assert.ok(back.totpSecret.includes('JBSWY3DPEHPK3PXP'));
  assert.equal(back._assets?.[0].name, 'my-repo');
  assert.equal(back.notes, 'main account');
});

import { cleanTotpSecret, validateTotpSecret } from '../src/crypto/totp.js';
test('totp secret cleaning + validation', () => {
  assert.equal(cleanTotpSecret('jbsw y3dp-ehpk 3pxp'), 'JBSWY3DPEHPK3PXP');
  assert.equal(validateTotpSecret('jbsw y3dp-ehpk 3pxp'), null);
  assert.equal(validateTotpSecret(''), null);
  assert.ok(validateTotpSecret('JBSWY3DPEHPK3PX!'));
  assert.ok(validateTotpSecret('J'));
  assert.equal(validateTotpSecret('otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'), null);
  assert.ok(validateTotpSecret('otpauth://totp/GitHub:me?issuer=GitHub'));
  assert.equal(cleanTotpSecret('otpauth://totp/GitHub:me?secret=jbsw'), 'otpauth://totp/GitHub:me?secret=jbsw');
});
