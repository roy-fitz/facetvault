import type { AccountPayload, AssetPayload } from '@facetvault/shared';
import type { Decrypted, DecryptedAsset } from '../stores/vault.js';

export type IssueKind = 'weak' | 'reused' | 'no2fa' | 'expiring' | 'banned';
export interface SecurityIssue {
  kind: IssueKind; severity: 'red' | 'amber'; title: string; detail: string;
  accountId?: string; identityId?: string;
}
const COMMON = new Set(['123456', '12345678', '123456789', 'password', 'qwerty', 'abc123',
  '111111', '123123', 'admin', 'letmein', 'iloveyou', '888888', '666666', '000000']);
export function isWeakPassword(pw: string): boolean {
  if (!pw) return false;
  if (COMMON.has(pw.toLowerCase())) return true;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  return pw.length < 10 || classes <= 1;
}
export function daysUntil(ts: number, now = Date.now()): number {
  const a = new Date(now); a.setHours(0, 0, 0, 0);
  const b = new Date(ts); b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}
export function computeIssues(
  accounts: Decrypted<AccountPayload>[], assets: DecryptedAsset[],
  expiryWarnDays = 7,
): SecurityIssue[] {
  const active = accounts.filter((a) => !a.deletedAt);
  const issues: SecurityIssue[] = [];
  const byPw = new Map<string, Decrypted<AccountPayload>[]>();
  for (const a of active) {
    if (a.payload.password) {
      const list = byPw.get(a.payload.password) ?? [];
      list.push(a); byPw.set(a.payload.password, list);
    }
  }
  for (const a of active) {
    const p = a.payload;
    const name = `${p.service}${p.account ? ` · ${p.account}` : ''}`;
    if (isWeakPassword(p.password))
      issues.push({ kind: 'weak', severity: 'red', accountId: a.id, title: name, detail: '密码过短或字符种类太少' });
    const dup = p.password ? (byPw.get(p.password)?.length ?? 0) : 0;
    if (dup > 1)
      issues.push({ kind: 'reused', severity: 'red', accountId: a.id, title: name, detail: `与另外 ${dup - 1} 个账号共用同一密码` });
    if (!p.totpSecret)
      issues.push({ kind: 'no2fa', severity: 'amber', accountId: a.id, title: name, detail: '未绑定两步验证（2FA）' });
    if (p.statusId === 'banned' || p.statusId === 'restricted')
      issues.push({ kind: 'banned', severity: p.statusId === 'banned' ? 'red' : 'amber', accountId: a.id,
        title: name, detail: p.statusId === 'banned' ? '账号已被封禁' : '账号处于风控/受限状态' });
  }
  for (const asset of assets.filter((x) => !x.deletedAt)) {
    const exp = (asset.payload as AssetPayload).expiresAt;
    if (!exp) continue;
    const d = daysUntil(exp);
    if (d <= expiryWarnDays)
      issues.push({ kind: 'expiring', severity: d < 0 ? 'red' : 'amber',
        accountId: asset.ownerType === 'account' ? asset.ownerId : undefined,
        identityId: asset.ownerType === 'identity' ? asset.ownerId : undefined,
        title: asset.payload.name,
        detail: d < 0 ? `资产已过期 ${-d} 天` : d === 0 ? '资产今天到期' : `资产 ${d} 天后到期` });
  }
  return issues;
}
export const ISSUE_LABELS: Record<IssueKind, string> = {
  weak: '弱密码', reused: '重复密码', no2fa: '未开 2FA', expiring: '到期资产', banned: '风控 / 封禁',
};
export function relatedByRecoveryEmail(
  self: Decrypted<AccountPayload>, accounts: Decrypted<AccountPayload>[],
): Decrypted<AccountPayload>[] {
  const email = self.payload.recoveryEmail.trim().toLowerCase();
  const account = self.payload.account.trim().toLowerCase();
  if (!email && !account) return [];
  return accounts.filter((a) => {
    if (a.id === self.id || a.deletedAt) return false;
    const p = a.payload;
    const otherEmail = p.recoveryEmail.trim().toLowerCase();
    const otherAccount = p.account.trim().toLowerCase();
    return (!!email && (otherAccount === email || otherEmail === email))
      || (!!account && otherEmail === account);
  });
}
