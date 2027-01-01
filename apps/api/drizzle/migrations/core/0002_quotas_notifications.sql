-- Community core: only the users quota column; the rest of the
-- pro 0002 migration creates pro-only tables.
ALTER TABLE users ADD COLUMN max_assets INTEGER NOT NULL DEFAULT 200;
