// Core feature-module gate: every module entry point in the vault
// UI renders through useFeature / <FeatureGate>. Reads
// user.enabledFeatures + user.featureDisplay (merged into the user
// payload by the hosted API; demo/community use the core whitelist,
// pro is fail-closed until permissions load):
//   enabled          -> render children
//   locked + 'hide'  -> render nothing (entry, shortcut, route gone)
//   locked + 'lock'  -> locked entry; click jumps to
//                       /billing?highlight=<upgradePlan>
// `bypass` keeps manage/disable paths reachable for features the
// user already set up before a downgrade (data never trapped).
import { useCallback, type ReactNode } from 'react';
import { ChevronRight, Lock } from 'lucide-react';
import { useVault } from '../stores/vault.js';
import { api } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import {
  featureState, pickUpgradePlan, billingHighlightUrl,
  type FeatureKey, type FeatureState,
} from './featureModules.js';

export * from './featureModules.js';

export interface UseFeature extends FeatureState {
  upgradePlan: string;
  upgradeUrl: string;
  goUpgrade: () => Promise<void>;
}

export function useFeature(key: FeatureKey): UseFeature {
  const user = useVault((s) => s.user);
  const plans = useVault((s) => s.plans);
  const state = featureState(user as any, key);
  const upgradePlan = pickUpgradePlan(plans as any, key, user?.plan);
  const goUpgrade = useCallback(async () => {
    let target = upgradePlan;
    try {
      const d = await api('/billing/overview');
      if (Array.isArray(d?.plans))
        target = pickUpgradePlan(d.plans, key, user?.plan);
    } catch { /* keep the seed-based guess */ }
    navigate(billingHighlightUrl(target));
  }, [key, upgradePlan, user?.plan]);
  return { ...state, upgradePlan,
    upgradeUrl: billingHighlightUrl(upgradePlan), goUpgrade };
}

export const useFeatureEnabled = (key: FeatureKey): boolean =>
  useFeature(key).enabled;

export function FeatureGate({ feature, bypass = false, title, locked, children }: {
  feature: FeatureKey;
  bypass?: boolean;
  title?: string;
  locked?: ReactNode | ((f: UseFeature) => ReactNode);
  children: ReactNode;
}) {
  const f = useFeature(feature);
  if (!f.known) return null;
  if (f.enabled || bypass) return <>{children}</>;
  if (f.display === 'hide') return null;
  if (locked !== undefined)
    return <>{typeof locked === 'function' ? locked(f) : locked}</>;
  const label = title ?? f.module?.name ?? feature;
  return (
    <button type="button" onClick={() => void f.goUpgrade()}
      aria-label={`${label}未开通，升级套餐解锁`}
      className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left transition hover:bg-hover/50 active:bg-hover dark:hover:bg-white/[0.04]">
      <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-hover/70 text-sub dark:bg-white/[0.08]">
        <Lock size={16} strokeWidth={1.75} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-sub">{label}</span>
        <span className="block truncate text-xs text-sub">
          当前套餐未开通 · 升级解锁</span>
      </span>
      <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
        升级</span>
      <ChevronRight size={16} strokeWidth={1.75} className="shrink-0 text-faint" />
    </button>
  );
}

/** Locked nav-row variant (sidebar shape) for lock display mode. */
export function LockedNavItem({ feature, label, className }: {
  feature: FeatureKey; label: string; className: string;
}) {
  const f = useFeature(feature);
  if (!f.known || f.enabled || f.display === 'hide') return null;
  return (
    <button type="button" className={className}
      aria-label={`${label}未开通，升级套餐解锁`}
      onClick={() => void f.goUpgrade()}>
      <Lock size={17} strokeWidth={1.75} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      <span className="shrink-0 text-xs font-medium text-primary">升级</span>
    </button>
  );
}
