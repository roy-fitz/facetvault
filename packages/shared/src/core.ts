// Zod-free core: types, constants and pure helpers shared by web + api.
// The web bundle aliases @facetvault/shared to this module so zod (only
// needed for api request validation, see ./index.ts) stays out of it.

export const ErrorCodes = {
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  ORPHAN_ASSET_NEEDS_OWNER: 'ORPHAN_ASSET_NEEDS_OWNER',
  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  VALIDATION: 'VALIDATION',
  RATE_LIMITED: 'RATE_LIMITED',
  TURNSTILE_FAILED: 'TURNSTILE_FAILED',
  REGISTRATION_CLOSED: 'REGISTRATION_CLOSED',
  EMAIL_DOMAIN_NOT_ALLOWED: 'EMAIL_DOMAIN_NOT_ALLOWED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  INVALID_TOKEN: 'INVALID_TOKEN',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  MAINTENANCE: 'MAINTENANCE',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
} as const;
export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

export interface PasswordHistoryEntry { password: string; changedAt: number }
/** Manual service-icon override (encrypted payload only, optional).
 *  kind 'auto' (or absent) = preset/favicon/letter fallback chain;
 *  'preset' = built-in brand preset by standard name (preset field);
 *  'lucide' = curated Lucide icon name (icon field) on a soft colour (color, #RRGGBB);
 *  'custom' = user-uploaded icon rasterised locally to a <=20KB image
 *    data URL (dataUrl field; never raw SVG markup);
 *  'domain' = fetch favicon for an explicit domain (domain field) via the
 *    user's icon-source preference. */
export interface IconOverride {
  kind: 'auto' | 'preset' | 'lucide' | 'custom' | 'domain';
  preset?: string; icon?: string; color?: string;
  dataUrl?: string; domain?: string;
}
export interface AccountPayload {
  schemaVersion: 1; service: string; serviceKey: string; url: string; account: string;
  password: string; platformId: string; username: string; totpSecret: string;
  totpRecoveryCodes: string; recoveryEmail: string; statusId: string; notes: string;
  // 2.0 optional fields — old ciphertexts lack them; defaults applied on decrypt.
  pinned?: boolean; passwordHistory?: PasswordHistoryEntry[]; customFields?: AssetCustomField[];
  recoveryCodesUsed?: string[]; // codes marked used in detail view (encrypted payload only)
  iconOverride?: IconOverride; // manual icon choice; absent = auto
  expiresAt?: number | null; remindDaysBefore?: number; // expiry_reminders
}
export interface IdentityPayload {
  schemaVersion: 1; name: string; color: string; icon: string; tags: string[]; notes: string;
}
export interface AssetCustomField { key: string; value: string; sensitive: boolean }
export interface AssetPayload {
  schemaVersion: 1; name: string; category: string; value: string; url: string;
  status: string; notes: string; customFields: AssetCustomField[];
  expiresAt?: number | null; // 2.0 optional, epoch ms
  remindDaysBefore?: number; // expiry_reminders: 7/14/30
}
export interface StatusOption { id: string; label: string; color: string; isPreset: boolean }
export type AssetTypeScope = 'account' | 'identity' | 'general';
/** One row of an asset type's default-field template. When a NEW asset is
 *  created (or its type switched before saving), these keys are pre-filled
 *  as empty custom fields so the user only types values. Stored inside the
 *  encrypted prefs payload only (zero-knowledge); old prefs lack it. */
export interface AssetDefaultField { key: string; sensitive: boolean }
export interface AssetTypeOption {
  id: string; label: string; scope: AssetTypeScope;
  icon: string; color: string; isPreset: boolean;
  /** Optional: old prefs ciphertexts lack it. Absent = backfill the preset
   *  template for preset ids on read; an explicit [] means the user cleared
   *  the template and must NOT be backfilled. */
  defaultFields?: AssetDefaultField[];
}
export type IconSource = 'duckduckgo' | 'google' | 'custom' | 'builtin';
/** Customizable keyboard shortcuts (encrypted prefs only). `key` is a
 *  normalized combo string: modifiers joined with '+' in Mod/Shift/Alt
 *  order (Mod = ⌘ on macOS, Ctrl elsewhere), e.g. 'Mod+Shift+P', '/',
 *  '?'. navigateList stores the pair 'ArrowUp/ArrowDown' (or a single
 *  recorded combo meaning 下一条, with Shift added for 上一条).
 *  Old prefs ciphertexts lack the whole field; defaults merge on read. */
