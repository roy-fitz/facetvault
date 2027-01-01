-- 0008 (community core): session epoch, KDF versioning, lockout,
-- role/status renames, vault versioning.
-- Pro-only tables from the pro 0008 are not created here.
-- COMPATIBILITY: purely additive columns/tables plus in-place value
-- renames (role admin->super_admin, status disabled->frozen,
-- pending_activation->pending). No table is dropped or rebuilt, no row
-- is deleted, every existing account/vault row is preserved as-is.
-- New columns all carry defaults so pre-0008 rows read back valid.

-- Session revocation epoch + KDF versioning + login lockout.
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN kdf_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until INTEGER;

-- Role/status value renames (same columns, same rows).
UPDATE users SET role = 'super_admin' WHERE role = 'admin';
UPDATE users SET status = 'frozen' WHERE status = 'disabled';
UPDATE users SET status = 'pending' WHERE status = 'pending_activation';

-- Vault ciphertext versioning (crypto = envelope/DEK scheme,
-- payload = plaintext JSON schema). Existing rows are version 1.
ALTER TABLE vault_accounts ADD COLUMN crypto_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE vault_accounts ADD COLUMN payload_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE vault_identities ADD COLUMN crypto_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE vault_identities ADD COLUMN payload_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE vault_assets ADD COLUMN crypto_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE vault_assets ADD COLUMN payload_version INTEGER NOT NULL DEFAULT 1;
