import type {
  AccountPayload, AssetPayload, IdentityPayload, UserPrefsPayload,
} from '@facetvault/shared';
import { defaultPrefs, sanitizeAssetDefaultFields, withAssetTypeDefaults } from '@facetvault/shared';
import { normalizeShortcuts } from './shortcuts.js';
import { mergeWebPrefs, type WebPrefs } from './webPrefs.js';

/** Native (lossless) backup shape. `prefs` is new; old backups only carry
 *  `statuses` — both are accepted on import. */
export interface NativeBackupData {
  accounts: (AccountPayload & { id: string })[];
  identities: (IdentityPayload & { id: string })[];
  links: { identityId: string; accountId: string }[];
  assets: (AssetPayload & { id: string; ownerType: 'account' | 'identity'; ownerId: string })[];
  statuses?: UserPrefsPayload['statuses'];
  prefs?: Partial<WebPrefs>;
}

export function buildNativeBackup(input: {
  accounts: NativeBackupData['accounts'];
  identities: NativeBackupData['identities'];
  links: NativeBackupData['links'];
  assets: NativeBackupData['assets'];
  prefs: WebPrefs;
}) {
  return {
    format: 'facetvault-native-v1',
    exportedAt: new Date().toISOString(),
    encrypted: false,
    data: {
      accounts: input.accounts,
      identities: input.identities,
      links: input.links,
      assets: input.assets,
      // Full prefs (custom statuses, asset types, icon source, …) so a
      // disaster restore is complete; `statuses` kept for old importers.
      prefs: input.prefs,
      statuses: input.prefs.statuses,
    } satisfies NativeBackupData,
  };
}

/** Merge backup prefs over current prefs. Backup wins for fields it carries;
 *  fields absent from an old backup keep current values. Returns null when
 *  the backup carries no prefs/statuses at all (nothing to restore). */
export function mergeBackupPrefs(
  current: WebPrefs,
  data: Pick<NativeBackupData, 'prefs' | 'statuses'>,
): WebPrefs | null {
  const incoming: Partial<WebPrefs> = { ...(data.prefs ?? {}) };
  if (!incoming.statuses && Array.isArray(data.statuses) && data.statuses.length)
    incoming.statuses = data.statuses;
  if (!Object.keys(incoming).length) return null;
  const merged: WebPrefs = { ...mergeWebPrefs(current), ...incoming, schemaVersion: 1 };
  // Old backups lack fetchSiteIcons (or carry a malformed value):
  // keep the current setting instead of silently flipping it.
  if (typeof incoming.fetchSiteIcons !== 'boolean')
    merged.fetchSiteIcons = mergeWebPrefs(current).fetchSiteIcons;
  // Guard against malformed arrays wiping good local config.
  if (!Array.isArray(merged.statuses) || !merged.statuses.length) merged.statuses = current.statuses;
  if (!Array.isArray(merged.assetTypes) || !merged.assetTypes.length)
    merged.assetTypes = current.assetTypes ?? defaultPrefs().assetTypes;
  // Default-field templates: a backup type whose defaultFields is missing
  // (old backup) or malformed must not wipe a locally customized template
  // for the same type id; otherwise preset ids backfill their template.
  // An explicit array (even []) in the backup is user intent and wins.
  if (Array.isArray(merged.assetTypes)) {
    const currentById = new Map((current.assetTypes ?? []).map((t) => [t.id, t]));
    merged.assetTypes = withAssetTypeDefaults(merged.assetTypes.map((t: any) => {
      if (!t || typeof t !== 'object') return t;
      if (sanitizeAssetDefaultFields(t.defaultFields)) return t;
      const local = currentById.get(t.id);
      const localFields = local ? sanitizeAssetDefaultFields(local.defaultFields) : undefined;
      return localFields ? { ...t, defaultFields: localFields } : t;
    }).filter((t: any) => t && typeof t === 'object' && typeof t.id === 'string'));
  }
  // Group icons ride along in full prefs; a malformed value must not wipe
  // the locally configured ones.
  // Shortcuts: absent in old backups -> keep current; present -> merged
  // over defaults so a partial/malformed set can never break key handling.
  merged.shortcuts = normalizeShortcuts(
    incoming.shortcuts !== undefined ? incoming.shortcuts : current.shortcuts);
  if (merged.serviceIcons !== undefined
    && (typeof merged.serviceIcons !== 'object' || merged.serviceIcons === null
      || Array.isArray(merged.serviceIcons)))
    merged.serviceIcons = current.serviceIcons;
  return merged;
}

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
/** Exact-content identity for an account: same service+login+password+url+2FA
 *  is the same record (re-import / retry), while a same-login account with a
 *  different password is a distinct record and must not be skipped. */