export type ShortcutId =
  | 'commandPalette' | 'focusSearch' | 'togglePrivacy' | 'lockVault'
  | 'copyPassword' | 'copyUsername' | 'navigateList' | 'showHelp';
export interface ShortcutPref { enabled: boolean; key: string }
export interface ShortcutsPrefs {
  enabled: boolean;
  items: Record<ShortcutId, ShortcutPref>;
}
export const SHORTCUT_IDS: ShortcutId[] = [
  'commandPalette', 'focusSearch', 'togglePrivacy', 'lockVault',
  'copyPassword', 'copyUsername', 'navigateList', 'showHelp',
];
export const defaultShortcuts = (): ShortcutsPrefs => ({
  enabled: true,
  items: {
    commandPalette: { enabled: true, key: 'Mod+K' },
    focusSearch: { enabled: true, key: '/' },
    togglePrivacy: { enabled: true, key: 'Mod+Shift+P' },
    lockVault: { enabled: true, key: 'Mod+Shift+L' },
    copyPassword: { enabled: true, key: 'Mod+Shift+C' },
    copyUsername: { enabled: true, key: 'Mod+Shift+U' },
    navigateList: { enabled: true, key: 'ArrowUp/ArrowDown' },
    showHelp: { enabled: true, key: '?' },
  },
});
export interface UserPrefsPayload {
  schemaVersion: 1; statuses: StatusOption[]; autoLockMinutes: number;
  clipboardClearSeconds: number; defaultAccountView: 'grouped' | 'flat';
  blurOnWindowBlur?: boolean; // optional, old ciphertexts lack it (default false)
  privacyMode?: boolean; // 防窥模式, optional (default false)
  // Optional fields below: old prefs ciphertexts lack them; defaults applied.
  iconSource?: IconSource;
  iconCustomTemplate?: string;
  assetTypes?: AssetTypeOption[];
  /** Per-service-group unified icon by serviceKey. Accounts without their
   *  own iconOverride inherit it. Encrypted with prefs; included in the
   *  lossless backup via full-prefs export. */
  serviceIcons?: Record<string, IconOverride>;
  /** Asset expiry warning lead time in days (7/15/30, default 7). Optional:
   *  old prefs ciphertexts lack it. */
  assetExpiryWarnDays?: number;
  /** Keyboard shortcut customization. Optional: old prefs lack it;
   *  normalized (merged with defaults) on read, always full afterwards. */
  shortcuts?: ShortcutsPrefs;
}
export const PRESET_ASSET_TYPES: AssetTypeOption[] = [
  { id: 'api-key', label: 'API Key / Token', scope: 'account', icon: 'KeyRound', color: '#2563EB', isPreset: true,
    defaultFields: [{ key: '服务商', sensitive: false }, { key: 'Endpoint', sensitive: false },
      { key: '权限范围', sensitive: false }, { key: 'Secret Key', sensitive: true }] },
  { id: 'subscription', label: '订阅 / 会员', scope: 'account', icon: 'Crown', color: '#D97706', isPreset: true,
    defaultFields: [{ key: '套餐名称', sensitive: false }, { key: '续费日期', sensitive: false },
      { key: '续费金额', sensitive: false }, { key: '支付方式', sensitive: false }] },
  { id: 'vps', label: '云服务器 / VPS', scope: 'account', icon: 'Server', color: '#0891B2', isPreset: true,
    defaultFields: [{ key: 'IP地址', sensitive: false }, { key: 'SSH端口', sensitive: false },
      { key: 'Root密码', sensitive: true }] },
  { id: 'domain', label: '域名', scope: 'account', icon: 'Globe', color: '#059669', isPreset: true,
    defaultFields: [{ key: '注册商', sensitive: false }, { key: 'DNS服务商', sensitive: false },
      { key: '续费日期', sensitive: false }, { key: '转移码 EPP', sensitive: true }] },
  { id: 'license', label: '授权码 / License', scope: 'account', icon: 'Ticket', color: '#7C3AED', isPreset: true,
    defaultFields: [{ key: '授权邮箱', sensitive: false }, { key: '授权范围', sensitive: false },
      { key: '到期日期', sensitive: false }] },
  { id: 'cloud-storage', label: '云存储', scope: 'account', icon: 'Cloud', color: '#0284C7', isPreset: true,
    defaultFields: [{ key: '服务商', sensitive: false }, { key: '存储空间', sensitive: false },
      { key: 'Endpoint', sensitive: false }, { key: '访问密钥', sensitive: true }] },
  { id: 'phone-sim', label: '手机号 / SIM', scope: 'identity', icon: 'Smartphone', color: '#DB2777', isPreset: true,
    defaultFields: [{ key: '运营商', sensitive: false }, { key: '归属地', sensitive: false },
      { key: 'PUK码', sensitive: true }] },
  { id: 'bank-card', label: '银行卡 / 信用卡', scope: 'identity', icon: 'CreditCard', color: '#B45309', isPreset: true,
    defaultFields: [{ key: '持卡人', sensitive: false }, { key: '有效期', sensitive: false },
      { key: '安全码 CVV', sensitive: true }] },
  { id: 'e-wallet', label: '电子钱包 / 加密货币', scope: 'identity', icon: 'Wallet', color: '#EA580C', isPreset: true,
    defaultFields: [{ key: '钱包地址', sensitive: false }, { key: '网络 / 链', sensitive: false },
      { key: '助记词', sensitive: true }, { key: '私钥', sensitive: true }] },
  { id: 'id-document', label: '证件 / 护照', scope: 'identity', icon: 'IdCard', color: '#4F46E5', isPreset: true,
    defaultFields: [{ key: '证件号码', sensitive: true }, { key: '签发日期', sensitive: false },
      { key: '到期日期', sensitive: false }, { key: '签发地', sensitive: false }] },
  { id: 'device', label: '实体设备', scope: 'identity', icon: 'MonitorSmartphone', color: '#475569', isPreset: true,
    defaultFields: [{ key: '品牌型号', sensitive: false }, { key: '序列号', sensitive: false },
      { key: 'IMEI', sensitive: true }, { key: '购买日期', sensitive: false },
      { key: '保修到期', sensitive: false }] },
  { id: 'address', label: '地址 / 邮编', scope: 'identity', icon: 'MapPin', color: '#DC2626', isPreset: true,
    defaultFields: [{ key: '收件人', sensitive: false }, { key: '详细地址', sensitive: false },
      { key: '邮编', sensitive: false }, { key: '联系电话', sensitive: false }] },
  { id: 'other', label: '其他', scope: 'general', icon: 'Package', color: '#71717A', isPreset: true,
    defaultFields: [{ key: '参考编号', sensitive: false }] },
];
/** Clean a stored defaultFields value. Returns undefined when the value is
 *  not an array at all (missing / malformed — caller decides backfill vs
 *  keep-current); an array (even empty) is user intent and is cleaned
 *  entry-wise: blank/duplicate keys dropped, sensitive coerced to boolean. */
