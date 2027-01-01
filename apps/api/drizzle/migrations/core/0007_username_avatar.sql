-- Global unique username (display ID; login stays email) + avatar.
-- avatar: NULL | 'preset:#rrggbb' | small bitmap data URL (validated app-side).
ALTER TABLE users ADD COLUMN username TEXT;
ALTER TABLE users ADD COLUMN username_lower TEXT;
ALTER TABLE users ADD COLUMN avatar TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users(username_lower) WHERE username_lower IS NOT NULL;
