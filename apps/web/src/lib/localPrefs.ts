// Device-local convenience state (never synced, never secret):
// last login email for prefill, and recently viewed/copied account IDs
// for the ⌘K palette. Only the email string and random record IDs are
// stored — no passwords, no account contents.

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

const LAST_EMAIL_KEY = 'fv-last-email';
const recentKey = (userId: string) => `fv-recent-accounts-${userId}`;
export const RECENT_LIMIT = 5;

export function loadLastEmail(storage: StorageLike = localStorage): string {
  try { return storage.getItem(LAST_EMAIL_KEY) ?? ''; } catch { return ''; }
}

/** Remember the email after a successful login/unlock. Email only. */
export function storeLastEmail(email: string, storage: StorageLike = localStorage) {
  const v = email.trim();
  if (!v) return;
  try { storage.setItem(LAST_EMAIL_KEY, v); } catch { /* private mode */ }
}

export function loadRecentAccountIds(userId: string, storage: StorageLike = localStorage): string[] {
  try {
    const raw = JSON.parse(storage.getItem(recentKey(userId)) ?? '[]');
    return Array.isArray(raw)
      ? raw.filter((x): x is string => typeof x === 'string').slice(0, RECENT_LIMIT)
      : [];
  } catch { return []; }
}

/** Move `id` to the front of the recent list (deduped, capped at 5). */
export function recordRecentAccount(userId: string | null | undefined, id: string,
  storage: StorageLike = localStorage): string[] {
  if (!userId || !id) return [];
  const next = [id, ...loadRecentAccountIds(userId, storage).filter((x) => x !== id)]
    .slice(0, RECENT_LIMIT);
  try { storage.setItem(recentKey(userId), JSON.stringify(next)); } catch { /* */ }
  return next;
}

/** 「上次备份：今天 / 昨天 / X 天前」label for the import/export header. */
export function backupAgeLabel(lastBackupAt: number, now = Date.now()): string {
  if (!lastBackupAt) return '尚未备份';
  const days = Math.floor((now - lastBackupAt) / 86400000);
  if (days <= 0) return '上次备份：今天';
  if (days === 1) return '上次备份：昨天';
  return `上次备份：${days} 天前`;
}

export function backupStale(lastBackupAt: number, now = Date.now()): boolean {
  return !lastBackupAt || now - lastBackupAt > 30 * 86400000;
}

/** 「上次同步：刚刚 / X 分钟前 / X 小时前」for the sidebar sync button. */
export function lastSyncLabel(lastSyncAt: number | null, now = Date.now()): string {
  if (!lastSyncAt) return '上次同步：尚未同步';
  const mins = Math.floor((now - lastSyncAt) / 60000);
  if (mins < 1) return '上次同步：刚刚';
  if (mins < 60) return `上次同步：${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `上次同步：${hours} 小时前`;
  return `上次同步：${Math.floor(hours / 24)} 天前`;
}

/** Random invite code from an unambiguous alphabet (no 0/O/1/l/I). */
export function randomInviteCode(length = 12): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}