export function sanitizeAssetDefaultFields(v: unknown): AssetDefaultField[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const seen = new Set<string>(); const out: AssetDefaultField[] = [];
  for (const item of v.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const key = typeof (item as any).key === 'string' ? (item as any).key.trim().slice(0, 64) : '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, sensitive: !!(item as any).sensitive });
  }
  return out;
}
/** Backfill preset default-field templates into a stored type list.
 *  Only types whose defaultFields is absent/malformed AND whose id is a
 *  preset id gain the preset template; a user-edited template (including
 *  an explicit empty list) is never overwritten. Unknown/custom ids with
 *  no template get []. Always returns fresh objects. */
export function withAssetTypeDefaults(
  types: AssetTypeOption[] | undefined,
): AssetTypeOption[] {
  const list = types?.length ? types : PRESET_ASSET_TYPES;
  return list.map((t) => {
    const clean = sanitizeAssetDefaultFields(t.defaultFields);
    if (clean) return { ...t, defaultFields: clean };
    const preset = PRESET_ASSET_TYPES.find((x) => x.id === t.id);
    return { ...t, defaultFields: preset ? preset.defaultFields!.map((f) => ({ ...f })) : [] };
  });
}
/** Apply a type's default-field template to a NEW asset's custom fields.
 *  Rows brought in by the previous type's template that are still empty are
 *  removed; anything the user filled in or added manually is kept verbatim.
 *  Template keys already present (any value) are never duplicated or
 *  overwritten. Returns the new fields plus the keys this call appended
 *  (pass them back as prevTemplateKeys on the next type switch). */
