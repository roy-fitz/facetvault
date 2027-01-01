// Pure feature-module logic shared by the core gate component
// (modules/featureGate.tsx) and pro plan/billing/admin surfaces.
// Registry data lives in @facetvault/features (16 modules, 4
// groups); this file only normalizes payloads and derives
// display/upgrade decisions, unit-testable without React. Pro is
// fail-closed: no enabledFeatures array = not yet known, render
// nothing. Community/demo enable their built-in core whitelist.
import {
  FEATURE_MODULES, FEATURE_KEYS, DEFAULT_PLAN_FEATURES, isFeatureKey,
  COMMUNITY_FEATURE_KEYS, featureModule,
  type FeatureKey, type FeatureGroup, type FeatureModule,
} from '@facetvault/features';

export type { FeatureKey, FeatureGroup, FeatureModule };
/** Registry module with its key narrowed to the FeatureKey union. */
export type FeatureModuleInfo = Omit<FeatureModule, 'key'> & { key: FeatureKey };
export { FEATURE_MODULES, FEATURE_KEYS, DEFAULT_PLAN_FEATURES, featureModule };

export type LockedFeatureDisplay = 'hide' | 'lock';

/** Feature fields merged into the user payload by the hosted API;
 *  absent in core editions (whitelist applies there). */
export interface FeatureUser {
  role?: string | null;
  plan?: string | null;
  enabledFeatures?: unknown;
  featureDisplay?: unknown;
  /** Generic alias of the pro upgrade-page master switch. */
  upgradeEntryEnabled?: unknown;
}

export const FEATURE_GROUPS: { key: FeatureGroup; label: string }[] = [
  { key: 'security', label: '安全防护' },
  { key: 'productivity', label: '效率工具' },
  { key: 'collaboration', label: '协作分享' },
  { key: 'service', label: '服务支持' },
];
export const featureGroupLabel = (group: FeatureGroup): string =>
  FEATURE_GROUPS.find((g) => g.key === group)?.label ?? group;

/** Registry-ordered modules per group (admin permission card). */
export function groupedFeatureModules(): {
  key: FeatureGroup; label: string; modules: FeatureModuleInfo[];
}[] {
  return FEATURE_GROUPS.map((g) => ({
    ...g,
    modules: FEATURE_MODULES.filter((m) => m.group === g.key)
      .map((m) => m as FeatureModuleInfo),
  }));
}

/** Null-safe enabled-feature list: null when the payload carries no
 *  array at all (unknown — caller picks a fallback), otherwise the
 *  valid keys deduped in registry order. An explicit [] is respected
 *  (admin turned everything off), unknown keys are dropped. */
export function normalizeEnabledFeatures(raw: unknown): FeatureKey[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  for (const v of raw) if (isFeatureKey(v)) seen.add(v);
  return FEATURE_KEYS.filter((k) => seen.has(k));
}

/** Enabled set for a plan payload: explicit list wins, a missing
 *  list falls back to the registry seed (free seed for custom plans),
 *  mirroring the API's attachFeatures. */
export function planEnabledFeatures(
  plan: { id: string; enabledFeatures?: unknown },
): FeatureKey[] {
  return normalizeEnabledFeatures(plan.enabledFeatures)
    ?? [...(DEFAULT_PLAN_FEATURES[plan.id] ?? DEFAULT_PLAN_FEATURES.free)];
}

export const normalizeLockedDisplay = (raw: unknown): LockedFeatureDisplay =>
  raw === 'lock' ? 'lock' : 'hide';

export interface FeatureState {
  key: FeatureKey;
  module: FeatureModule | undefined;
  enabled: boolean;
  /** False while pro permissions are unloaded (no enabledFeatures
   *  array): fail-closed, the gate renders nothing at all. */
  known: boolean;
  display: LockedFeatureDisplay;
}

export function featureState(
  user: FeatureUser | null | undefined, key: FeatureKey,
  edition?: string,
): FeatureState {
  const display = normalizeLockedDisplay(user?.featureDisplay);
  const base = { key, module: featureModule(key), display };
  const ed = edition ?? (typeof __FV_EDITION__ !== 'undefined'
    ? __FV_EDITION__ : 'pro');
  // No plan gating outside pro: built-in core whitelist only.
  if (ed !== 'pro')
    return { ...base, known: true,
      enabled: COMMUNITY_FEATURE_KEYS.includes(key) };
  // No admin exemption: personal vault features follow the plan +
  // per-user overrides exactly like any other account.
  const enabled = normalizeEnabledFeatures(user?.enabledFeatures);
  if (enabled === null) return { ...base, enabled: false, known: false };
  return { ...base, enabled: enabled.includes(key), known: true };
}

/** Toggle one module, keeping registry order. */
export function toggleFeature(
  list: readonly FeatureKey[], key: FeatureKey, on: boolean,
): FeatureKey[] {
  const seen = new Set<string>(list);
  if (on) seen.add(key); else seen.delete(key);
  return FEATURE_KEYS.filter((k) => seen.has(k));
}

/** Switch a whole group on/off, keeping registry order. */
export function setGroupFeatures(
  list: readonly FeatureKey[], group: FeatureGroup, on: boolean,
): FeatureKey[] {
  const seen = new Set<string>(list);
  for (const m of FEATURE_MODULES)
    if (m.group === group) { if (on) seen.add(m.key); else seen.delete(m.key); }
  return FEATURE_KEYS.filter((k) => seen.has(k));
}

/** First plan (in list order, skipping the current one) that includes
 *  the feature. Plans without an explicit list use their seed set, so
 *  this also works off the shell's bare plan definitions. */
export function pickUpgradePlan(
  plans: readonly { id: string; enabledFeatures?: unknown }[] | null | undefined,
  key: FeatureKey,
  currentPlanId?: string | null,
): string {
  for (const plan of plans ?? []) {
    if (plan.id === currentPlanId) continue;
    if (planEnabledFeatures(plan).includes(key)) return plan.id;
  }
  for (const id of ['pro', 'enterprise', 'free']) {
    if (id === currentPlanId) continue;
    if ((DEFAULT_PLAN_FEATURES[id] ?? []).includes(key)) return id;
  }
  return currentPlanId === 'pro' ? 'enterprise' : 'pro';
}

export const billingHighlightUrl = (planId: string): string =>
  `/billing?highlight=${encodeURIComponent(planId)}`;

/** Plan id from a ?highlight= search string; null when absent or not
 *  plan-id shaped (never reflect arbitrary input into the page). */
export function parseHighlightParam(search: string): string | null {
  const v = new URLSearchParams(search).get('highlight')?.trim() ?? '';
  return /^[a-z][a-z0-9_-]{1,31}$/.test(v) ? v : null;
}
