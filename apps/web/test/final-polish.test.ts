import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractTotpFromQrText } from '../src/lib/qr.js';
import { groupCardNumber, ungroupCardNumber, isCardNumberLike } from '../src/lib/format.js';
import { isWeakPassword } from '../src/lib/security.js';

test('qr text extraction', () => {
  assert.equal(extractTotpFromQrText('otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'),
    'otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub');
  assert.equal(extractTotpFromQrText('jbsw y3dp-ehpk 3pxp'), 'JBSWY3DPEHPK3PXP');
  assert.equal(extractTotpFromQrText('https://example.com'), null);
  assert.equal(extractTotpFromQrText('otpauth://totp/x'), null);
});
test('card grouping', () => {
  assert.equal(groupCardNumber('4242424242424242'), '4242 4242 4242 4242');
  assert.equal(groupCardNumber('4242-4242-4242-424'), '4242 4242 4242 424');
  assert.equal(ungroupCardNumber('4242 4242 4242 4242'), '4242424242424242');
  assert.equal(isCardNumberLike('6222 0212 3456 7890'), true);
  assert.equal(isCardNumberLike('13800138000'), false);
});
test('weak password definition', () => {
  assert.equal(isWeakPassword('Ab1!xyz'), true);
  assert.equal(isWeakPassword('onlylowercaseletters'), true);
  assert.equal(isWeakPassword('Str0ng!Pass'), false);
});