export function applyAssetDefaultFields(
  fields: AssetCustomField[], prevTemplateKeys: readonly string[],
  next: AssetTypeOption | undefined,
): { fields: AssetCustomField[]; templateKeys: string[] } {
  const prev = new Set(prevTemplateKeys);
  const kept = fields.filter((f) => !(prev.has(f.key.trim()) && !f.value.trim()));
  const existing = new Set(kept.map((f) => f.key.trim()).filter(Boolean));
  const templateKeys: string[] = [];
  const additions: AssetCustomField[] = [];
  for (const df of sanitizeAssetDefaultFields(next?.defaultFields) ?? []) {
    if (existing.has(df.key)) continue;
    existing.add(df.key); templateKeys.push(df.key);
    additions.push({ key: df.key, value: '', sensitive: df.sensitive });
  }
  return { fields: [...kept, ...additions], templateKeys };
}
/** Legacy free-text categories (pre asset-type presets) -> preset type id. */
export const LEGACY_ASSET_CATEGORY_MAP: Record<string, string> = {
  '项目': 'other', '域名': 'domain', '服务器': 'vps', '手机号': 'phone-sim',
  '银行卡': 'bank-card', '钱包': 'e-wallet', '设备': 'device', '其他': 'other',
};
/** Resolve an asset's stored category (type id, legacy label, or deleted type)
 *  to a current type option. Unknown/deleted types fall back to 其他 so no
 *  asset data is ever lost when a type is removed. */
export function resolveAssetType(
  category: string, types: AssetTypeOption[] | undefined,
): AssetTypeOption {
  const list = withAssetTypeDefaults(types);
  const byId = list.find((t) => t.id === category);
  if (byId) return byId;
  const legacyId = LEGACY_ASSET_CATEGORY_MAP[category];
  if (legacyId) {
    const t = list.find((x) => x.id === legacyId);
    if (t) return t;
  }
  const byLabel = list.find((t) => t.label === category);
  if (byLabel) return byLabel;
  return list.find((t) => t.id === 'other') ?? PRESET_ASSET_TYPES[PRESET_ASSET_TYPES.length - 1];
}
export const PRESET_STATUSES: StatusOption[] = [
  { id: 'active', label: '正常', color: '#10B981', isPreset: true },
  { id: 'restricted', label: '风控/受限', color: '#F59E0B', isPreset: true },
  { id: 'banned', label: '封禁', color: '#EF4444', isPreset: true },
  { id: 'pending', label: '待激活', color: '#0EA5E9', isPreset: true },
  { id: 'deprecated', label: '弃用', color: '#71717A', isPreset: true },
];
export const defaultPrefs = (): UserPrefsPayload => ({
  schemaVersion: 1, statuses: PRESET_STATUSES, autoLockMinutes: 15,
  clipboardClearSeconds: 30, defaultAccountView: 'grouped', blurOnWindowBlur: false,
  iconSource: 'builtin', iconCustomTemplate: '', assetTypes: PRESET_ASSET_TYPES,
  assetExpiryWarnDays: 7, shortcuts: defaultShortcuts(),
});

export type PlanKey = 'free' | 'pro' | 'enterprise';
export interface PlanQuota { maxAccounts: number; maxIdentities: number; maxAssets: number }
export type PlanQuotaTemplates = Record<PlanKey, PlanQuota>;
/** Default plan quota templates (-1 = unlimited). Admin-editable in system
 *  settings; these are the fallbacks when no template is stored. */
export const DEFAULT_PLAN_QUOTAS: PlanQuotaTemplates = {
  free: { maxAccounts: 100, maxIdentities: 2, maxAssets: 200 },
  pro: { maxAccounts: 2000, maxIdentities: 20, maxAssets: -1 },
  enterprise: { maxAccounts: -1, maxIdentities: -1, maxAssets: -1 },
};
export const PLAN_LABELS: Record<PlanKey, string> = {
  free: '免费版', pro: '专业版', enterprise: '企业版',
};
/** Admin-defined plan (system_settings 'plans'). id is the stable key stored
 *  on users.plan / invite_links.grant_plan; 'free' always exists and can
 *  never be deleted (expiry downgrade + new-user default + delete fallback).
 *  Quotas are templates applied when a plan is assigned — editing a plan
 *  never rewrites existing users' quota numbers. -1 = unlimited. */
