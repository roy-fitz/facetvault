import type { Database, Stmt } from '../db/adapter.js';
import { REV_EXPR, bumpRevisionStmt } from '../core/context.js';

export async function purgeExpiredTrash(db: Database, now = Date.now()) {
  const tables: [string, string][] = [
    ['vault_accounts', 'account'], ['vault_identities', 'identity'], ['vault_assets', 'asset'],
  ];
  let purgedAccounts = 0, purgedIdentities = 0, purgedAssets = 0;
  const stmts: Stmt[] = [];
  const byUser = new Map<string, { type: string; id: string }[]>();
  for (const [table, type] of tables) {
    const rows = await db.all(`SELECT id, user_id FROM ${table} WHERE purge_at IS NOT NULL AND purge_at <= ?`, [now]);
    for (const r of rows) {
      if (!byUser.has(r.user_id)) byUser.set(r.user_id, []);
      byUser.get(r.user_id)!.push({ type, id: r.id });
      if (type === 'account') purgedAccounts++;
      else if (type === 'identity') purgedIdentities++;
      else purgedAssets++;
    }
  }
  const tableOf: Record<string, string> = {
    account: 'vault_accounts', identity: 'vault_identities', asset: 'vault_assets',
  };
  for (const [userId, items] of byUser) {
    // Bump + tombstones ride the same batch as the deletes below, so a
    // sync can never store a cursor past tombstones not yet written.
    // Each tombstone is conditional on the row still being expired at
    // batch time: a record restored after the scan above keeps its
    // row (purge_at cleared) and must not be tombstoned either.
    stmts.push(bumpRevisionStmt(userId));
    for (const it of items) {
      stmts.push({
        sql: `INSERT INTO sync_tombstones (id,user_id,entity_type,entity_id,revision,created_at)
          SELECT ?,?,?,?,${REV_EXPR},? FROM ${tableOf[it.type]}
          WHERE id = ? AND user_id = ? AND purge_at IS NOT NULL AND purge_at <= ?`,
        params: [crypto.randomUUID(), userId, it.type, it.id, userId, now, it.id, userId, now],
      });
    }
  }
  // Assets first, then accounts/identities (FK cascade cleans links).
  stmts.push({ sql: 'DELETE FROM vault_assets WHERE purge_at IS NOT NULL AND purge_at <= ?', params: [now] });
  stmts.push({ sql: 'DELETE FROM vault_accounts WHERE purge_at IS NOT NULL AND purge_at <= ?', params: [now] });
  stmts.push({ sql: 'DELETE FROM vault_identities WHERE purge_at IS NOT NULL AND purge_at <= ?', params: [now] });
  const sess = await db.run('DELETE FROM sessions WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)', [now, now - 7 * 86400000]);
  // Pro tables are absent on a community core-only database.
  const hasTable = async (name: string) => !!(await db.first(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [name]));
  const inv = (await hasTable('invite_links'))
    ? await db.run('DELETE FROM invite_links WHERE expires_at <= ?', [now - 7 * 86400000])
    : { changes: 0 };
  stmts.push({ sql: 'DELETE FROM sync_tombstones WHERE created_at <= ?', params: [now - 90 * 86400000] });
  stmts.push({ sql: 'DELETE FROM rate_limits WHERE expires_at <= ?', params: [now] });
  stmts.push({ sql: 'DELETE FROM audit_logs WHERE created_at <= ?', params: [now - 90 * 86400000] });
  if (await hasTable('shares'))
    stmts.push({ sql: 'DELETE FROM shares WHERE expires_at <= ? OR (max_views IS NOT NULL AND views_left <= 0)', params: [now] });
  await db.batch(stmts);
  return { purgedAccounts, purgedIdentities, purgedAssets, purgedSessions: sess.changes, purgedInvites: inv.changes };
}
