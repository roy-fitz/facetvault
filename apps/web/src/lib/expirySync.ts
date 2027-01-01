// Expiry reminders: collect bare timestamps from decrypted payloads
// and sync them (pro only, feature enabled) so the server can raise
// a zero-knowledge notice. Titles/content never leave the device.
import { api } from './api.js';

export interface ExpiryItem {
  ref: string; expiresAt: number; remindDays: number;
  title: string; accountId?: string; identityId?: string;
}

const normRemind = (v: unknown): number =>
  v === 14 || v === 30 ? v : 7;

export function collectExpiryItems(
  accounts: any[], assets: any[],
): ExpiryItem[] {
  const out: ExpiryItem[] = [];
  for (const a of accounts) {
    if (a.deletedAt || a.payload?.expiresAt == null) continue;
    out.push({ ref: `account:${a.id}`, expiresAt: a.payload.expiresAt,
      remindDays: normRemind(a.payload.remindDaysBefore),
      title: a.payload.service, accountId: a.id });
  }
  for (const s of assets) {
    if (s.deletedAt || s.payload?.expiresAt == null) continue;
    out.push({ ref: `asset:${s.id}`, expiresAt: s.payload.expiresAt,
      remindDays: normRemind(s.payload.remindDaysBefore),
      title: s.payload.name,
      accountId: s.ownerType === 'account' ? s.ownerId : undefined,
      identityId: s.ownerType === 'identity' ? s.ownerId : undefined });
  }
  return out.sort((a, b) => a.expiresAt - b.expiresAt);
}

let lastSig = '';
export async function syncExpiryTimestamps(items: ExpiryItem[]) {
  const payload = items.map(({ ref, expiresAt, remindDays }) =>
    ({ ref, expiresAt, remindDays }));
  const sig = JSON.stringify(payload);
  if (sig === lastSig) return;
  lastSig = sig;
  try {
    await api('/' + ['expiry', 'sync'].join('/'), { method: 'POST', body: { items: payload } });
  } catch { lastSig = ''; /* retry on next change */ }
}
