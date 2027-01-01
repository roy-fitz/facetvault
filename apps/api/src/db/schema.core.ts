// Core schema: everything a single-user community deployment needs —
// account, sessions, zero-knowledge vault rows, sync, rate limits,
// personal audit trail and system settings. Pro-only tables live in
// schema.pro.ts; schema.ts re-exports both for compatibility.
// Queries run as parameterized SQL through db/adapter.ts; this file is
// the canonical table definition (drizzle-kit + documentation).
import { sqliteTable, text, integer, index, primaryKey } from 'drizzle-orm/sqlite-core';

export const systemSettings = sqliteTable('system_settings', {
  key: text('key').primaryKey(), value: text('value').notNull(), updatedAt: integer('updated_at').notNull(),
});
export const users = sqliteTable('users', {
  id: text('id').primaryKey(), email: text('email').notNull().unique(),
  username: text('username'), usernameLower: text('username_lower'), avatar: text('avatar'),
  // RBAC tiers (0008): user < support < ops_admin < super_admin.
  // Legacy 'admin' was renamed to 'super_admin' by migration 0008.
  role: text('role', { enum: ['super_admin', 'ops_admin', 'support', 'user'] }).notNull().default('user'),
  // Legacy 'pending_activation'->'pending', 'disabled'->'frozen' (0008).
  status: text('status', { enum: ['pending', 'active', 'frozen'] }).notNull().default('active'),
  authHash: text('auth_hash'), authSalt: text('auth_salt'), kdfSalt: text('kdf_salt'),
  kdfIterations: integer('kdf_iterations').notNull().default(600000),
  kdfVersion: integer('kdf_version').notNull().default(1),
  encryptedDek: text('encrypted_dek'), dekIv: text('dek_iv'),
  // Session revocation epoch: JWTs carry tv; bumping invalidates them all.
  tokenVersion: integer('token_version').notNull().default(1),
  failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
  lockedUntil: integer('locked_until'),
  plan: text('plan').notNull().default('free'), // dynamic plan id (system_settings 'plans'); 'free' always exists
  planExpiresAt: integer('plan_expires_at'),
  maxAccounts: integer('max_accounts').notNull().default(100),
  maxIdentities: integer('max_identities').notNull().default(2),
  maxAssets: integer('max_assets').notNull().default(200),
  canExport: integer('can_export', { mode: 'boolean' }).notNull().default(true),
  trashRetentionDays: integer('trash_retention_days').notNull().default(30),
  vaultRevision: integer('vault_revision').notNull().default(0),
  encryptedPrefs: text('encrypted_prefs'), prefsIv: text('prefs_iv'),
  createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at').notNull(),
});
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  refreshTokenHash: text('refresh_token_hash').notNull().unique(),
  userAgent: text('user_agent'), ipAddress: text('ip_address'),
  expiresAt: integer('expires_at').notNull(), revokedAt: integer('revoked_at'),
  createdAt: integer('created_at').notNull(),
}, (t) => ({ userIdx: index('idx_sessions_user').on(t.userId), expiresIdx: index('idx_sessions_expires').on(t.expiresAt) }));
const vaultCols = {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  accountId: text('account_id'),
  encryptedBlob: text('encrypted_blob').notNull(), iv: text('iv').notNull(),
  version: integer('version').notNull().default(1), revision: integer('revision').notNull(),
  // crypto = envelope/DEK scheme version; payload = plaintext JSON schema.
  cryptoVersion: integer('crypto_version').notNull().default(1),
  payloadVersion: integer('payload_version').notNull().default(1),
  deletedAt: integer('deleted_at'), purgeAt: integer('purge_at'),
  createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at').notNull(),
};
export const vaultAccounts = sqliteTable('vault_accounts', { ...vaultCols }, (t) => ({
  userRevIdx: index('idx_accounts_user_rev').on(t.userId, t.revision),
  userDelIdx: index('idx_accounts_user_del').on(t.userId, t.deletedAt),
  purgeIdx: index('idx_accounts_purge').on(t.purgeAt),
}));
export const vaultIdentities = sqliteTable('vault_identities', { ...vaultCols }, (t) => ({
  userRevIdx: index('idx_identities_user_rev').on(t.userId, t.revision),
  userDelIdx: index('idx_identities_user_del').on(t.userId, t.deletedAt),
  purgeIdx: index('idx_identities_purge').on(t.purgeAt),
}));
export const identityAccounts = sqliteTable('identity_accounts', {
  identityId: text('identity_id').notNull().references(() => vaultIdentities.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull().references(() => vaultAccounts.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  revision: integer('revision').notNull(), createdAt: integer('created_at').notNull(),
}, (t) => ({ pk: primaryKey({ columns: [t.identityId, t.accountId] }), userRevIdx: index('idx_id_acc_user_rev').on(t.userId, t.revision) }));
export const vaultAssets = sqliteTable('vault_assets', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  ownerType: text('owner_type', { enum: ['account', 'identity'] }).notNull(),
  ownerId: text('owner_id').notNull(),
  encryptedBlob: text('encrypted_blob').notNull(), iv: text('iv').notNull(),
  version: integer('version').notNull().default(1), revision: integer('revision').notNull(),
  cryptoVersion: integer('crypto_version').notNull().default(1),
  payloadVersion: integer('payload_version').notNull().default(1),
  deletedAt: integer('deleted_at'),
  deletedWithOwner: integer('deleted_with_owner', { mode: 'boolean' }).notNull().default(false),
  purgeAt: integer('purge_at'), createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at').notNull(),
}, (t) => ({
  userRevIdx: index('idx_assets_user_rev').on(t.userId, t.revision),
  ownerIdx: index('idx_assets_owner').on(t.ownerType, t.ownerId),
  purgeIdx: index('idx_assets_purge').on(t.purgeAt),
}));
export const syncTombstones = sqliteTable('sync_tombstones', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  entityType: text('entity_type', { enum: ['account', 'identity', 'asset', 'link'] }).notNull(),
  entityId: text('entity_id').notNull(), revision: integer('revision').notNull(),
  createdAt: integer('created_at').notNull(),
}, (t) => ({ userRevIdx: index('idx_tombstones_user_rev').on(t.userId, t.revision), createdIdx: index('idx_tombstones_created').on(t.createdAt) }));
export const rateLimits = sqliteTable('rate_limits', {
  key: text('key').primaryKey(), count: integer('count').notNull().default(1),
  windowStart: integer('window_start').notNull(), expiresAt: integer('expires_at').notNull(),
}, (t) => ({ expiresIdx: index('idx_rate_limits_expires').on(t.expiresAt) }));
export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  action: text('action').notNull(), // core: login/change_password/export_plaintext; pro writes its own
  ipAddress: text('ip_address'), userAgent: text('user_agent'),
  createdAt: integer('created_at').notNull(),
}, (t) => ({ userCreatedIdx: index('idx_audit_logs_user_created').on(t.userId, t.createdAt),
             createdIdx: index('idx_audit_logs_created').on(t.createdAt) }));
