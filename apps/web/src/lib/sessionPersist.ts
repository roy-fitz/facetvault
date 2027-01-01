// Refresh-keep-unlocked (session_persist module), tab-local only.
//
// Security model:
// - The wrapped credential lives ONLY in sessionStorage (this tab;
//   closing the tab destroys it). Never localStorage, never a cookie.
// - The DEK is wrapped under a fresh random tab key; both halves sit
//   in sessionStorage, so this is exactly as strong as "this tab may
//   re-unlock until expiry" — the opt-in the user asked for. Anyone
//   with same-origin script execution in this tab could unwrap it,
//   which is why it is off by default and gated by the module.
// - Expiry follows the auto-lock preference and slides with
//   activity, but is never unbounded: sessionStorage is copied
//   when a tab is duplicated and restored with the browser
//   session, so "close the tab" alone cannot be the only limit.
//   Idle cap is 12 hours even when auto-lock is off.
//   Lock / logout / master-password change clear the
//   credential immediately (the non-sensitive hint survives a lock
//   so the next password unlock can re-create the credential).
import { fromBase64, toBase64 } from '../crypto/index.js';

const CRED_KEY = 'fv-session-persist';
const HINT_KEY = 'fv-session-persist-hint';

export interface PersistHint {
  userId: string;
  autoLockMinutes: number;
}

interface PersistRecord {
  v: 1;
  userId: string;
  /** Random tab wrapping key (base64) + AES-GCM wrapped raw DEK. */
  tabKey: string;
  wrappedDek: string;
  iv: string;
  /** ms epoch. Legacy records may carry null (unbounded); those
   *  are refused and cleared on restore. */
  expiresAt: number | null;
}

const store = (): Storage | null => {
  try { return sessionStorage; } catch { return null; }
};

/** Hard idle cap: 12 hours, even with auto-lock off. */
export const PERSIST_MAX_MINUTES = 12 * 60;

/** Expiry for a fresh/touched credential. 0 auto-lock still gets
 *  the 12-hour idle cap; nothing here is unbounded. */
export function persistExpiresAt(autoLockMinutes: number, now = Date.now()): number {
  const minutes = autoLockMinutes > 0
    ? Math.min(autoLockMinutes, PERSIST_MAX_MINUTES)
    : PERSIST_MAX_MINUTES;
  return now + minutes * 60000;
}

export function isPersistExpired(
  rec: Pick<PersistRecord, 'expiresAt'>, now = Date.now(),
): boolean {
  return rec.expiresAt !== null && now >= rec.expiresAt;
}

export function writePersistHint(hint: PersistHint | null): void {
  const s = store(); if (!s) return;
  try {
    if (hint) s.setItem(HINT_KEY, JSON.stringify(hint));
    else s.removeItem(HINT_KEY);
  } catch { /* storage unavailable: feature just stays off */ }
}

export function readPersistHint(): PersistHint | null {
  const s = store(); if (!s) return null;
  try {
    const raw = s.getItem(HINT_KEY);
    if (!raw) return null;
    const h = JSON.parse(raw);
    if (typeof h?.userId !== 'string') return null;
    return { userId: h.userId, autoLockMinutes: Number(h.autoLockMinutes) || 0 };
  } catch { return null; }
}

function readRecord(): PersistRecord | null {
  const s = store(); if (!s) return null;
  try {
    const raw = s.getItem(CRED_KEY);
    if (!raw) return null;
    const r = JSON.parse(raw);
    if (r?.v !== 1 || typeof r.userId !== 'string'
      || typeof r.tabKey !== 'string' || typeof r.wrappedDek !== 'string'
      || typeof r.iv !== 'string') return null;
    return r as PersistRecord;
  } catch { return null; }
}

export const hasPersistCredential = (userId: string): boolean =>
  readRecord()?.userId === userId;

/** Clear the credential only (hint kept so a password unlock can
 *  re-create it). Lock / logout / password change call this. */
export function clearPersistCredential(): void {
  try { store()?.removeItem(CRED_KEY); } catch { /* ignore */ }
}

/** Full opt-out: credential + hint gone. */
export function clearPersistAll(): void {
  clearPersistCredential();
  writePersistHint(null);
}

/** Wrap an extractable DEK copy into sessionStorage. Callers obtain
 *  the extractable copy by re-deriving from the master password
 *  (same pattern as device quick-unlock enrollment); raw DEK never persists. */
