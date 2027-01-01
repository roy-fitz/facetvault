// Core sync-integrity regressions (kept in the community export):
//  1. revision bump and the record write must land atomically, or a
//     second device syncing inside the window advances its cursor past
//     a record that is not stored yet and never sees it.
//  2. trash purge must only tombstone/delete records that are actually
//     trashed; a stale trash list must not delete a restored record's
//     active child assets or emit tombstones for active records.
//  3. quota must hold under concurrent creates (check-then-insert
//     races let parallel batches overshoot the cap).
import { test } from 'node:test';
import assert from 'node:assert';
import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { sqliteAdapter, type Database as Db } from '../src/db/adapter.js';

const cred = {
  email: 'owner@example.com', username: 'owner',
  authHash: Buffer.from('authhash-owner').toString('base64'),
  kdfSalt: Buffer.from('salt-owner').toString('base64'), kdfIterations: 600000,
  encryptedDek: Buffer.from('dek-owner').toString('base64'),
  dekIv: Buffer.from('iv1234567890').toString('base64'),
};
const blob = Buffer.from('ciphertext').toString('base64');
const iv = Buffer.from('iv1234567890').toString('base64');

function makeApp(wrap?: (db: Db) => Db) {
  const sqlite = new Database(':memory:');
  const dir = new URL('../drizzle/migrations/core/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort())
    sqlite.exec(readFileSync(new URL(f, dir), 'utf8'));
  const base = sqliteAdapter(sqlite);
  const app = createApp(wrap ? wrap(base) : base);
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
  async function setup() {
    const r = await req('/api/v1/auth/setup', { method: 'POST', body: cred });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data.accessToken as string;
  }
  return { sqlite, req, setup };
}

test('sync cursor never skips a record whose write is still in flight', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let held = false;
  const ctx = makeApp((db) => ({
    ...db,
    async batch(stmts) {
      if (stmts.some((s) => s.sql.includes('INSERT INTO vault_accounts'))) {
        held = true;
        await gate; // writer paused between revision bump and record write
      }
      return db.batch(stmts);
    },
  }));
  const token = await ctx.setup();
  const accountId = crypto.randomUUID();
  const createP = ctx.req('/api/v1/vault/accounts', {
    method: 'POST', token, body: { id: accountId, encryptedBlob: blob, iv },
  });
  for (let i = 0; i < 200 && !held; i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(held, 'create reached the record write');
  // Second device syncs inside the window and stores the cursor.
  const mid = await ctx.req('/api/v1/vault/sync?since=0', { token });
  const cursor = mid.json.data.vaultRevision;
  release();
  const created = await createP;
  assert.equal(created.status, 201, JSON.stringify(created.json));
  // Next sync from the stored cursor must still deliver the record.
  const after = await ctx.req(`/api/v1/vault/sync?since=${cursor}`, { token });
  assert.ok(after.json.data.accounts.some((a: any) => a.id === accountId),
    `record lost: cursor=${cursor}, accounts=${JSON.stringify(after.json.data.accounts)}`);
});

test('purge with a stale trash list does not touch restored records', async () => {
  const ctx = makeApp();
  const token = await ctx.setup();
  const accountId = crypto.randomUUID();
  const assetId = crypto.randomUUID();
  let r = await ctx.req('/api/v1/vault/accounts', {
    method: 'POST', token, body: { id: accountId, encryptedBlob: blob, iv } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  r = await ctx.req('/api/v1/vault/assets', { method: 'POST', token,
    body: { id: assetId, ownerType: 'account', ownerId: accountId, encryptedBlob: blob, iv } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  // Trash then restore the account (asset cascades both ways).
  r = await ctx.req('/api/v1/trash/move', { method: 'POST', token, body: { accounts: [accountId] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await ctx.req('/api/v1/trash/restore', { method: 'POST', token, body: { accounts: [accountId] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // A stale device still holding the old trash list purges it.
  r = await ctx.req('/api/v1/trash/purge', { method: 'POST', token,
    body: { accounts: [accountId], assets: [assetId] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const sync = await ctx.req('/api/v1/vault/sync?since=0', { token });
  const account = sync.json.data.accounts.find((a: any) => a.id === accountId);
  const asset = sync.json.data.assets.find((a: any) => a.id === assetId);
  assert.ok(account && !account.deletedAt, 'restored account must survive stale purge');
  assert.ok(asset && !asset.deletedAt, 'active child asset must survive stale purge');
  assert.deepEqual(sync.json.data.tombstones, [],
    'no tombstones may be emitted for active records');
});

test('purge of genuinely trashed records still deletes and tombstones', async () => {
  const ctx = makeApp();
  const token = await ctx.setup();
  const accountId = crypto.randomUUID();
  const assetId = crypto.randomUUID();
  await ctx.req('/api/v1/vault/accounts', {
    method: 'POST', token, body: { id: accountId, encryptedBlob: blob, iv } });
  await ctx.req('/api/v1/vault/assets', { method: 'POST', token,
    body: { id: assetId, ownerType: 'account', ownerId: accountId, encryptedBlob: blob, iv } });
  await ctx.req('/api/v1/trash/move', { method: 'POST', token, body: { accounts: [accountId] } });
  const r = await ctx.req('/api/v1/trash/purge', { method: 'POST', token, body: { accounts: [accountId] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const sync = await ctx.req('/api/v1/vault/sync?since=0', { token });
  assert.equal(sync.json.data.accounts.length, 0);
  assert.equal(sync.json.data.assets.length, 0);
  const tombIds = sync.json.data.tombstones.map((t: any) => t.entityId).sort();
  assert.deepEqual(tombIds, [accountId, assetId].sort());
});

test('quota holds under concurrent batch creates', async () => {
  const ctx = makeApp();
  const token = await ctx.setup();
  ctx.sqlite.prepare('UPDATE users SET max_accounts = 100').run();
  const batches = Array.from({ length: 10 }, () => ({
    action: 'create',
    items: Array.from({ length: 50 }, () => (
      { id: crypto.randomUUID(), encryptedBlob: blob, iv })),
  }));
  const results = await Promise.all(batches.map((body) =>
    ctx.req('/api/v1/vault/accounts/batch', { method: 'POST', token, body })));
  const active = (ctx.sqlite.prepare(
    'SELECT COUNT(*) AS n FROM vault_accounts WHERE deleted_at IS NULL').get() as any).n;
  assert.equal(active, 100, `quota overshoot: ${active} active accounts`);
  assert.equal(results.filter((r) => r.status === 201).length, 2);
  assert.ok(results.filter((r) => r.status !== 201)
    .every((r) => r.status === 403), JSON.stringify(results.map((r) => r.status)));
});

test('quota holds under concurrent single creates (accounts + identities)', async () => {
  const ctx = makeApp();
  const token = await ctx.setup();
  ctx.sqlite.prepare('UPDATE users SET max_accounts = 5, max_identities = 3').run();
  const accResults = await Promise.all(Array.from({ length: 20 }, () =>
    ctx.req('/api/v1/vault/accounts', { method: 'POST', token,
      body: { id: crypto.randomUUID(), encryptedBlob: blob, iv } })));
  assert.equal(accResults.filter((r) => r.status === 201).length, 5,
    JSON.stringify(accResults.map((r) => r.status)));
  const idnResults = await Promise.all(Array.from({ length: 12 }, () =>
    ctx.req('/api/v1/vault/identities', { method: 'POST', token,
      body: { id: crypto.randomUUID(), encryptedBlob: blob, iv } })));
  assert.equal(idnResults.filter((r) => r.status === 201).length, 3,
    JSON.stringify(idnResults.map((r) => r.status)));
});

test('sync payload: re-added link arrives with its older tombstone', async () => {
  // Documents the hazard the web client must resolve by revision: the
  // tombstone from removing a link and the newer link row travel in the
  // same sync payload; applying the tombstone unconditionally would
  // delete the re-added link locally.
  const ctx = makeApp();
  const token = await ctx.setup();
  const accountId = crypto.randomUUID();
  const identityId = crypto.randomUUID();
  await ctx.req('/api/v1/vault/accounts', {
    method: 'POST', token, body: { id: accountId, encryptedBlob: blob, iv } });
  await ctx.req('/api/v1/vault/identities', {
    method: 'POST', token, body: { id: identityId, encryptedBlob: blob, iv } });
  await ctx.req(`/api/v1/vault/identities/${identityId}/links`,
    { method: 'POST', token, body: { addAccountIds: [accountId] } });
  await ctx.req(`/api/v1/vault/identities/${identityId}/links`,
    { method: 'POST', token, body: { removeAccountIds: [accountId] } });
  await ctx.req(`/api/v1/vault/identities/${identityId}/links`,
    { method: 'POST', token, body: { addAccountIds: [accountId] } });
  const sync = await ctx.req('/api/v1/vault/sync?since=0', { token });
  const link = sync.json.data.links.find(
    (l: any) => l.identityId === identityId && l.accountId === accountId);
  const tomb = sync.json.data.tombstones.find(
    (t: any) => t.entityType === 'link' && t.entityId === `${identityId}:${accountId}`);
  assert.ok(link && tomb, 'both link row and tombstone present');
  assert.ok(link.revision > tomb.revision,
    `link revision ${link.revision} must exceed tombstone ${tomb.revision}`);
});