export function accountContentKey(a: Partial<AccountPayload>): string {
  return [norm(a.serviceKey || a.service), norm(a.account || a.username),
    a.password ?? '', norm(a.url), norm(a.totpSecret)].join('|');
}
export function identityContentKey(i: Partial<IdentityPayload>): string {
  return [norm(i.name), norm(i.notes), (i.tags ?? []).map(norm).sort().join(',')].join('|');
}
export function assetContentKey(ownerKey: string, a: Partial<AssetPayload>): string {
  return [ownerKey, norm(a.name), norm(a.category), a.value ?? ''].join('|');
}

export interface ExistingVault {
  accounts: { id: string; payload: AccountPayload }[];
  identities: { id: string; payload: IdentityPayload }[];
  assets: { id: string; ownerType: 'account' | 'identity'; ownerId: string; payload: AssetPayload }[];
  links: { identityId: string; accountId: string }[];
}

export interface NativeImportPlan {
  identitiesToCreate: NativeBackupData['identities'];
  /** backup identity id -> existing identity id (already present) */
  identityMatches: Map<string, string>;
  accountsToCreate: NativeBackupData['accounts'];
  /** backup account id -> existing account id (already present) */
  accountMatches: Map<string, string>;
  assetsToCreate: NativeBackupData['assets'];
  linksToCreate: NativeBackupData['links'];
  skipped: { identities: number; accounts: number; assets: number; links: number };
  hasPrefs: boolean;
}

/** Plan a native import against the current vault: exact-content duplicates
 *  are matched (not recreated), so importing the same backup twice — or
 *  retrying after a mid-import failure — creates nothing twice. */
export function planNativeImport(
  data: NativeBackupData,
  existing: ExistingVault,
): NativeImportPlan {
  const identityMatches = new Map<string, string>();
  const identitiesToCreate: NativeBackupData['identities'] = [];
  const existingIdentities = new Map(existing.identities.map((i) => [identityContentKey(i.payload), i.id]));
  const plannedIdentities = new Map<string, string>();
  for (const idn of data.identities ?? []) {
    const key = identityContentKey(idn);
    const hit = existingIdentities.get(key) ?? plannedIdentities.get(key);
    if (hit) identityMatches.set(idn.id, hit);
    else { identitiesToCreate.push(idn); plannedIdentities.set(key, idn.id); }
  }

  const accountMatches = new Map<string, string>();
  const accountsToCreate: NativeBackupData['accounts'] = [];
  const existingAccounts = new Map(existing.accounts.map((a) => [accountContentKey(a.payload), a.id]));
  const plannedAccounts = new Map<string, string>();
  for (const acc of data.accounts ?? []) {
    const key = accountContentKey(acc);
    const hit = existingAccounts.get(key) ?? plannedAccounts.get(key);
    if (hit) accountMatches.set(acc.id, hit);
    else { accountsToCreate.push(acc); plannedAccounts.set(key, acc.id); }
  }

  // Owner key in backup-id space, resolved through matches, so an asset
  // whose owner already existed is compared against that owner's assets.
  const ownerKey = (ownerType: string, ownerId: string) =>
    `${ownerType}:${ownerType === 'account'
      ? (accountMatches.get(ownerId) ?? `new:${ownerId}`)
      : (identityMatches.get(ownerId) ?? `new:${ownerId}`)}`;
  const existingAssets = new Set(existing.assets.map((a) =>
    assetContentKey(`${a.ownerType}:${a.ownerId}`, a.payload)));
  const assetsToCreate: NativeBackupData['assets'] = [];
  const plannedAssets = new Set<string>();
  let skippedAssets = 0;
  for (const asset of data.assets ?? []) {
    const key = assetContentKey(ownerKey(asset.ownerType, asset.ownerId), asset);
    if (existingAssets.has(key) || plannedAssets.has(key)) { skippedAssets++; continue; }
    plannedAssets.add(key);
    assetsToCreate.push(asset);
  }

  const existingLinks = new Set(existing.links.map((l) => `${l.identityId}|${l.accountId}`));
  const linksToCreate: NativeBackupData['links'] = [];
  const plannedLinks = new Set<string>();
  let skippedLinks = 0;
  for (const link of data.links ?? []) {
    const identityId = identityMatches.get(link.identityId) ?? `new:${link.identityId}`;
    const accountId = accountMatches.get(link.accountId) ?? `new:${link.accountId}`;
    const key = `${identityId}|${accountId}`;
    if (existingLinks.has(key) || plannedLinks.has(key)) { skippedLinks++; continue; }
    plannedLinks.add(key);
    linksToCreate.push(link);
  }

  return {
    identitiesToCreate, identityMatches, accountsToCreate, accountMatches,
    assetsToCreate, linksToCreate,
    skipped: {
      identities: identityMatches.size, accounts: accountMatches.size,
      assets: skippedAssets, links: skippedLinks,
    },
    hasPrefs: !!(data.prefs || data.statuses?.length),
  };
}

