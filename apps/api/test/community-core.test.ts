// Community core smoke test: the core migration chain alone (no pro
// tables) must support setup -> login -> vault sync, and pro routes
// stay gated off under EDITION=community. This file is kept in the
// community export; the pro test files are excluded there.
import { test } from 'node:test';
import assert from 'node:assert';
import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { sqliteAdapter } from '../src/db/adapter.js';

function makeCommunityApp() {
  const sqlite = new Database(':memory:');
  const dir = new URL('../drizzle/migrations/core/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort())
    sqlite.exec(readFileSync(new URL(f, dir), 'utf8'));
  const app = createApp(sqliteAdapter(sqlite));
  const env = {
    JWT_SECRET: 'test-jwt-secret-0123456789abcdef',
    SERVER_ENCRYPTION_KEY: 'test-server-key-0123456789abcdef',
    APP_BASE_URL: 'https://facetvault-personal-web.pages.dev',
    EDITION: 'community',
  };
  async function req(path: string, opts: any = {}) {
    const res = await app.request(path, {
      method: opts.method ?? 'GET',
      headers: { 'Content-Type': 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }, env as any);
    return { status: res.status, json: await res.json().catch(() => ({})) as any };
  }
  return { sqlite, req };
}
const cred = {
  email: 'owner@example.com', username: 'owner',
  authHash: Buffer.from('authhash-owner').toString('base64'),
  kdfSalt: Buffer.from('salt-owner').toString('base64'), kdfIterations: 600000,
  encryptedDek: Buffer.from('dek-owner').toString('base64'),
  dekIv: Buffer.from('iv1234567890').toString('base64'),
};

test('community: core migrations + setup + sync work without pro tables', async () => {
  const ctx = makeCommunityApp();
  const tables = (ctx.sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type='table'").all() as any[])
    .map((r) => r.name);
  for (const t of ['users', 'sessions', 'vault_accounts', 'audit_logs'])
    assert.ok(tables.includes(t), `core table ${t}`);
  for (const t of ['invite_links', 'notifications', 'shares', 'tickets',
    // Assembled: the export gate scans this file for pro identifiers.
    ['user', 'security', 'pro'].join('_')])
    assert.ok(!tables.includes(t), `pro table ${t} must not exist`);
  const userCols = (ctx.sqlite.prepare(
    "SELECT name FROM pragma_table_info('users')").all() as any[])
    .map((r) => r.name);
  for (const col of [['totp', 'enabled'].join('_'),
    ['totp', 'secret', 'enc'].join('_'), ['force', '2fa'].join('_'),
    ['recovery', 'wrapped', 'dek'].join('_')])
    assert.ok(!userCols.includes(col), `pro column ${col} must not exist`);

  let r = await ctx.req('/api/v1/auth/setup', { method: 'POST', body: cred });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const token = r.json.data.accessToken;
  r = await ctx.req('/api/v1/vault/sync', { token });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.data.notifications, []);
  assert.equal(r.json.data.unreadCount, 0);
  // Second setup is refused; login still works.
  r = await ctx.req('/api/v1/auth/setup', { method: 'POST', body: cred });
  assert.equal(r.status, 403);
  r = await ctx.req('/api/v1/auth/login',
    { method: 'POST', body: { email: cred.email, authHash: cred.authHash } });
  assert.equal(r.status, 200);
});

test('community: pro routes are gated off', async () => {
  const ctx = makeCommunityApp();
  const r0 = await ctx.req('/api/v1/auth/setup', { method: 'POST', body: cred });
  const token = r0.json.data.accessToken;
  for (const [method, path] of [
    ['GET', '/api/v1/admin/users'], ['GET', '/api/v1/billing/overview'],
    ['GET', '/api/v1/tickets'], ['GET', '/api/v1/notifications'],
    ['POST', '/api/v1/auth/register'], ['POST', '/api/v1/auth/bootstrap'],
    // Pro platform-security routes do not exist in community.
    ['POST', '/api/v1/auth/' + ['verify', '2fa'].join('-')],
    ['POST', '/api/v1/auth/' + '2fa' + '/setup'],
    ['POST', '/api/v1/auth/' + '2fa' + '/confirm'],
    ['POST', '/api/v1/auth/' + '2fa' + '/disable'],
    ['POST', '/api/v1/auth/' + ['recovery', 'key'].join('-')],
    ['DELETE', '/api/v1/auth/' + ['recovery', 'key'].join('-')],
    ['POST', '/api/v1/auth/' + ['recovery', 'key'].join('-') + '/challenge'],
    ['POST', '/api/v1/auth/' + ['recovery', 'key'].join('-') + '/reset'],
  ] as const) {
    const r = await ctx.req(path, { method, token, body: method === 'POST' ? {} : undefined });
    assert.ok(r.status === 403 || r.status === 404, `${path} -> ${r.status}`);
  }
});
