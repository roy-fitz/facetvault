// TOTP helpers (otpauth). Split from ./index.ts so otpauth only loads
// with the vault UI chunk, not the login/lock first-screen bundle.
import * as OTPAuth from 'otpauth';

// TOTP for vault accounts (secret may be base32 or otpauth:// URI)
export function parseTotp(secretOrUri: string, label = 'account', issuer = 'FacetVault'): OTPAuth.TOTP | null {
  const s = (secretOrUri || '').trim();
  if (!s) return null;
  try {
    if (s.startsWith('otpauth://')) return OTPAuth.URI.parse(s) as OTPAuth.TOTP;
    const clean = s.replace(/[\s-]+/g, '').toUpperCase();
    return new OTPAuth.TOTP({ issuer, label, secret: OTPAuth.Secret.fromBase32(clean) });
  } catch { return null; }
}
export function computeTotp(secretOrUri: string, label?: string, issuer?: string):
  { code: string; remaining: number; period: number } | null {
  const totp = parseTotp(secretOrUri, label, issuer);
  if (!totp) return null;
  try {
    const period = totp.period || 30;
    const remaining = period - (Math.floor(Date.now() / 1000) % period);
    return { code: totp.generate(), remaining, period };
  } catch { return null; }
}
/** Clean a manually entered TOTP secret: strip spaces/hyphens, uppercase.
 *  otpauth:// URIs are kept verbatim (case-sensitive label/issuer). */
export function cleanTotpSecret(input: string): string {
  const s = (input || '').trim();
  if (/^otpauth:\/\//i.test(s)) return s;
  return s.replace(/[\s-]+/g, '').toUpperCase();
}
/** Returns an error message for an invalid TOTP secret/URI, or null when valid/empty. */
export function validateTotpSecret(input: string): string | null {
  const s = cleanTotpSecret(input);
  if (!s) return null;
  if (/^otpauth:\/\//i.test(s)) {
    try {
      const totp = OTPAuth.URI.parse(s) as OTPAuth.TOTP;
      if (!totp.secret || !totp.secret.base32) return 'otpauth 链接缺少有效的 secret';
      totp.generate();
      return null;
    } catch { return 'otpauth 链接格式无效，请检查后重试'; }
  }
  if (!/^[A-Z2-7]+={0,6}$/.test(s)) return '2FA 密钥只能包含 Base32 字符（A-Z、2-7）';
  const core = s.replace(/=+$/, '');
  if ([1, 3, 6].includes(core.length % 8)) return '2FA 密钥长度无效，请检查是否漏抄';
  try {
    new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(core) }).generate();
    return null;
  } catch { return '2FA 密钥无效，请检查后重试'; }
}
export function totpUri(secretOrUri: string, label: string, issuer: string): string {
  const s = (secretOrUri || '').trim();
  if (s.startsWith('otpauth://')) return s;
  const totp = parseTotp(s, label, issuer);
  return totp ? totp.toString() : '';
}