/** Quota precheck: refuse before writing anything when the plan would exceed
 *  remaining account/identity quota. -1 / Infinity means unlimited. */
export function checkNativeQuota(
  plan: NativeImportPlan,
  remainingAccounts: number,
  remainingIdentities: number,
): string | null {
  if (plan.accountsToCreate.length > remainingAccounts)
    return `配额不足：需新增 ${plan.accountsToCreate.length} 个账号，剩余配额 ${remainingAccounts}`;
  if (plan.identitiesToCreate.length > remainingIdentities)
    return `配额不足：需新增 ${plan.identitiesToCreate.length} 个身份，剩余配额 ${remainingIdentities}`;
  return null;
}

/** .fvbackup is the native backup file extension. The payload is the
 *  same facetvault-native-v1 JSON envelope as legacy .json backups
 *  (plain or independently-encrypted), so old backups import unchanged
 *  and new .fvbackup files stay readable by older builds. */
export const FVBACKUP_EXTENSION = '.fvbackup';
export function fvbackupFileName(encrypted: boolean, date = new Date()): string {
  const stamp = date.toISOString().slice(0, 10);
  return `facetvault-backup${encrypted ? '-encrypted' : ''}-${stamp}${FVBACKUP_EXTENSION}`;
}
export type BackupEnvelope =
  | { kind: 'encrypted'; text: string }
  | { kind: 'plain-native'; data: NativeBackupData }
  | { kind: 'other' };
/** Classify a candidate backup file's text. Accepts .fvbackup and
 *  legacy .json native backups (encrypted or plain); anything else
 *  (Bitwarden JSON, CSV, …) is 'other' for the generic importers. */
export function parseBackupEnvelope(text: string): BackupEnvelope {
  let j: any;
  try { j = JSON.parse(text); } catch { return { kind: 'other' }; }
  if (!j || typeof j !== 'object') return { kind: 'other' };
  if (j.format === 'facetvault-native-v1' || j.format === 'facetvault-backup-v2') {
    if (j.encrypted) return { kind: 'encrypted', text };
    if (j.data && typeof j.data === 'object')
      return { kind: 'plain-native', data: j.data as NativeBackupData };
    return { kind: 'other' };
  }
  return { kind: 'other' };
}
export const isFvbackupFileName = (name: string) =>
  name.toLowerCase().endsWith(FVBACKUP_EXTENSION);
