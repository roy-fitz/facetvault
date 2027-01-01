// Import duplicate handling: match on normalized serviceKey + login
// (trimmed, case-insensitive), then skip / overwrite / keep-both.
import type { AccountPayload } from '@facetvault/shared';
import { normalizeServiceKey } from '@facetvault/shared';

export type ImportStrategy = 'skip' | 'overwrite' | 'all';

export function importDedupeKey(a: Pick<AccountPayload, 'service' | 'serviceKey' | 'url' | 'account' | 'username'>): string {
  const key = normalizeServiceKey(a.service || a.serviceKey, a.url).serviceKey;
  const login = (a.account || a.username || '').trim().toLowerCase();
  return `${key}|${login}`;
}

/** Overwrite merge: imported non-empty credential fields win, everything
 *  else (status, pinned, custom fields, icon, history) is preserved, and
 *  the replaced password is recorded in password history. */
export function mergeOverwrite(existing: AccountPayload, imported: AccountPayload): AccountPayload {
  const merged: AccountPayload = { ...existing };
  for (const k of ['password', 'url', 'totpSecret', 'totpRecoveryCodes', 'notes',
    'platformId', 'username', 'recoveryEmail'] as const) {
    if (imported[k]?.trim()) merged[k] = imported[k];
  }
  if (existing.password && imported.password && existing.password !== imported.password) {
    merged.passwordHistory = [
      { password: existing.password, changedAt: Date.now() },
      ...(existing.passwordHistory ?? []).filter((h) => h.password !== existing.password),
    ].slice(0, 5);
  }
  return merged;
}

export interface ImportPlan<T extends AccountPayload> {
  creates: T[];
  updates: { existingIndex: number; payload: AccountPayload; source: T }[];
  skipped: number;
  dupCount: number;
}

/** Plan an import against existing payloads. Duplicates inside the file
 *  itself follow the same strategy (skip drops later copies, overwrite
 *  keeps the latest copy, keep-both imports every copy). */
export function planImport<T extends AccountPayload>(
  pending: T[], existing: AccountPayload[], strategy: ImportStrategy,
): ImportPlan<T> {
  const existingByKey = new Map<string, number>();
  existing.forEach((a, i) => {
    const k = importDedupeKey(a);
    if (!existingByKey.has(k)) existingByKey.set(k, i);
  });
  const creates: T[] = [];
  const createIndexByKey = new Map<string, number>();
  const updates: ImportPlan<T>['updates'] = [];
  const updateIndexByKey = new Map<string, number>();
  let skipped = 0;
  let dupCount = 0;
  for (const a of pending) {
    const k = importDedupeKey(a);
    const hit = existingByKey.get(k);
    const inFile = createIndexByKey.has(k) || updateIndexByKey.has(k);
    if (hit !== undefined || inFile) dupCount++;
    if (strategy === 'all') { creates.push(a); continue; }
    if (hit !== undefined) {
      if (strategy === 'skip') { skipped++; continue; }
      const payload = mergeOverwrite(existing[hit], a);
      const prev = updateIndexByKey.get(k);
      if (prev !== undefined) updates[prev] = { existingIndex: hit, payload, source: a };
      else {
        updateIndexByKey.set(k, updates.length);
        updates.push({ existingIndex: hit, payload, source: a });
      }
      continue;
    }
    if (inFile) {
      if (strategy === 'skip') { skipped++; continue; }
      // overwrite: latest copy in the file wins
      creates[createIndexByKey.get(k)!] = a;
      continue;
    }
    createIndexByKey.set(k, creates.length);
    creates.push(a);
  }
  return { creates, updates, skipped, dupCount };
}
