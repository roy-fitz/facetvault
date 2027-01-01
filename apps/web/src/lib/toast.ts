// Toast channel (UI -> shell) without import cycles. Kept in its own tiny
// module so the app shell can register/render toasts without statically
// pulling components/shared.tsx (vault-only UI) into the first-screen bundle.
let toastFn: ((msg: string) => void) | null = null;
export function setToast(fn: (msg: string) => void) { toastFn = fn; }
export const toast = (msg: string) => toastFn?.(msg);
