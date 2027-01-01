// IndexedDB: ciphertext blobs + sync cursor ONLY (red line 2). Never plaintext/keys.
import { openDB, type IDBPDatabase } from 'idb';
let dbPromise: Promise<IDBPDatabase> | null = null;
function getDb() {
  if (!dbPromise) dbPromise = openDB('facetvault', 1, {
    upgrade(db) {
      db.createObjectStore('records'); // key: `${userId}:${kind}:${id}` -> cipher record
      db.createObjectStore('meta');    // key: userId -> { revision }
    },
  });
  return dbPromise;
}
export async function idbPutRecords(userId: string, kind: string, records: any[]) {
  const db = await getDb(); const tx = db.transaction('records', 'readwrite');
  for (const r of records) await tx.store.put(r, `${userId}:${kind}:${r.id}`);
  await tx.done;
}
export async function idbDeleteRecords(userId: string, kind: string, ids: string[]) {
  const db = await getDb(); const tx = db.transaction('records', 'readwrite');
  for (const id of ids) await tx.store.delete(`${userId}:${kind}:${id}`);
  await tx.done;
}
export async function idbGetAll(userId: string, kind: string): Promise<any[]> {
  const db = await getDb();
  const keys = await db.getAllKeys('records');
  const prefix = `${userId}:${kind}:`;
  const mine = keys.filter((k) => String(k).startsWith(prefix));
  return Promise.all(mine.map((k) => db.get('records', k)));
}
/** Drop cached cipher records only (meta/session cache stays). */
export async function idbClearRecords(userId: string) {
  const db = await getDb();
  const keys = await db.getAllKeys('records');
  const tx = db.transaction('records', 'readwrite');
  for (const k of keys)
    if (String(k).startsWith(`${userId}:`)) await tx.store.delete(k);
  await tx.done;
}
export async function idbGetRevision(userId: string): Promise<number> {
  const db = await getDb();
  const v = await db.get('meta', userId);
  return v?.revision ?? 0;
}
export async function idbSetRevision(userId: string, revision: number) {
  await idbPutMeta(userId, { revision });
}
/** Offline-unlock cache: ciphertext + wrapped DEK + KDF params + public profile
 *  ONLY. Never plaintext, never the master password, never the raw DEK. */
export interface OfflineMeta {
  revision?: number;
  user?: any;
  wrappedDek?: { encryptedDek: string; dekIv: string };
  kdfSalt?: string; kdfIterations?: number;
  encryptedPrefs?: string | null; prefsIv?: string | null;
  plans?: any[]; // public plan definitions (name/color/quotas) for offline badge
  cachedAt?: number;
}
export async function idbPutMeta(userId: string, patch: OfflineMeta) {
  const db = await getDb();
  const prev = (await db.get('meta', userId)) ?? {};
  await db.put('meta', { ...prev, ...patch }, userId);
  await db.put('meta', userId, '__lastUserId');
}
export async function idbGetMeta(userId: string): Promise<OfflineMeta | null> {
  const db = await getDb();
  return (await db.get('meta', userId)) ?? null;
}
export async function idbGetLastMeta(): Promise<{ userId: string; meta: OfflineMeta } | null> {
  const db = await getDb();
  const userId = await db.get('meta', '__lastUserId');
  if (!userId) return null;
  const meta = await db.get('meta', userId);
  return meta ? { userId, meta } : null;
}
export async function idbClearUser(userId: string) {
  const db = await getDb();
  const keys = await db.getAllKeys('records');
  const tx = db.transaction('records', 'readwrite');
  for (const k of keys) if (String(k).startsWith(`${userId}:`)) await tx.store.delete(k);
  await tx.done;
  await db.delete('meta', userId);
  // Extension caches keyed `${kind}:${userId}` (pro quick-unlock etc.)
  for (const k of await db.getAllKeys('meta'))
    if (String(k).endsWith(`:${userId}`)) await db.delete('meta', k);
  const last = await db.get('meta', '__lastUserId');
  if (last === userId) await db.delete('meta', '__lastUserId');
}

/** Extension meta cache (pro features): keyed `${kind}:${userId}` so
 *  core logout/password-change cleanup can drop every extension cache
 *  for a user without knowing what the extensions are. Values must be
 *  ciphertext / wrapped keys only, never plaintext secrets. */
export async function idbPutExtMeta(userId: string, kind: string, record: unknown) {
  const db = await getDb();
  await db.put('meta', record, `${kind}:${userId}`);
}
export async function idbGetExtMeta(userId: string, kind: string): Promise<any | null> {
  const db = await getDb();
  return (await db.get('meta', `${kind}:${userId}`)) ?? null;
}
export async function idbDeleteExtMeta(userId: string, kind: string) {
  const db = await getDb();
  await db.delete('meta', `${kind}:${userId}`);
}
/** Drop every extension cache for a user (password change / logout). */
export async function idbClearExtMeta(userId: string) {
  const db = await getDb();
  for (const k of await db.getAllKeys('meta'))
    if (String(k).endsWith(`:${userId}`)) await db.delete('meta', k);
}