export interface PlanDefinition extends PlanQuota {
  id: string; name: string; color: string;
  defaultCanExport: boolean; defaultForce2fa: boolean;
  /** Default validity when the plan is assigned (days from assignment,
   *  ending 23:59). null/absent = permanent. Old stored plans lack it. */
  defaultDurationDays?: number | null;
  /** Optional human description shown in plan management. Absent = ''. */
  description?: string;
  // --- Billing presentation (stage 1-4). All optional: plans stored
  // before these fields existed sanitize to the defaults noted here. ---
  /** Display price, free text (e.g. '¥30'). Absent = ''. */
  priceText?: string;
  /** Billing cycle label, free text (e.g. '月付' / '/年'). Absent = ''. */
  billingCycleLabel?: string;
  /** External purchase link; empty or http(s) only. Absent = ''. */
  purchaseUrl?: string;
  /** Feature bullet list for the pricing page. Absent = []. */
  features?: string[];
  /** Shown on the public pricing/billing page. Absent = true. */
  isPublic?: boolean;
  /** Highlighted as recommended. Absent = false. */
  isRecommended?: boolean;
}
/** Non-sensitive subset served to regular users (settings badge). */
export type PublicPlanDefinition = Omit<PlanDefinition, 'defaultCanExport' | 'defaultForce2fa'>;
export const DEFAULT_PLANS: PlanDefinition[] = [
  { id: 'free', name: '免费版', color: '#86868b', ...DEFAULT_PLAN_QUOTAS.free,
    defaultCanExport: true, defaultForce2fa: false, defaultDurationDays: null,
    description: '适合个人轻量使用，核心密码库功能完整可用。',
    priceText: '免费', billingCycleLabel: '永久免费', purchaseUrl: '',
    features: ['100 个账号 · 2 个身份 · 200 项资产', '零知识加密与多端同步', '导入导出与回收站'],
    isPublic: true, isRecommended: false },
  { id: 'pro', name: '专业版', color: '#0071e3', ...DEFAULT_PLAN_QUOTAS.pro,
    defaultCanExport: true, defaultForce2fa: false, defaultDurationDays: null,
    description: '适合账号与身份较多的重度用户，配额大幅提升。',
    priceText: '示例价 ¥30', billingCycleLabel: '/年', purchaseUrl: '',
    features: ['2000 个账号 · 20 个身份 · 资产不限', '双重验证与高级安全解锁', '阅后即焚分享与优先支持'],
    isPublic: true, isRecommended: true },
  { id: 'enterprise', name: '企业版', color: '#af52de', ...DEFAULT_PLAN_QUOTAS.enterprise,
    defaultCanExport: true, defaultForce2fa: true, defaultDurationDays: null,
    description: '适合团队与机构，配额不限并强制双重验证。',
    priceText: '示例价 ¥99', billingCycleLabel: '/年', purchaseUrl: '',
    features: ['账号、身份与资产全部不限', '强制 2FA 与审计日志', '专属支持与定制配额'],
    isPublic: true, isRecommended: false },
];
export const PLAN_ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;
export function publicPlan(p: PlanDefinition): PublicPlanDefinition {
  const { defaultCanExport: _e, defaultForce2fa: _f, ...pub } = p;
  return pub;
}
/** Resolve a plan id against a (possibly partial/legacy) plan list for
 *  display: exact match, else the built-in default for legacy keys, else a
 *  neutral badge carrying the raw id so nothing renders blank. */
