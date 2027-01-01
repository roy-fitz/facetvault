import { serve } from '@hono/node-server';
import Database from 'better-sqlite3';
import cron from 'node-cron';
import { readFileSync, existsSync } from 'node:fs';
import { createApp } from './app.js';
import { sqliteAdapter } from './db/adapter.js';
import { purgeExpiredTrash } from './jobs/purgeTrash.js';

const dbPath = process.env.DATABASE_PATH ?? './facetvault.sqlite';
// Migration SQL: full chain in drizzle/ (pro), core chain in
// drizzle/migrations/core/ (community export has only the latter).
const migFile = (name: string) => {
  const full = new URL(`../drizzle/${name}`, import.meta.url);
  return existsSync(full) ? full : new URL(`../drizzle/migrations/core/${name}`, import.meta.url);
};
const sqlite = new Database(dbPath);
sqlite.pragma('foreign_keys = ON');
const has = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
if (!has) {
  const mig = migFile('0000_init.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const hasAudit = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='audit_logs'").get();
if (!hasAudit) {
  const mig = migFile('0001_audit_logs.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const hasMaxAssets = (sqlite.prepare("PRAGMA table_info(users)").all() as any[])
  .some((col) => col.name === 'max_assets');
if (!hasMaxAssets) {
  const mig = migFile('0002_quotas_notifications.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const hasBatch = (sqlite.prepare("PRAGMA table_info(notifications)").all() as any[])
  .some((col) => col.name === 'batch_id');
if (!hasBatch) {
  const mig = migFile('0003_admin_notifications.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const hasShares = sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shares'").get();
if (!hasShares) {
  const mig = migFile('0004_shares.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const hasInviteNote = (sqlite.prepare("PRAGMA table_info(invite_links)").all() as any[])
  .some((col) => col.name === 'note');
if (!hasInviteNote) {
  const mig = migFile('0005_invite_note.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const hasShareAccount = (sqlite.prepare("PRAGMA table_info(shares)").all() as any[])
  .some((col) => col.name === 'account_id');
if (!hasShareAccount) {
  const mig = migFile('0006_share_account.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const hasUsername = (sqlite.prepare("PRAGMA table_info(users)").all() as any[])
  .some((col) => col.name === 'username');
if (!hasUsername) {
  const mig = migFile('0007_username_avatar.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const hasTokenVersion = (sqlite.prepare("PRAGMA table_info(users)").all() as any[])
  .some((col) => col.name === 'token_version');
if (!hasTokenVersion) {
  const mig = migFile('0008_edition_rbac_billing.sql');
  if (existsSync(mig)) sqlite.exec(readFileSync(mig, 'utf8'));
}
const db = sqliteAdapter(sqlite);
const app = createApp(db);
const env = {
  JWT_SECRET: process.env.JWT_SECRET ?? '',
  SERVER_ENCRYPTION_KEY: process.env.SERVER_ENCRYPTION_KEY ?? '',
  TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
  TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY,
  TURNSTILE_FORCE_OFF: process.env.TURNSTILE_FORCE_OFF,
  BOOTSTRAP_ADMIN_EMAIL: process.env.BOOTSTRAP_ADMIN_EMAIL,
  APP_BASE_URL: process.env.APP_BASE_URL ?? 'http://localhost:5173',
  COOKIE_SAME_SITE: process.env.COOKIE_SAME_SITE,
  EDITION: process.env.EDITION,
};
if (!env.JWT_SECRET || !env.SERVER_ENCRYPTION_KEY) {
  console.error('JWT_SECRET 与 SERVER_ENCRYPTION_KEY 必填');
  process.exit(1);
}
cron.schedule('0 3 * * *', () => { purgeExpiredTrash(db).catch(() => {}); });
const port = parseInt(process.env.PORT ?? '8787', 10);
serve({ fetch: (req) => app.fetch(req, env as any), port });
console.log(`FacetVault API listening on :${port}`);
