-- Community core chain: pro-only tables are not created.
CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL DEFAULT 'user',
 status TEXT NOT NULL DEFAULT 'active', auth_hash TEXT, auth_salt TEXT, kdf_salt TEXT,
 kdf_iterations INTEGER NOT NULL DEFAULT 600000, encrypted_dek TEXT, dek_iv TEXT,
 plan TEXT NOT NULL DEFAULT 'free', plan_expires_at INTEGER,
 max_accounts INTEGER NOT NULL DEFAULT 100, max_identities INTEGER NOT NULL DEFAULT 2,
 can_export INTEGER NOT NULL DEFAULT 1,
 trash_retention_days INTEGER NOT NULL DEFAULT 30, vault_revision INTEGER NOT NULL DEFAULT 0,
 encrypted_prefs TEXT, prefs_iv TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE sessions (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 refresh_token_hash TEXT NOT NULL UNIQUE, user_agent TEXT, ip_address TEXT,
 expires_at INTEGER NOT NULL, revoked_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
CREATE TABLE vault_accounts (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 encrypted_blob TEXT NOT NULL, iv TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
 revision INTEGER NOT NULL, deleted_at INTEGER, purge_at INTEGER,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX idx_accounts_user_rev ON vault_accounts(user_id, revision);
CREATE INDEX idx_accounts_user_del ON vault_accounts(user_id, deleted_at);
CREATE INDEX idx_accounts_purge ON vault_accounts(purge_at);
CREATE TABLE vault_identities (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 encrypted_blob TEXT NOT NULL, iv TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
 revision INTEGER NOT NULL, deleted_at INTEGER, purge_at INTEGER,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX idx_identities_user_rev ON vault_identities(user_id, revision);
CREATE INDEX idx_identities_user_del ON vault_identities(user_id, deleted_at);
CREATE INDEX idx_identities_purge ON vault_identities(purge_at);
CREATE TABLE identity_accounts (
 identity_id TEXT NOT NULL REFERENCES vault_identities(id) ON DELETE CASCADE,
 account_id TEXT NOT NULL REFERENCES vault_accounts(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY (identity_id, account_id));
CREATE INDEX idx_id_acc_user_rev ON identity_accounts(user_id, revision);
CREATE TABLE vault_assets (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 owner_type TEXT NOT NULL, owner_id TEXT NOT NULL,
 encrypted_blob TEXT NOT NULL, iv TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
 revision INTEGER NOT NULL, deleted_at INTEGER, deleted_with_owner INTEGER NOT NULL DEFAULT 0,
 purge_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX idx_assets_user_rev ON vault_assets(user_id, revision);
CREATE INDEX idx_assets_owner ON vault_assets(owner_type, owner_id);
CREATE INDEX idx_assets_purge ON vault_assets(purge_at);
CREATE TABLE sync_tombstones (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, revision INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX idx_tombstones_user_rev ON sync_tombstones(user_id, revision);
CREATE INDEX idx_tombstones_created ON sync_tombstones(created_at);
CREATE TABLE rate_limits (
 key TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 1,
 window_start INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX idx_rate_limits_expires ON rate_limits(expires_at);