export function resolvePlan(
  plans: readonly (PlanDefinition | PublicPlanDefinition)[] | undefined, id: string,
): PublicPlanDefinition {
  const hit = plans?.find((p) => p.id === id);
  if (hit) return publicPlan(hit as PlanDefinition);
  const dflt = DEFAULT_PLANS.find((p) => p.id === id);
  if (dflt) return publicPlan(dflt);
  return { id, name: id, color: '#86868b', maxAccounts: -1, maxIdentities: -1, maxAssets: -1,
    priceText: '', billingCycleLabel: '', purchaseUrl: '', features: [],
    isPublic: false, isRecommended: false };
}
/** RBAC tiers, ascending: user < support < ops_admin < super_admin.
 *  'admin' is the pre-0008 legacy value, kept in the union only so the
 *  not-yet-adapted web bundle still typechecks; the API no longer
 *  emits it (migration 0008 renamed stored rows to 'super_admin'). */
export type UserRole = 'super_admin' | 'ops_admin' | 'support' | 'user' | 'admin';
export type UserStatus = 'pending' | 'active' | 'frozen';
export interface PublicUser {
  id: string; email: string; username?: string | null; avatar?: string | null;
  role: UserRole; status: string; plan: string;
  planExpiresAt: number | null; maxAccounts: number; maxIdentities: number; maxAssets: number;
  canExport: boolean; trashRetentionDays: number;
  /** Paid plan past planExpiresAt -> effective quotas fall back to the free
   *  template. Existing over-quota data is never deleted/hidden; only
   *  create/restore is gated. */
  planExpired?: boolean; effectiveMaxAccounts?: number; effectiveMaxIdentities?: number;
  effectiveMaxAssets?: number;
}
/** Non-sensitive system notification (admin changes / plan lifecycle).
 *  Never carries vault ciphertext or plaintext. */
export interface NotificationItem {
  id: string; type: string; title: string; body: string;
  readAt: number | null; createdAt: number;
  /** notice = bell + toast; announcement = bell + dismissible top banner. */
  kind?: 'notice' | 'announcement';
  level?: 'normal' | 'warning' | null;
}
export type AuditAction = 'login' | 'change_password' | 'export_plaintext';
export interface AuditLogEntry {
  id: string; action: string; ipAddress: string | null;
  userAgent: string | null; createdAt: number;
}
export interface CipherRecord {
  id: string; encryptedBlob: string; iv: string; version: number; revision: number;
  deletedAt: number | null; purgeAt: number | null; createdAt: number; updatedAt: number;
}
export interface AssetRecord extends CipherRecord {
  ownerType: 'account' | 'identity'; ownerId: string; deletedWithOwner: boolean;
}
export interface LinkRecord { identityId: string; accountId: string; revision: number; createdAt: number }
export interface Tombstone { entityType: string; entityId: string; revision: number }

export function normalizeServiceKey(service: string, url?: string): { service: string; serviceKey: string } {
  const trimmed = (service || '').trim();
  if (trimmed) {
    const key = trimmed.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '')
      .split('/')[0].replace(/\.(com|cn|net|org|io|dev|app|co)$/, '').replace(/\s+/g, '');
    return { service: trimmed, serviceKey: key || trimmed.toLowerCase() };
  }
  if (url) {
    try {
      const host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, '');
      const base = host.split('.')[0];
      return { service: base.charAt(0).toUpperCase() + base.slice(1), serviceKey: base.toLowerCase() };
    } catch { return { service: '未分类', serviceKey: 'uncategorized' }; }
  }
  return { service: '未分类', serviceKey: 'uncategorized' };
}

export function withAccountDefaults(p: AccountPayload): Required<Pick<AccountPayload,'pinned'|'passwordHistory'|'customFields'|'recoveryCodesUsed'>> & AccountPayload {
  return { ...p, pinned: p.pinned ?? false, passwordHistory: p.passwordHistory ?? [], customFields: p.customFields ?? [], recoveryCodesUsed: p.recoveryCodesUsed ?? [] };
}
export function withAssetDefaults(p: AssetPayload): AssetPayload {
  return { ...p, customFields: p.customFields ?? [], expiresAt: p.expiresAt ?? null, remindDaysBefore: p.remindDaysBefore ?? 7 };
}
export interface SessionInfo { id: string; userAgent: string | null; ipAddress: string | null; createdAt: number; expiresAt: number; current: boolean }
export interface UpgradeNotice { text: string; url: string }

/** Global unique user ID (username): 3-24 chars, letters/digits/_/-,
 *  must start alphanumeric. Reserved words rejected (bootstrap admin
 *  excepted server-side). Uniqueness is case-insensitive. */
