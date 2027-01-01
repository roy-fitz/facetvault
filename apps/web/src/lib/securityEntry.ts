// Security-center entry decoupling: the entry (sidebar / bottom bar /
// route / command palette) shows when ANY of security_audit,
// breach_check or expiry_reminders is enabled; each block inside the
// page is gated on its own feature. When none is enabled, a lock-mode
// feature still surfaces the upgrade entry (first lock-mode feature
// in registry order wins); hide-mode everywhere removes the entry.

export interface SecurityFeatureState {
  enabled: boolean;
  known: boolean;
  display: 'hide' | 'lock';
}

export interface SecurityEntry {
  /** Render the entry at all (enabled, or a lock-mode upgrade entry). */
  visible: boolean;
  /** At least one of the three features is enabled: page is open. */
  enabled: boolean;
  /** Index into the input list of the lock-mode feature to upsell,
   *  or -1 when enabled / nothing to upsell. */
  lockedIndex: number;
}

export function securityEntry(
  features: readonly SecurityFeatureState[],
): SecurityEntry {
  const enabled = features.some((f) => f.known && f.enabled);
  if (enabled) return { visible: true, enabled: true, lockedIndex: -1 };
  const lockedIndex = features.findIndex(
    (f) => f.known && !f.enabled && f.display === 'lock');
  return { visible: lockedIndex >= 0, enabled: false, lockedIndex };
}