export async function savePersistCredential(
  userId: string, extractableDek: CryptoKey, autoLockMinutes: number,
): Promise<void> {
  const s = store(); if (!s) throw new Error('当前浏览器不支持保持解锁');
  const tabKeyRaw = crypto.getRandomValues(new Uint8Array(32));
  const tabKey = await crypto.subtle.importKey(
    'raw', tabKeyRaw as BufferSource, { name: 'AES-GCM' }, false, ['wrapKey', 'unwrapKey']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey(
    'raw', extractableDek, tabKey, { name: 'AES-GCM', iv });
  const rec: PersistRecord = {
    v: 1, userId, tabKey: toBase64(tabKeyRaw),
    wrappedDek: toBase64(new Uint8Array(wrapped)), iv: toBase64(iv),
    expiresAt: persistExpiresAt(autoLockMinutes),
  };
  tabKeyRaw.fill(0);
  s.setItem(CRED_KEY, JSON.stringify(rec));
  writePersistHint({ userId, autoLockMinutes });
}

/** Create the credential from a master-password proof: decrypt the
 *  server-wrapped DEK with the KEK into an extractable copy, wrap it
 *  for this tab, discard the copy. Throws on wrong password. */
export async function createPersistFromPassword(opts: {
  userId: string; kek: CryptoKey;
  wrappedDek: { encryptedDek: string; dekIv: string };
  autoLockMinutes: number;
}): Promise<void> {
  const raw = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(opts.wrappedDek.dekIv) as BufferSource },
    opts.kek, fromBase64(opts.wrappedDek.encryptedDek) as BufferSource));
  try {
    const dek = await crypto.subtle.importKey(
      'raw', raw as BufferSource, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
    await savePersistCredential(opts.userId, dek, opts.autoLockMinutes);
  } finally { raw.fill(0); }
}

/** Restore the DEK after a refresh. Returns null (and clears) when
 *  absent, for another user, or past the auto-lock expiry. */
export async function restorePersistDek(userId: string): Promise<CryptoKey | null> {
  const rec = readRecord();
  if (!rec) return null;
  if (rec.userId !== userId || rec.expiresAt === null || isPersistExpired(rec)) {
    clearPersistCredential();
    return null;
  }
  try {
    const tabKey = await crypto.subtle.importKey(
      'raw', fromBase64(rec.tabKey) as BufferSource, { name: 'AES-GCM' },
      false, ['wrapKey', 'unwrapKey']);
    return await crypto.subtle.unwrapKey(
      'raw', fromBase64(rec.wrappedDek) as BufferSource, tabKey,
      { name: 'AES-GCM', iv: fromBase64(rec.iv) as BufferSource },
      { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } catch {
    clearPersistCredential();
    return null;
  }
}

/** Slide the expiry with user activity (auto-lock linked). No-op when
 *  no credential exists. */
export function touchPersistCredential(autoLockMinutes: number): void {
  const s = store(); if (!s) return;
  const rec = readRecord(); if (!rec) return;
  rec.expiresAt = persistExpiresAt(autoLockMinutes);
  try { s.setItem(CRED_KEY, JSON.stringify(rec)); } catch { /* ignore */ }
  const hint = readPersistHint();
  if (hint && hint.autoLockMinutes !== autoLockMinutes)
    writePersistHint({ ...hint, autoLockMinutes });
}

/** After a master-password unlock/login: if this tab opted in
 *  (hint present for the user) and the module is still granted,
 *  re-create the credential so the next refresh stays unlocked.
 *  Best-effort: never blocks unlock. */
export async function maybeRecreatePersist(opts: {
  userId: string; kek: CryptoKey;
  wrappedDek: { encryptedDek: string; dekIv: string };
  granted: boolean;
}): Promise<void> {
  const hint = readPersistHint();
  if (!hint || hint.userId !== opts.userId) return;
  if (!opts.granted) { clearPersistCredential(); return; }
  try {
    await createPersistFromPassword({
      userId: opts.userId, kek: opts.kek, wrappedDek: opts.wrappedDek,
      autoLockMinutes: hint.autoLockMinutes,
    });
  } catch { /* keep-unlocked is best-effort */ }
}

/** Module granted for this user payload (community/demo: built-in). */
export function persistGranted(user: any): boolean {
  if (typeof __FV_EDITION__ !== 'undefined' && __FV_EDITION__ !== 'pro')
    return true;
  return Array.isArray(user?.enabledFeatures)
    && user.enabledFeatures.includes('session_persist');
}