export const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,23}$/;
export const RESERVED_USERNAMES = ['admin', 'root', 'system', 'support', 'null', 'undefined'];
export function validateUsername(raw: unknown, allowReserved = false):
  { ok: true; username: string; lower: string } | { ok: false; reason: string } {
  const username = typeof raw === 'string' ? raw.trim() : '';
  if (!USERNAME_RE.test(username))
    return { ok: false, reason: '用户 ID 需为 3–24 位字母、数字、下划线或连字符，且以字母或数字开头' };
  const lower = username.toLowerCase();
  if (!allowReserved && RESERVED_USERNAMES.includes(lower))
    return { ok: false, reason: '该用户 ID 为系统保留字，请更换其他 ID' };
  return { ok: true, username, lower };
}
/** 10 Apple system preset avatar colors (preset:#rrggbb). */
export const AVATAR_PRESET_COLORS = ['#86868b', '#0071e3', '#af52de', '#34c759', '#ff9f0a',
  '#ff3b30', '#ff2d55', '#5ac8fa', '#30b0c7', '#a2845e'];
/** Avatar whitelist: null/'' (default initial), preset color, or a small
 *  compressed bitmap data URL. SVG and external URLs are rejected
 *  (XSS / tracking / broken-image surface). */
export function validateAvatar(raw: unknown):
  { ok: true; avatar: string | null } | { ok: false; reason: string } {
  if (raw === null || raw === undefined || raw === '') return { ok: true, avatar: null };
  if (typeof raw !== 'string') return { ok: false, reason: '头像格式不合法' };
  if (raw.startsWith('preset:')) {
    const color = raw.slice(7).toLowerCase();
    return AVATAR_PRESET_COLORS.includes(color)
      ? { ok: true, avatar: `preset:${color}` }
      : { ok: false, reason: '头像预设色不合法' };
  }
  if (/^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(raw) && raw.length <= 65536)
    return { ok: true, avatar: raw };
  return { ok: false, reason: '头像仅支持预设色或压缩后的 WebP/PNG/JPEG 图片（≤64KB）' };
}

/** Billing page configuration (stored in system_settings).
 *  qrConfig is display data for manual payment (image + labels); the
 *  serialized config is capped at 48KB server-side. */
export type BillingMode = 'redemption' | 'qr' | 'link';
export interface BillingQrConfig {
  image?: string; // data URL or http(s) URL of the payment QR image
  title?: string;
  note?: string;
  accountName?: string;
}
export interface BillingConfig {
  enabledModes: BillingMode[];
  pageIntro: string;
  qrConfig: BillingQrConfig;
  termsText: string;
}
export type TicketStatus = 'open' | 'pending' | 'resolved' | 'closed';
export type TicketType = 'general' | 'upgrade';
export interface TicketSummary {
  id: string; userId?: string; subject: string; category: string; type: TicketType;
  status: TicketStatus; requestedPlan: string | null;
  requestedDurationDays: number | null;
  approvedBy?: string | null; approvedAt: number | null;
  unreadCount?: number; lastMessageAt: number;
  createdAt: number; updatedAt: number;
}
export interface TicketMessage {
  id: string; authorId: string; authorRole: string; body: string;
  isInternal: boolean; createdAt: number;
}

export interface TicketDetail extends TicketSummary {
  userEmail?: string; username?: string | null;
  messages: TicketMessage[];
}
/** Admin view of a redemption code. Plaintext exists only in the
 *  generate response; list/detail never carry code or hash. */
export interface RedemptionCodeSummary {
  id: string; planId: string; durationDays: number | null;
  status: 'unused' | 'redeemed' | 'void';
  batchId: string | null; note: string | null; createdBy: string;
  redeemedBy: string | null; redeemedByEmail: string | null;
  redeemedAt: number | null; expiresAt: number | null; createdAt: number;
}
export interface BillingOverview {
  user: PublicUser;
  plans: PublicPlanDefinition[];
  config: BillingConfig;
  redemptions: { id: string; planId: string; planName: string;
    durationDays: number | null; redeemedAt: number }[];
}
export interface AdminAuditLogEntry {
  id: string; actorId: string; actorEmail: string | null;
  action: string; targetType: string | null; targetId: string | null;
  detail: Record<string, unknown> | null;
  ipAddress: string | null; userAgent: string | null; createdAt: number;
}
