// Decrypted shared-vault items, published by the pro shared-vaults
// page so core surfaces (command palette) can search them without
// importing pro code. Memory only: never persisted, wiped on
// lock/logout via the session-cleanup registry.
import { registerSessionCleanup } from './cleanup.js';

export interface SharedItemEntry {
  vaultId: string;
  vaultName: string;
  itemId: string;
  title: string;
  username?: string;
  password?: string;
  url?: string;
  totpSecret?: string;
}

let entries: SharedItemEntry[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

/** Replace one vault's published items (called after decrypt). */
export function publishSharedItems(vaultId: string, items: SharedItemEntry[]) {
  entries = [...entries.filter((e) => e.vaultId !== vaultId), ...items];
  notify();
}

/** Drop one vault's items (left / deleted / removed). */
export function clearSharedItems(vaultId: string) {
  const next = entries.filter((e) => e.vaultId !== vaultId);
  if (next.length !== entries.length) { entries = next; notify(); }
}

export function sharedItemsSnapshot(): SharedItemEntry[] {
  return entries;
}

export function subscribeSharedItems(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

registerSessionCleanup(() => {
  if (entries.length) { entries = []; notify(); }
});
