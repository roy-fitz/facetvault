import { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { PWA_UPDATE_EVENT, pwaUpdateGeneration } from '../lib/pwa.js';

const DISMISSED_KEY = 'fv-pwa-update-dismissed';

/**
 * Restrained frosted-glass capsule shown when a new version is ready:
 * bottom-right on desktop, above the mobile bottom nav on phones.
 * Dismissing hides it for the rest of the session; the next release
 * (a higher generation) shows it again.
 */
export function PwaUpdateCapsule() {
  const [generation, setGeneration] = useState(() => pwaUpdateGeneration());
  const [dismissed, setDismissed] = useState(() => {
    try { return Number(sessionStorage.getItem(DISMISSED_KEY) ?? 0); } catch { return 0; }
  });

  useEffect(() => {
    const onUpdate = (e: Event) => {
      const gen = (e as CustomEvent<{ generation: number }>).detail?.generation;
      if (typeof gen === 'number') setGeneration(gen);
    };
    addEventListener(PWA_UPDATE_EVENT, onUpdate);
    return () => removeEventListener(PWA_UPDATE_EVENT, onUpdate);
  }, []);

  if (!generation || generation <= dismissed) return null;

  const dismiss = () => {
    setDismissed(generation);
    try { sessionStorage.setItem(DISMISSED_KEY, String(generation)); } catch { /* ignore */ }
  };

  return (
    <div role="status"
      className="fv-capsule fv-glass fv-shadow-modal fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-4 z-[70] flex items-center gap-2.5 rounded-full border border-hairline py-1 pl-3.5 pr-1 text-sm md:bottom-6">
      <Sparkles size={15} strokeWidth={1.75} className="shrink-0 text-primary" />
      <span className="font-medium">发现新版本</span>
      <button type="button"
        className="inline-flex min-h-11 items-center rounded-full bg-primary-solid px-3 text-[13px] font-medium text-white transition duration-150 hover:opacity-90 active:scale-[0.98] md:min-h-8"
        onClick={() => location.reload()}>
        立即刷新
      </button>
      <button type="button" aria-label="关闭新版本提示" title="关闭"
        className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"
        onClick={dismiss}>
        <X size={14} strokeWidth={1.75} />
      </button>
    </div>
  );
}
