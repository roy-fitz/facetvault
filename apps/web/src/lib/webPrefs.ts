// Web-layer prefs extension. The shared UserPrefsPayload lives in
// @facetvault/shared; fields that only the web UI consumes are layered
// on here so the encrypted prefs blob stays one object.
import { defaultPrefs, type UserPrefsPayload } from '@facetvault/shared';
import type { IconSourcePref } from './services.js';

export interface WebPrefs extends UserPrefsPayload {
  /** Load site icons from a third-party icon service. Default true;
   *  turning it off (or privacy mode) means zero icon requests and
   *  local initial-letter badges instead. */
  fetchSiteIcons?: boolean;
  /** Refresh keeps the vault unlocked in this tab (session_persist
   *  module). Default off; user opt-in in Settings -> Security. */
  sessionPersist?: boolean;
}

/** Fresh-install prefs: site icons load by default. */
export const defaultWebPrefs = (): WebPrefs => ({
  ...defaultPrefs(), fetchSiteIcons: true,
});

/** Merge a decrypted (possibly old) prefs blob over defaults.
 *  Old blobs predate fetchSiteIcons: derive it from the legacy
 *  iconSource toggle so an explicit past choice survives — the old
 *  switch wrote 'builtin' for off and a provider for on. A blob with
 *  no iconSource at all gets the new default (true). */
export function mergeWebPrefs(raw: Partial<WebPrefs> | null | undefined): WebPrefs {
  const merged: WebPrefs = { ...defaultWebPrefs(), ...(raw ?? {}) };
  if (typeof raw?.fetchSiteIcons !== 'boolean') {
    merged.fetchSiteIcons = raw?.iconSource === undefined
      ? true
      : raw.iconSource !== 'builtin';
  }
  return merged;
}

/** Effective on/off for third-party site-icon requests. */
export function siteIconsEnabled(
  prefs: Pick<WebPrefs, 'fetchSiteIcons' | 'iconSource'>,
  privacyOn: boolean,
): boolean {
  if (privacyOn) return false;
  if (typeof prefs.fetchSiteIcons === 'boolean') return prefs.fetchSiteIcons;
  return prefs.iconSource === undefined || prefs.iconSource !== 'builtin';
}

/** Icon source to actually request from: 'builtin' (= no request,
 *  initial letter) when disabled or in privacy mode; otherwise the
 *  user's chosen provider, defaulting to Google when the legacy
 *  source still says 'builtin' but fetching is on. */
export function effectiveIconSource(
  prefs: Pick<WebPrefs, 'fetchSiteIcons' | 'iconSource' | 'iconCustomTemplate'>,
  privacyOn: boolean,
): IconSourcePref {
  if (!siteIconsEnabled(prefs, privacyOn)) return 'builtin';
  const source = prefs.iconSource;
  return source && source !== 'builtin' ? source : 'google';
}
