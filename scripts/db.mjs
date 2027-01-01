#!/usr/bin/env node
// D1 helpers for the three editions.
//
//   node scripts/db.mjs migrate:local  [--config wrangler.community.toml] [--db facetvault-personal-db]
//   node scripts/db.mjs migrate:remote [--config wrangler.toml]           [--db facetvault-pro-db]
//   node scripts/db.mjs backup         [--config wrangler.toml]           [--db facetvault-pro-db] [--out backups/x.sql]
//
// Defaults target the live pro database through apps/api/wrangler.toml
// (the unchanged production path). Remote migrate/backup print their
// target first; wrangler itself asks for confirmation in a TTY.
// Backups land in backups/ — contains production data, NEVER commit it
// (export-community.mjs excludes it; keep it out of git manually).
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = join(root, 'apps', 'api');
const [cmd, ...rest] = process.argv.slice(2);

function arg(name, fallback) {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
}
const config = arg('--config', 'wrangler.toml');
const db = arg('--db', 'facetvault-pro-db');

function wrangler(args) {
  // Prefer the workspace-pinned wrangler (apps/api devDependency).
  const bin = join(apiDir, 'node_modules', '.bin', 'wrangler');
  const r = spawnSync(bin, args, { cwd: apiDir, stdio: 'inherit' });
  if (r.error) {
    console.error(`failed to run wrangler (${r.error.message}); run pnpm install first`);
    process.exit(1);
  }
  process.exit(r.status ?? 1);
}

if (cmd === 'migrate:local' || cmd === 'migrate:remote') {
  const scope = cmd.endsWith('local') ? '--local' : '--remote';
  console.log(`[db] applying migrations to ${db} (${scope}, config ${config})`);
  wrangler(['d1', 'migrations', 'apply', db, scope, '--config', config]);
} else if (cmd === 'backup') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const out = resolve(root, arg('--out', join('backups', `${db}-${stamp}.sql`)));
  mkdirSync(dirname(out), { recursive: true });
  console.log(`[db] exporting ${db} (remote, config ${config}) -> ${out}`);
  console.log('[db] WARNING: backup contains production data — do not commit it.');
  wrangler(['d1', 'export', db, '--remote', '--config', config, '--output', out]);
} else {
  console.error('usage: node scripts/db.mjs <migrate:local|migrate:remote|backup> [--config <file>] [--db <name>] [--out <file>]');
  process.exit(2);
}
