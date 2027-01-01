// Feature module registry: the single source of truth for the
// modular feature set. Each module has a stable key, display copy, a
// group for admin/plan UIs, and a tier:
//   core — available in every edition; the community (single-user)
//          build ships these enabled by default (defaultCommunity).
//   pro  — hosted multi-user edition only; per-plan enablement is
//          stored server-side and enforced by the
//          API. These entries sit between the __FV_PRO_MODULES__
//          markers: scripts/export-community.mjs strips that block
//          from the community export, so the exported registry
//          physically contains only the core modules and the export
//          gate stays clean. Keep pro-only copy inside the markers.
export type FeatureTier = 'core' | 'pro';
export type FeatureGroup =
  | 'security' | 'productivity' | 'collaboration' | 'service';

export interface FeatureModule {
  key: string;
  name: string;
  shortLabel: string;
  description: string;
  group: FeatureGroup;
  tier: FeatureTier;
  /** Enabled out of the box in the community edition. */
  defaultCommunity: boolean;
}

export const FEATURE_MODULES = [
  { key: 'vault_totp', name: '保险库动态码', shortLabel: 'TOTP',
    description: '为账号条目保存 TOTP 密钥并生成动态验证码',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  { key: 'custom_fields', name: '自定义字段', shortLabel: '字段',
    description: '为账号与身份条目添加自定义字段',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  { key: 'identity_overview', name: '身份总览', shortLabel: '身份',
    description: '按身份聚合查看关联账号与资产',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  { key: 'command_shortcuts', name: '命令面板与快捷键', shortLabel: '快捷键',
    description: '命令面板快速跳转与键盘快捷操作',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  { key: 'privacy_mode', name: '隐私模式', shortLabel: '隐私',
    description: '一键遮蔽敏感字段，防窥屏',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  { key: 'bulk_import_export', name: '批量导入导出', shortLabel: '导入导出',
    description: '批量录入与多格式导入导出',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  { key: 'custom_avatar', name: '自定义头像', shortLabel: '头像',
    description: '上传自定义头像',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  { key: 'password_history', name: '密码历史', shortLabel: '历史',
    description: '查看账号历史密码记录',
    group: 'security', tier: 'core', defaultCommunity: true },
  { key: 'digital_assets', name: '数字资产', shortLabel: '资产',
    description: '数字资产与自定义资产类型管理',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  { key: 'emergency_kit', name: '紧急恢复卡', shortLabel: '恢复卡',
    description: '打印紧急恢复卡离线保管',
    group: 'security', tier: 'core', defaultCommunity: true },
  { key: 'expiry_reminders', name: '到期提醒', shortLabel: '到期',
    description: '密钥、证书与会员到期日与提前提醒',
    group: 'productivity', tier: 'core', defaultCommunity: true },
  // Pro-tier in the hosted edition (per-plan/role/user gating), but
  // shipped enabled in community/demo — hence outside the pro
  // markers with defaultCommunity true.
  { key: 'session_persist', name: '刷新保持解锁', shortLabel: '保持解锁',
    description: '刷新页面后免输主密码保持解锁',
    group: 'security', tier: 'pro', defaultCommunity: true },
] as const satisfies readonly FeatureModule[];

/** Union of the module keys present in this build (21 in pro,
 *  core-only in the community export). */
export type FeatureKey = (typeof FEATURE_MODULES)[number]['key'];

export const FEATURE_KEYS: FeatureKey[] =
  FEATURE_MODULES.map((m) => m.key) as FeatureKey[];

export const FEATURE_BY_KEY: Record<string, FeatureModule> =
  Object.fromEntries(FEATURE_MODULES.map((m) => [m.key, m as FeatureModule]));

export const isFeatureKey = (v: unknown): v is FeatureKey =>
  typeof v === 'string' && v in FEATURE_BY_KEY;

export const featureModule = (key: string): FeatureModule | undefined =>
  FEATURE_BY_KEY[key];

/** Modules the community edition enables by default (core tier). */
export const COMMUNITY_FEATURE_KEYS: FeatureKey[] = FEATURE_MODULES
  .filter((m) => m.defaultCommunity).map((m) => m.key) as FeatureKey[];

/** Seed enablement per built-in plan (free 5 / pro 19 / enterprise 21). The API falls back to these when the server store has no row
 *  (fresh install, pre-migration database, custom plan without a
 *  saved feature set uses the free seed as its baseline). */
export const DEFAULT_PLAN_FEATURES: Record<string, FeatureKey[]> = {
  free: ['vault_totp', 'custom_fields', 'identity_overview',
    'command_shortcuts', 'privacy_mode'],
};
