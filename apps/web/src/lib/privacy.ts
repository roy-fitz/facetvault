// Privacy (防窥) mode is a purely local, instant UI state — like the theme.
// It must never wait on the network: the previous implementation awaited
// PUT /vault/preferences before flipping state, so a slow/failed/offline
// request made the toggle appear dead. localStorage is the source of truth
// on this device; the encrypted prefs copy is only a background mirror.
export const PRIVACY_STORAGE_KEY = 'fv-privacy';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/** null = never set on this device (caller may adopt the synced prefs value once). */
export function loadPrivacyMode(storage: StorageLike = localStorage): boolean | null {
  try {
    const v = storage.getItem(PRIVACY_STORAGE_KEY);
    return v === null ? null : v === '1';
  } catch { return null; }
}

export function storePrivacyMode(on: boolean, storage: StorageLike = localStorage) {
  try { storage.setItem(PRIVACY_STORAGE_KEY, on ? '1' : '0'); } catch { /* private mode etc. */ }
  privacyListeners.forEach((fn) => fn());
}

// Reactive read for components outside the shell (e.g. site-icon
// badges must stop third-party requests the moment privacy turns on).
const privacyListeners = new Set<() => void>();
export function subscribePrivacyMode(fn: () => void): () => void {
  privacyListeners.add(fn);
  return () => { privacyListeners.delete(fn); };
}
/** Snapshot for useSyncExternalStore: unset counts as off. */
export function privacyModeSnapshot(): boolean {
  return loadPrivacyMode() ?? false;
}
