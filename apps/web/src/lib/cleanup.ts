// Session cleanup registry: lock/logout must drop every transient secret
// holder (clipboard auto-clear timer, temporary Blob URLs) without creating
// import cycles between the vault store and UI components.
type CleanupFn = () => void;
const cleanups = new Set<CleanupFn>();
export function registerSessionCleanup(fn: CleanupFn): () => void {
  cleanups.add(fn);
  return () => { cleanups.delete(fn); };
}
export function runSessionCleanups() {
  for (const fn of [...cleanups]) { try { fn(); } catch { /* best effort */ } }
  revokeAllBlobUrls();
}
const blobUrls = new Set<string>();
export function trackBlobUrl(url: string): string {
  blobUrls.add(url);
  return url;
}
export function revokeBlobUrl(url: string) {
  blobUrls.delete(url);
  try { URL.revokeObjectURL(url); } catch { /* already gone */ }
}
export function revokeAllBlobUrls() {
  for (const url of [...blobUrls]) revokeBlobUrl(url);
}
