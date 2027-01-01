// FacetVault API (core): single-user community surface — setup, login,
// sessions, profile, password, vault, trash. Pro-only routes
// (register/invite/activate, admin, billing, tickets, codes, shares,
// notifications, platform second factor + recovery key) live in
// src/pro/ and are
// registered through edition.ts; the community export replaces that
// file with an empty shell and deletes src/pro/ entirely.
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import { edition, maintenanceMode } from './env.js';
import type { Database, Stmt } from './db/adapter.js';
import { d1Adapter } from './db/adapter.js';
import {
  registerSchema, loginSchema, createAccountSchema, updateRecordSchema,
  batchAccountsSchema, validateUsername, validateAvatar,
  USERNAME_RE, RESERVED_USERNAMES,
} from '@facetvault/shared';
import type { SessionInfo } from '@facetvault/shared';
import {
  enc, err, ok, auth, ipOf, parseBody, rateLimit, getSetting,
  emailProvider, resolveTurnstileConfig, verifyTurnstile, pseudoSalt,
  plansPayload, publicUpgradeNotice, usernameGate, createActiveUser,
  issueSession, signAccessToken, clearCookie, writeAudit, pubUser,
  hashAuth, verifyAuth, sha256Hex, proHooks,
  blobTooBig, REV_EXPR, bumpRevisionStmt, currentRevision,
  planTemplates, effectiveQuotas, quotaErr,
  planExpired,
  type Ctx, type ProHooks,
} from './core/context.js';
import { registerProRoutes } from './edition.js';

// Compatibility re-exports (tests / entry points import these from app).
export {
  toB64, fromB64, FREE_MAX_ACCOUNTS, FREE_MAX_IDENTITIES, FREE_MAX_ASSETS,
  planExpired, effectiveQuotas, rateLimit, TURNSTILE_TEST_SITE_KEY,
  TURNSTILE_TEST_SECRET_KEY, resolveTurnstileConfig,
} from './core/context.js';
export type { TurnstileMode, TurnstileConfig } from './core/context.js';

export function createApp(injectedDb?: Database) {
  const app = new Hono<Ctx>();
  const hooks: ProHooks = proHooks;
  app.get('/', (c) => c.json({ ok: true, data: { service: 'FacetVault API', status: 'ok', health: '/api/v1/health' } }));
  app.get('/api/v1/health', (c) => c.json({ ok: true, data: { status: 'ok', time: Date.now(),
    dbBound: !!(injectedDb || c.env.DB) } }));
  app.use('*', async (c, next) => {
    const db = injectedDb ?? (c.env.DB ? d1Adapter(c.env.DB) : null);
    if (!db) return err(c, 500, 'VALIDATION', '数据库未绑定（D1 DB binding 缺失）');
    c.set('db', db);
    await next();
  });
  app.use('/api/*', async (c, next) => {
    const origin = c.env.APP_BASE_URL?.replace(/\/$/, '');
    const mw = cors({ origin: origin ? [origin] : [], credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'] });
    return mw(c, next);
  });
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    c.header('Cache-Control', 'no-store');
  });
  // Maintenance window: writes are rejected, reads keep working.
  app.use('*', async (c, next) => {
    if (maintenanceMode(c.env) && !['GET', 'HEAD', 'OPTIONS'].includes(c.req.method))
      return err(c, 503, 'MAINTENANCE', '系统维护中，请稍后再试');
    await next();
  });
  // Edition gating. Community is single-user: registration/invites,
  // admin, billing, tickets, shares and notifications do not exist
  // there; /auth/setup exists only there (pro uses bootstrap, whose
  // BOOTSTRAP_ADMIN_EMAIL check setup must never bypass).
  app.use('*', async (c, next) => {
    const path = c.req.path;
    if (edition(c.env) === 'community') {
      const proOnly = path.startsWith('/api/v1/admin/')
        || path.startsWith('/api/v1/billing')
        || path.startsWith('/api/v1/tickets')
        || path.startsWith('/api/v1/shares')
        || path.startsWith('/api/v1/notifications')
        || path === '/api/v1/auth/register'
        || path === '/api/v1/auth/bootstrap'
        || path === '/api/v1/auth/activate'
        || path === '/api/v1/auth/invite-info';
      if (proOnly) return err(c, 403, 'FORBIDDEN', '社区版不支持此功能');
    } else if (path === '/api/v1/auth/setup') {
      return err(c, 403, 'FORBIDDEN', '专业版请使用初始化流程');
    }
    await next();
  });
  app.onError((e, c) => err(c, 500, 'VALIDATION', '服务器内部错误'));
  app.notFound((c) => err(c, 404, 'NOT_FOUND', '接口不存在'));

  // ---------- Auth ----------
  app.get('/api/v1/auth/config', async (c) => {
    const db = c.get('db');
    const count = await db.first('SELECT COUNT(*) AS n FROM users');
    const ep = await emailProvider(db, c.env);
    const ts = await resolveTurnstileConfig(db, c.env);
    const ed = edition(c.env);
    return ok(c, {
      edition: ed,
      maintenanceMode: maintenanceMode(c.env),
      registrationMode: ed === 'community'
        ? 'closed' : await getSetting(db, 'registration_mode', 'closed'),
      turnstileEnabled: ts.enabled,
      turnstileMode: ts.mode,
      turnstileSiteKey: ts.enabled ? ts.siteKey : null,
      allowedEmailDomains: await getSetting(db, 'allowed_email_domains', []),
      emailEnabled: !!(ep.enabled && ep.apiKey),
      needsBootstrap: count.n === 0,
      // Public endpoint: hidden plans (isPublic=false) never leak to
      // anonymous callers. Authenticated payloads keep the full list
      // so a user on a hidden plan still resolves its name/badge;
      // the billing page filters separately (pro/billing.ts).
      plans: (await plansPayload(db)).filter((p) => p.isPublic !== false),
      upgradeNotice: publicUpgradeNotice(await getSetting(db, 'upgrade_notice', null)),
    });
  });
  app.get('/api/v1/auth/kdf-params', async (c) => {
    const email = (c.req.query('email') ?? '').trim().toLowerCase();
    const db = c.get('db');
    const user = email ? await db.first('SELECT kdf_salt, kdf_iterations FROM users WHERE email = ?', [email]) : null;
    if (user?.kdf_salt) return ok(c, { kdfSalt: user.kdf_salt, kdfIterations: user.kdf_iterations });
    return ok(c, { kdfSalt: await pseudoSalt(c.env, email), kdfIterations: 600000 });
  });
  app.get('/api/v1/auth/check-username', async (c) => {
    const db = c.get('db');
    if (!(await rateLimit(db, `check-username:${ipOf(c)}`, 60, 600000)))
      return err(c, 429, 'RATE_LIMITED', '查询过于频繁，请稍后再试');
    const rawName = (c.req.query('username') ?? '').trim();
    if (!USERNAME_RE.test(rawName))
      return ok(c, { available: false,
        reason: '用户 ID 需为 3–24 位字母、数字、下划线或连字符，且以字母或数字开头' });
    const v = { username: rawName, lower: rawName.toLowerCase() };
    // Logged-in caller checking their own current ID reads as available.
    let selfId: string | null = null;
    const header = c.req.header('authorization') ?? '';
    if (header.startsWith('Bearer ')) {
      try {
        const { payload } = await jwtVerify(header.slice(7), enc.encode(c.env.JWT_SECRET));
        selfId = String(payload.sub ?? '') || null;
      } catch { /* anonymous check */ }
    }
    const taken = await db.first('SELECT id FROM users WHERE username_lower = ?', [v.lower]);
    if (taken && taken.id !== selfId)
      return ok(c, { available: false, reason: '该用户 ID 已被占用，请更换其他 ID' });
    if (RESERVED_USERNAMES.includes(v.lower) && !taken)
      return ok(c, { available: false, reason: '该用户 ID 为系统保留字，请更换其他 ID' });
    return ok(c, { available: true });
  });
  app.patch('/api/v1/auth/profile', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const body = await parseBody(c);
    if (!body || typeof body !== 'object') return err(c, 400, 'VALIDATION', '参数不合法');
    let username = user.username ?? null;
    let avatar = user.avatar ?? null;
    if (body.username !== undefined) {
      const gate = await usernameGate(c, body.username, { selfId: user.id });
      if (gate) return gate;
      username = validateUsername(body.username).ok
        ? (validateUsername(body.username) as any).username : username;
    }
    if (body.avatar !== undefined) {
      // Setting a new custom avatar is plan-gated; clearing it or
      // keeping the existing one always stays allowed (downgrade
      // must never trap existing data).
      if (typeof body.avatar === 'string' && body.avatar.startsWith('data:')
          && body.avatar !== user.avatar && hooks.moduleGate) {
        const gate = await hooks.moduleGate(c, 'custom_avatar');
        if (gate) return gate;
      }
      const v = validateAvatar(body.avatar);
      if (!v.ok) return err(c, 400, 'VALIDATION', v.reason);
      avatar = v.avatar;
    }
    try {
      await db.run(
        'UPDATE users SET username = ?, username_lower = ?, avatar = ?, updated_at = ? WHERE id = ?',
        [username, username ? username.toLowerCase() : null, avatar, Date.now(), user.id]);
    } catch (e: any) {
      if (String(e?.message ?? e).includes('UNIQUE'))
        return err(c, 409, 'USERNAME_TAKEN', '该用户 ID 已被占用，请更换其他 ID');
      throw e;
    }
    const fresh = await db.first('SELECT * FROM users WHERE id = ?', [user.id]);
    return ok(c, { user: await pubUser(db, fresh, c.env) });
  });
  // Community single-user initialization. Edition middleware already
  // rejects this on pro; the NOT EXISTS guard makes concurrent setups
  // safe (exactly one account can ever be created this way).
  app.post('/api/v1/auth/setup', async (c) => {
    const db = c.get('db');
    if (!(await rateLimit(db, `setup:${ipOf(c)}`, 10, 3600000)))
      return err(c, 429, 'RATE_LIMITED', '尝试过于频繁');
    const body = await parseBody(c);
    const parsed = registerSchema.omit({ inviteCode: true, inviteToken: true }).safeParse(body);
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    if (!(await verifyTurnstile(db, c.env, parsed.data.turnstileToken, ipOf(c))))
      return err(c, 400, 'TURNSTILE_FAILED', '人机验证失败');
    const count = await db.first('SELECT COUNT(*) AS n FROM users');
    if (count.n > 0) return err(c, 403, 'FORBIDDEN', '系统已初始化');
    const uGate = await usernameGate(c, parsed.data.username, { allowReserved: true });
    if (uGate) return uGate;
    const user = await createActiveUser(c, parsed.data, 'super_admin',
      { plan: 'enterprise', maxAccounts: -1, maxIdentities: -1, maxAssets: -1, canExport: true },
      { sql: 'NOT EXISTS (SELECT 1 FROM users)', params: [] });
    if (!user) return err(c, 403, 'FORBIDDEN', '系统已初始化');
    await writeAudit(c, user.id, 'login');
    const accessToken = await issueSession(c, db, c.env, user);
    return ok(c, { accessToken, user: await pubUser(db, user, c.env), plans: await plansPayload(db), encryptedDek: user.encrypted_dek, dekIv: user.dek_iv });
  });
  app.post('/api/v1/auth/login', async (c) => {
    const db = c.get('db');
    if (!(await rateLimit(db, `login:${ipOf(c)}`, 30, 900000)))
      return err(c, 429, 'RATE_LIMITED', '登录尝试过于频繁，请稍后再试');
    const body = await parseBody(c);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    if (!(await verifyTurnstile(c.get('db'), c.env, parsed.data.turnstileToken, ipOf(c))))
      return err(c, 400, 'TURNSTILE_FAILED', '人机验证失败');
    const user = await db.first('SELECT * FROM users WHERE email = ?', [parsed.data.email]);
    // Per-account lockout (env-tunable): LOGIN_MAX_ATTEMPTS failures
    // (default 5) lock for LOGIN_LOCKOUT_SECONDS (default 60s); twice
    // the threshold locks for at least 15 minutes. A correct password
    // during lockout is still rejected; success clears the counter.
    const maxAttempts = Math.max(1, parseInt(c.env.LOGIN_MAX_ATTEMPTS ?? '', 10) || 5);
    const lockoutSeconds = Math.max(1, parseInt(c.env.LOGIN_LOCKOUT_SECONDS ?? '', 10) || 60);
    if (user?.locked_until && user.locked_until > Date.now()) {
      const retryAfterSeconds = Math.ceil((user.locked_until - Date.now()) / 1000);
      return c.json({ ok: false, error: { code: 'ACCOUNT_LOCKED',
        message: `登录失败次数过多，请 ${retryAfterSeconds} 秒后再试`, retryAfterSeconds } }, 429);
    }
    const valid = user && user.status !== 'pending'
      ? await verifyAuth(parsed.data.authHash, user.auth_hash, user.auth_salt) : false;
    if (!valid) {
      if (user && user.status !== 'pending' && user.auth_hash) {
        // Atomic increment; the caller that crosses a threshold sets
        // the lock. Concurrent failures cannot lose counts.
        const row = await db.first(
          `UPDATE users SET failed_login_attempts = failed_login_attempts + 1
           WHERE id = ? RETURNING failed_login_attempts`, [user.id]);
        const attempts = row?.failed_login_attempts ?? 0;
        if (attempts >= maxAttempts) {
          const lockSeconds = attempts >= maxAttempts * 2
            ? Math.max(900, lockoutSeconds) : lockoutSeconds;
          await db.run('UPDATE users SET locked_until = ? WHERE id = ?',
            [Date.now() + lockSeconds * 1000, user.id]);
        }
      }
      return err(c, 401, 'INVALID_CREDENTIALS', '邮箱或主密码不正确');
    }
    if (user.status === 'frozen') return err(c, 403, 'ACCOUNT_DISABLED', '账号已被冻结');
    if (user.failed_login_attempts || user.locked_until)
      await db.run('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?', [user.id]);
    await writeAudit(c, user.id, 'login');
    // Optional pro second-factor challenge: when the hook returns a
    // payload, session issuance waits for that verification step.
    const challenge = hooks.loginChallenge
      ? await hooks.loginChallenge(db, user, c.env) : null;
    if (challenge) return ok(c, challenge);
    const accessToken = await issueSession(c, db, c.env, user);
    return ok(c, { accessToken, user: await pubUser(db, user, c.env),
                   plans: await plansPayload(db),
                   encryptedDek: user.encrypted_dek, dekIv: user.dek_iv });
  });
  app.post('/api/v1/auth/refresh', async (c) => {
    const db = c.get('db');
    const cookie = c.req.header('cookie') ?? '';
    const m = cookie.match(/refresh_token=([^;]+)/);
    if (!m) return err(c, 401, 'UNAUTHORIZED', '无刷新令牌');
    const sess = await db.first('SELECT * FROM sessions WHERE refresh_token_hash = ?', [await sha256Hex(m[1])]);
    if (!sess || sess.revoked_at || sess.expires_at <= Date.now())
      return err(c, 401, 'UNAUTHORIZED', '会话已失效');
    const user = await db.first('SELECT * FROM users WHERE id = ?', [sess.user_id]);
    if (!user || user.status !== 'active') return err(c, 403, 'ACCOUNT_DISABLED', '账号不可用');
    // Rotate atomically: only the caller that flips revoked_at from NULL
    // may mint the next session; a replayed/concurrent refresh loses.
    const rotated = await db.run(
      'UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL AND expires_at > ?',
      [Date.now(), sess.id, Date.now()]);
    if (!rotated.changes) return err(c, 401, 'UNAUTHORIZED', '会话已失效');
    // Quick-unlock/F5 goes through refresh, not login: record it as a login,
    // deduped to once per hour per device so silent rotation doesn't spam.
    try {
      const recent = await db.first(
        `SELECT id FROM audit_logs WHERE user_id = ? AND action = 'login'
         AND user_agent IS ? AND ip_address IS ? AND created_at > ? LIMIT 1`,
        [user.id, c.req.header('user-agent') ?? null,
         c.req.header('cf-connecting-ip') ?? null,
         Date.now() - 3600000]);
      if (!recent) await writeAudit(c, user.id, 'login');
    } catch (e) { console.error('[audit] refresh dedupe check failed', e); }
    const accessToken = await issueSession(c, db, c.env, user);
    return ok(c, { accessToken, user: await pubUser(db, user, c.env), plans: await plansPayload(db), encryptedDek: user.encrypted_dek, dekIv: user.dek_iv });
  });
  app.post('/api/v1/auth/logout', auth, async (c) => {
    const db = c.get('db');
    if (c.get('sessionId'))
      await db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [Date.now(), c.get('sessionId')]);
    clearCookie(c, c.env);
    return ok(c, { loggedOut: true });
  });
  // ---------- Sessions (device management) ----------
  app.get('/api/v1/auth/sessions', auth, async (c) => {
    // Listing devices is part of the security center module;
    // revoking (DELETE below) stays open so nobody is trapped.
    if (hooks.moduleGate) {
      const gate = await hooks.moduleGate(c, 'security_audit');
      if (gate) return gate;
    }
    const db = c.get('db');
    const rows = await db.all(
      `SELECT id, user_agent, ip_address, created_at, expires_at FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC, rowid DESC`,
      [c.get('userId'), Date.now()]);
    const sessions: SessionInfo[] = rows.map((r: any) => ({
      id: r.id, userAgent: r.user_agent, ipAddress: r.ip_address,
      createdAt: r.created_at, expiresAt: r.expires_at,
      current: r.id === c.get('sessionId'),
    }));
    return ok(c, { sessions });
  });
  // Registered before /sessions/:id so "others" is never treated as a session id.
  app.delete('/api/v1/auth/sessions/others', auth, async (c) => {
    const db = c.get('db');
    const now = Date.now();
    const r = await db.run(
      `UPDATE sessions SET revoked_at = ?
       WHERE user_id = ? AND id != ? AND revoked_at IS NULL AND expires_at > ?`,
      [now, c.get('userId'), c.get('sessionId') ?? '', now]);
    return ok(c, { revoked: r.changes });
  });
  app.delete('/api/v1/auth/sessions/:id', auth, async (c) => {
    const db = c.get('db');
    const id = c.req.param('id');
    // Ownership is part of the lookup: another user's session is indistinguishable
    // from a non-existent one (404 either way, no existence leak).
    const sess = await db.first('SELECT id FROM sessions WHERE id = ? AND user_id = ?',
      [id, c.get('userId')]);
    if (!sess) return err(c, 404, 'NOT_FOUND', '会话不存在');
    // Revoking the current session is allowed; the frontend handles the logout.
    // COALESCE keeps the original revoked_at if it was already revoked.
    await db.run('UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ? AND user_id = ?',
      [Date.now(), id, c.get('userId')]);
    return ok(c, { revoked: true });
  });
  // ---------- Breach check (k-anonymity prefix proxy) ----------
  // Client sends only the first 5 hex chars of a password hash;
  // the full hash never leaves the device. Pro gates via moduleGate
  // (string key like 'security_audit': breach_check is a pro-tier
  // module absent from the community registry, and moduleGate's
  // key is typed string, so core needs no cast).
  app.get('/api/v1/security/breach-prefix/:prefix', auth, async (c) => {
    if (hooks.moduleGate) {
      const gate = await hooks.moduleGate(c, 'breach_check');
      if (gate) return gate;
    }
    const prefix = c.req.param('prefix') ?? '';
    if (!/^[0-9A-Fa-f]{5}$/.test(prefix))
      return err(c, 400, 'VALIDATION', '参数不合法');
    if (!(await rateLimit(c.get('db'), `breach:${c.get('userId')}`, 120, 3600000)))
      return err(c, 429, 'RATE_LIMITED', '检测过于频繁，请稍后再试');
    let res: Response;
    try {
      res = await fetch(
        `https://api.pwnedpasswords.com/range/${prefix.toUpperCase()}`,
        { headers: { 'Add-Padding': 'true' },
          cf: { cacheTtl: 86400, cacheEverything: true } } as any);
    } catch {
      return err(c, 502, 'UPSTREAM', '检测服务暂不可用，请稍后再试');
    }
    if (!res.ok)
      return err(c, 502, 'UPSTREAM', '检测服务暂不可用，请稍后再试');
    return ok(c, { prefix: prefix.toUpperCase(), range: await res.text() });
  });
  // ---------- Personal security audit log ----------
  app.get('/api/v1/auth/audit-logs', auth, async (c) => {
    if (hooks.moduleGate) {
      const gate = await hooks.moduleGate(c, 'security_audit');
      if (gate) return gate;
    }
    const db = c.get('db');
    const rows = await db.all(
      `SELECT id, action, ip_address, user_agent, created_at FROM audit_logs
       WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20`,
      [c.get('userId')]);
    return ok(c, { logs: rows.map((r: any) => ({
      id: r.id, action: r.action, ipAddress: r.ip_address,
      userAgent: r.user_agent, createdAt: r.created_at })) });
  });
  // Client-reported events are restricted to plaintext export (the export
  // itself happens locally after master-password re-verification; no vault
  // content is sent, only the fact that an export was verified).
  app.post('/api/v1/auth/audit-logs', auth, async (c) => {
    const parsed = z.object({ action: z.literal('export_plaintext') }).safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    if (!(await rateLimit(c.get('db'), `audit:${c.get('userId')}`, 120, 3600000)))
      return err(c, 429, 'RATE_LIMITED', '上报过于频繁');
    await writeAudit(c, c.get('userId'), 'export_plaintext');
    return ok(c, { recorded: true });
  });
  app.post('/api/v1/auth/change-password', auth, async (c) => {
    const db = c.get('db');
    const body = await parseBody(c);
    const schema = z.object({
      oldAuthHash: z.string().min(1), newAuthHash: z.string().min(1), newKdfSalt: z.string().min(1),
      newKdfIterations: z.number().int().min(100000).max(2000000),
      newEncryptedDek: z.string().min(1), newDekIv: z.string().min(1),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    const user = c.get('user');
    if (!(await verifyAuth(parsed.data.oldAuthHash, user.auth_hash, user.auth_salt)))
      return err(c, 401, 'INVALID_CREDENTIALS', '旧主密码不正确');
    const { hash, salt } = await hashAuth(parsed.data.newAuthHash);
    const stmts: Stmt[] = [
      { sql: `UPDATE users SET auth_hash=?, auth_salt=?, kdf_salt=?, kdf_iterations=?,
              encrypted_dek=?, dek_iv=?, token_version = token_version + 1, updated_at=? WHERE id=?`,
        params: [hash, salt, parsed.data.newKdfSalt, parsed.data.newKdfIterations,
                 parsed.data.newEncryptedDek, parsed.data.newDekIv, Date.now(), user.id] },
      { sql: 'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL',
        params: [Date.now(), user.id, c.get('sessionId') ?? ''] },
    ];
    await db.batch(stmts);
    await writeAudit(c, user.id, 'change_password');
    // The tv bump invalidates the caller's current JWT too; hand back a
    // fresh one bound to the surviving session (additive field — older
    // clients recover via refresh instead).
    const fresh = await db.first('SELECT * FROM users WHERE id = ?', [user.id]);
    const accessToken = await signAccessToken(c.env, fresh, c.get('sessionId'));
    return ok(c, { changed: true, accessToken });
  });
  // Optional hosted-edition vault storage intercept (generic hook;
  // unset in community, core handlers below run unchanged).
  const vaultIntercept = async (c: any, next: any) => {
    const fn = (hooks as any).vaultIntercept;
    if (!fn) return next();
    let res: any = null;
    const authRes = await auth(c, async () => {
      c.__hooks = hooks; res = await fn(c);
    });
    if (authRes) return authRes;
    if (res) return res;
    return next();
  };
  app.use('/api/v1/vault/*', vaultIntercept);
  app.use('/api/v1/trash/*', vaultIntercept);
  // ---------- Vault sync & CRUD ----------
  const mapRecord = (r: any) => ({
    id: r.id, encryptedBlob: r.encrypted_blob, iv: r.iv, version: r.version, revision: r.revision,
    deletedAt: r.deleted_at, purgeAt: r.purge_at, createdAt: r.created_at, updatedAt: r.updated_at,
  });
  app.get('/api/v1/vault/sync', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const syncExtras = hooks.onSync
      ? await hooks.onSync(db, user, c.env)
      : { unreadCount: 0, notifications: [], announcements: [] };
    const since = Math.max(0, parseInt(c.req.query('since') ?? '0', 10) || 0);
    const [accounts, identities, links, assets, tombstones] = await Promise.all([
      db.all('SELECT * FROM vault_accounts WHERE user_id = ? AND revision > ? ORDER BY revision', [user.id, since]),
      db.all('SELECT * FROM vault_identities WHERE user_id = ? AND revision > ? ORDER BY revision', [user.id, since]),
      db.all('SELECT * FROM identity_accounts WHERE user_id = ? AND revision > ? ORDER BY revision', [user.id, since]),
      db.all('SELECT * FROM vault_assets WHERE user_id = ? AND revision > ? ORDER BY revision', [user.id, since]),
      db.all('SELECT * FROM sync_tombstones WHERE user_id = ? AND revision > ? ORDER BY revision', [user.id, since]),
    ]);
    return ok(c, {
      vaultRevision: user.vault_revision,
      // Latest quota/permissions ride every sync: admin changes apply on the
      // next foreground/sync without re-login.
      user: { ...(await pubUser(db, user, c.env)), encryptedPrefs: user.encrypted_prefs, prefsIv: user.prefs_iv },
      plans: await plansPayload(db),
      ...syncExtras,
      accounts: accounts.map(mapRecord), identities: identities.map(mapRecord),
      links: links.map((r: any) => ({ identityId: r.identity_id, accountId: r.account_id, revision: r.revision, createdAt: r.created_at })),
      assets: assets.map((r: any) => ({ ...mapRecord(r), ownerType: r.owner_type, ownerId: r.owner_id, deletedWithOwner: !!r.deleted_with_owner })),
      tombstones: tombstones.map((r: any) => ({ entityType: r.entity_type, entityId: r.entity_id, revision: r.revision })),
    });
  });
  app.put('/api/v1/vault/preferences', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const body = await parseBody(c);
    // 512K chars: prefs may carry a few <=20KB custom group icons.
    const schema = z.object({ encryptedPrefs: z.string().min(1).max(524288), prefsIv: z.string().min(1),
      trashRetentionDays: z.number().int().optional() });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    if (parsed.data.trashRetentionDays !== undefined && ![7, 15, 30, 90].includes(parsed.data.trashRetentionDays))
      return err(c, 400, 'VALIDATION', '回收站保留天数只能是 7/15/30/90');
    await db.run('UPDATE users SET encrypted_prefs = ?, prefs_iv = ?, trash_retention_days = COALESCE(?, trash_retention_days), updated_at = ? WHERE id = ?',
      [parsed.data.encryptedPrefs, parsed.data.prefsIv, parsed.data.trashRetentionDays ?? null, Date.now(), user.id]);
    return ok(c, { saved: true });
  });
  async function activeCount(db: Database, table: string, userId: string): Promise<number> {
    const r = await db.first(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ? AND deleted_at IS NULL`, [userId]);
    return r.n;
  }
  // Quota guard evaluated inside the INSERT itself, in the same batch
  // transaction as the revision bump: a pre-check alone races (parallel
  // creates all pass it, then all insert). `remaining` counts this row
  // plus the rows of the same batch that follow it, so a batch either
  // fits whole or inserts nothing. changes === 0 means quota refused.
  function quotaGuard(table: string, userId: string, limit: number, remaining: number) {
    if (limit === -1) return { sql: '', params: [] as unknown[] };
    return {
      sql: ` WHERE (SELECT COUNT(*) FROM ${table} WHERE user_id = ? AND deleted_at IS NULL) + ? <= ?`,
      params: [userId, remaining, limit] as unknown[],
    };
  }
  app.post('/api/v1/vault/accounts', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const parsed = createAccountSchema.safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    const d = parsed.data;
    if (blobTooBig(d.encryptedBlob)) return err(c, 413, 'VALIDATION', '单条密文超过 64KB');
    const effAcc = effectiveQuotas(user, (await planTemplates(db)).free).maxAccounts;
    if (effAcc !== -1 && (await activeCount(db, 'vault_accounts', user.id)) >= effAcc)
      return quotaErr(c, user, '账号', effAcc);
    const now = Date.now();
    const guard = quotaGuard('vault_accounts', user.id, effAcc, 1);
    const stmts: Stmt[] = [bumpRevisionStmt(user.id), {
      sql: `INSERT INTO vault_accounts (id,user_id,encrypted_blob,iv,version,revision,created_at,updated_at) SELECT ?,?,?,?,1,${REV_EXPR},?,?${guard.sql}`,
      params: [d.id, user.id, d.encryptedBlob, d.iv, user.id, now, now, ...guard.params],
    }];
    for (const identityId of d.identityIds ?? []) {
      const idn = await db.first('SELECT id FROM vault_identities WHERE id = ? AND user_id = ?', [identityId, user.id]);
      if (idn) stmts.push({
        sql: `INSERT OR IGNORE INTO identity_accounts (identity_id,account_id,user_id,revision,created_at) SELECT ?,?,?,${REV_EXPR},? WHERE EXISTS (SELECT 1 FROM vault_accounts WHERE id = ? AND user_id = ?)`,
        params: [identityId, d.id, user.id, user.id, now, d.id, user.id] });
    }
    let results: { changes: number }[];
    try { results = await db.batch(stmts); } catch { return err(c, 409, 'VALIDATION', '记录 ID 已存在'); }
    if (results[1].changes === 0) return quotaErr(c, user, '账号', effAcc);
    return ok(c, { id: d.id, vaultRevision: await currentRevision(db, user.id) }, 201);
  });
  async function updateRecord(c: any, table: string) {
    const db = c.get('db'); const user = c.get('user'); const id = c.req.param('id');
    const parsed = updateRecordSchema.safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    if (blobTooBig(parsed.data.encryptedBlob)) return err(c, 413, 'VALIDATION', '单条密文超过 64KB');
    const row = await db.first(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`, [id, user.id]);
    if (!row) return err(c, 404, 'NOT_FOUND', '记录不存在');
    if (row.version !== parsed.data.expectedVersion)
      return err(c, 409, 'VERSION_CONFLICT', '记录已被其他设备修改，请刷新后重试');
    // Atomic compare-and-swap: the version predicate is in the UPDATE itself,
    // so a concurrent writer between the check above and this write cannot
    // be silently overwritten (changes === 0 means we lost the race). The
    // revision bump rides the same batch; a lost CAS leaves an empty
    // revision, which a sync cursor may safely pass (no record bears it).
    const results = await db.batch([bumpRevisionStmt(user.id), {
      sql: `UPDATE ${table} SET encrypted_blob = ?, iv = ?, version = version + 1, revision = ${REV_EXPR}, updated_at = ? WHERE id = ? AND user_id = ? AND version = ?`,
      params: [parsed.data.encryptedBlob, parsed.data.iv, user.id, Date.now(), id, user.id, parsed.data.expectedVersion],
    }]);
    if (results[1].changes === 0)
      return err(c, 409, 'VERSION_CONFLICT', '记录已被其他设备修改，请刷新后重试');
    return ok(c, { id, version: row.version + 1, vaultRevision: await currentRevision(db, user.id) });
  }
  app.put('/api/v1/vault/accounts/:id', auth, (c) => updateRecord(c, 'vault_accounts'));
  app.put('/api/v1/vault/identities/:id', auth, (c) => updateRecord(c, 'vault_identities'));
  app.put('/api/v1/vault/assets/:id', auth, (c) => updateRecord(c, 'vault_assets'));
  app.post('/api/v1/vault/accounts/batch', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const parsed = batchAccountsSchema.safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法（单批最多 50 条）');
    const { action, items } = parsed.data;
    for (const it of items) if (blobTooBig(it.encryptedBlob)) return err(c, 413, 'VALIDATION', '单条密文超过 64KB');
    const now = Date.now();
    if (action === 'create') {
      const effBatch = effectiveQuotas(user, (await planTemplates(db)).free).maxAccounts;
      if (effBatch !== -1 &&
          (await activeCount(db, 'vault_accounts', user.id)) + items.length > effBatch)
        return quotaErr(c, user, '账号', effBatch);
      const stmts: Stmt[] = [bumpRevisionStmt(user.id), ...items.map((it, i) => {
        const guard = quotaGuard('vault_accounts', user.id, effBatch, items.length - i);
        return {
          sql: `INSERT INTO vault_accounts (id,user_id,encrypted_blob,iv,version,revision,created_at,updated_at) SELECT ?,?,?,?,1,${REV_EXPR},?,?${guard.sql}`,
          params: [it.id, user.id, it.encryptedBlob, it.iv, user.id, now, now, ...guard.params],
        };
      })];
      for (const it of items) for (const identityId of it.identityIds ?? []) {
        const idn = await db.first('SELECT id FROM vault_identities WHERE id = ? AND user_id = ?', [identityId, user.id]);
        if (idn) stmts.push({
          sql: `INSERT OR IGNORE INTO identity_accounts (identity_id,account_id,user_id,revision,created_at) SELECT ?,?,?,${REV_EXPR},? WHERE EXISTS (SELECT 1 FROM vault_accounts WHERE id = ? AND user_id = ?)`,
          params: [identityId, it.id, user.id, user.id, now, it.id, user.id] });
      }
      let results: { changes: number }[];
      try { results = await db.batch(stmts); } catch { return err(c, 409, 'VALIDATION', '存在重复记录 ID'); }
      if (items.some((_, i) => results[i + 1].changes === 0))
        return quotaErr(c, user, '账号', effBatch);
      return ok(c, { created: items.length, vaultRevision: await currentRevision(db, user.id) }, 201);
    }
    // update
    for (const it of items) {
      const row = await db.first('SELECT version FROM vault_accounts WHERE id = ? AND user_id = ?', [it.id, user.id]);
      if (!row) return err(c, 404, 'NOT_FOUND', '记录不存在');
      if (it.expectedVersion !== undefined && row.version !== it.expectedVersion)
        return err(c, 409, 'VERSION_CONFLICT', '记录已被其他设备修改，请刷新后重试');
    }
    // All-or-nothing CAS: every expected-version item carries a guard
    // counting rows that either still match their expected version or
    // were already applied by this batch (revision = this batch's
    // bumped revision, read via REV_EXPR). If any row moved since the
    // pre-check the guard fails for all of them, and the per-statement
    // changes surface the loss as 409 instead of a false 200.
    const expected = items.filter((it) => it.expectedVersion !== undefined);
    const guardSql = expected.length
      ? ` AND ((SELECT COUNT(*) FROM vault_accounts WHERE user_id = ? AND revision = ${REV_EXPR})
          + (SELECT COUNT(*) FROM vault_accounts WHERE user_id = ? AND revision <> ${REV_EXPR}
             AND (${expected.map(() => '(id = ? AND version = ?)').join(' OR ')}))) >= ?`
      : '';
    const guardParams: unknown[] = expected.length
      ? [user.id, user.id, user.id, user.id,
         ...expected.flatMap((it) => [it.id, it.expectedVersion]), expected.length]
      : [];
    const results = await db.batch([bumpRevisionStmt(user.id), ...items.map((it) => it.expectedVersion !== undefined ? {
      sql: `UPDATE vault_accounts SET encrypted_blob = ?, iv = ?, version = version + 1, revision = ${REV_EXPR}, updated_at = ? WHERE id = ? AND user_id = ? AND version = ?${guardSql}`,
      params: [it.encryptedBlob, it.iv, user.id, now, it.id, user.id, it.expectedVersion, ...guardParams],
    } : {
      sql: `UPDATE vault_accounts SET encrypted_blob = ?, iv = ?, version = version + 1, revision = ${REV_EXPR}, updated_at = ? WHERE id = ? AND user_id = ?`,
      params: [it.encryptedBlob, it.iv, user.id, now, it.id, user.id],
    })]);
    if (items.some((it, i) => it.expectedVersion !== undefined && results[i + 1].changes === 0))
      return err(c, 409, 'VERSION_CONFLICT', '记录已被其他设备修改，请刷新后重试');
    return ok(c, { updated: items.length, vaultRevision: await currentRevision(db, user.id) });
  });
  app.post('/api/v1/vault/identities', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const schema = z.object({ id: z.string().uuid(), encryptedBlob: z.string().min(1), iv: z.string().min(1),
      accountIds: z.array(z.string().uuid()).max(200).optional() });
    const parsed = schema.safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    if (blobTooBig(parsed.data.encryptedBlob)) return err(c, 413, 'VALIDATION', '单条密文超过 64KB');
    const effIdn = effectiveQuotas(user, (await planTemplates(db)).free).maxIdentities;
    if (effIdn !== -1 && (await activeCount(db, 'vault_identities', user.id)) >= effIdn)
      return quotaErr(c, user, '身份', effIdn);
    const now = Date.now();
    const guard = quotaGuard('vault_identities', user.id, effIdn, 1);
    const stmts: Stmt[] = [bumpRevisionStmt(user.id), {
      sql: `INSERT INTO vault_identities (id,user_id,encrypted_blob,iv,version,revision,created_at,updated_at) SELECT ?,?,?,?,1,${REV_EXPR},?,?${guard.sql}`,
      params: [parsed.data.id, user.id, parsed.data.encryptedBlob, parsed.data.iv, user.id, now, now, ...guard.params],
    }];
    for (const accountId of parsed.data.accountIds ?? []) {
      const acc = await db.first('SELECT id FROM vault_accounts WHERE id = ? AND user_id = ?', [accountId, user.id]);
      if (acc) stmts.push({
        sql: `INSERT OR IGNORE INTO identity_accounts (identity_id,account_id,user_id,revision,created_at) SELECT ?,?,?,${REV_EXPR},? WHERE EXISTS (SELECT 1 FROM vault_identities WHERE id = ? AND user_id = ?)`,
        params: [parsed.data.id, accountId, user.id, user.id, now, parsed.data.id, user.id] });
    }
    let results: { changes: number }[];
    try { results = await db.batch(stmts); } catch { return err(c, 409, 'VALIDATION', '记录 ID 已存在'); }
    if (results[1].changes === 0) return quotaErr(c, user, '身份', effIdn);
    return ok(c, { id: parsed.data.id, vaultRevision: await currentRevision(db, user.id) }, 201);
  });
  app.post('/api/v1/vault/identities/:id/links', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user'); const identityId = c.req.param('id');
    const schema = z.object({ addAccountIds: z.array(z.string().uuid()).max(200).optional(),
      removeAccountIds: z.array(z.string().uuid()).max(200).optional() });
    const parsed = schema.safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    const idn = await db.first('SELECT id FROM vault_identities WHERE id = ? AND user_id = ?', [identityId, user.id]);
    if (!idn) return err(c, 404, 'NOT_FOUND', '身份不存在');
    const now = Date.now();
    const stmts: Stmt[] = [bumpRevisionStmt(user.id)];
    for (const accountId of parsed.data.addAccountIds ?? []) {
      const acc = await db.first('SELECT id FROM vault_accounts WHERE id = ? AND user_id = ?', [accountId, user.id]);
      if (acc) stmts.push({
        sql: `INSERT OR IGNORE INTO identity_accounts (identity_id,account_id,user_id,revision,created_at) VALUES (?,?,?,${REV_EXPR},?)`,
        params: [identityId, accountId, user.id, user.id, now] });
    }
    for (const accountId of parsed.data.removeAccountIds ?? []) {
      stmts.push({ sql: 'DELETE FROM identity_accounts WHERE identity_id = ? AND account_id = ? AND user_id = ?',
        params: [identityId, accountId, user.id] });
      stmts.push({
        sql: `INSERT INTO sync_tombstones (id,user_id,entity_type,entity_id,revision,created_at) VALUES (?,?,?,?,${REV_EXPR},?)`,
        params: [crypto.randomUUID(), user.id, 'link', `${identityId}:${accountId}`, user.id, now] });
    }
    await db.batch(stmts);
    return ok(c, { vaultRevision: await currentRevision(db, user.id) });
  });
  app.post('/api/v1/vault/assets', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const schema = z.object({ id: z.string().uuid(), ownerType: z.enum(['account', 'identity']),
      ownerId: z.string().uuid(), encryptedBlob: z.string().min(1), iv: z.string().min(1) });
    const parsed = schema.safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    if (blobTooBig(parsed.data.encryptedBlob)) return err(c, 413, 'VALIDATION', '单条密文超过 64KB');
    const effAssets = effectiveQuotas(user, (await planTemplates(db)).free).maxAssets;
    if (effAssets !== -1 && (await activeCount(db, 'vault_assets', user.id)) >= effAssets)
      return quotaErr(c, user, '资产', effAssets);
    if (hooks.moduleGate) {
      const gate = await hooks.moduleGate(c, 'digital_assets');
      if (gate) return gate;
    }
    const table = parsed.data.ownerType === 'account' ? 'vault_accounts' : 'vault_identities';
    const owner = await db.first(`SELECT id FROM ${table} WHERE id = ? AND user_id = ?`, [parsed.data.ownerId, user.id]);
    if (!owner) return err(c, 404, 'NOT_FOUND', '归属对象不存在');
    const now = Date.now();
    const guard = quotaGuard('vault_assets', user.id, effAssets, 1);
    let results: { changes: number }[];
    try {
      results = await db.batch([bumpRevisionStmt(user.id), {
        sql: `INSERT INTO vault_assets (id,user_id,owner_type,owner_id,encrypted_blob,iv,version,revision,created_at,updated_at)
          SELECT ?,?,?,?,?,?,1,${REV_EXPR},?,?${guard.sql}`,
        params: [parsed.data.id, user.id, parsed.data.ownerType, parsed.data.ownerId,
          parsed.data.encryptedBlob, parsed.data.iv, user.id, now, now, ...guard.params],
      }]);
    } catch { return err(c, 409, 'VALIDATION', '记录 ID 已存在'); }
    if (results[1].changes === 0) return quotaErr(c, user, '资产', effAssets);
    return ok(c, { id: parsed.data.id, vaultRevision: await currentRevision(db, user.id) }, 201);
  });

  // ---------- Trash ----------
  const idList = z.array(z.string().uuid()).max(500).optional();
  app.post('/api/v1/trash/move', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const parsed = z.object({ accounts: idList, identities: idList, assets: idList }).safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    const now = Date.now(); const purgeAt = now + user.trash_retention_days * 86400000;
    const stmts: Stmt[] = [bumpRevisionStmt(user.id)];
    for (const id of parsed.data.accounts ?? []) {
      stmts.push({ sql: `UPDATE vault_accounts SET deleted_at=?, purge_at=?, revision=${REV_EXPR}, updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL`,
        params: [now, purgeAt, user.id, now, id, user.id] });
      stmts.push({ sql: `UPDATE vault_assets SET deleted_at=?, purge_at=?, deleted_with_owner=1, revision=${REV_EXPR}, updated_at=?
        WHERE owner_type='account' AND owner_id=? AND user_id=? AND deleted_at IS NULL`,
        params: [now, purgeAt, user.id, now, id, user.id] });
    }
    for (const id of parsed.data.identities ?? []) {
      stmts.push({ sql: `UPDATE vault_identities SET deleted_at=?, purge_at=?, revision=${REV_EXPR}, updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL`,
        params: [now, purgeAt, user.id, now, id, user.id] });
      stmts.push({ sql: `UPDATE vault_assets SET deleted_at=?, purge_at=?, deleted_with_owner=1, revision=${REV_EXPR}, updated_at=?
        WHERE owner_type='identity' AND owner_id=? AND user_id=? AND deleted_at IS NULL`,
        params: [now, purgeAt, user.id, now, id, user.id] });
    }
    for (const id of parsed.data.assets ?? []) {
      stmts.push({ sql: `UPDATE vault_assets SET deleted_at=?, purge_at=?, deleted_with_owner=0, revision=${REV_EXPR}, updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL`,
        params: [now, purgeAt, user.id, now, id, user.id] });
    }
    await db.batch(stmts);
    return ok(c, { vaultRevision: await currentRevision(db, user.id), purgeAt });
  });
  app.post('/api/v1/trash/restore', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const parsed = z.object({
      accounts: idList, identities: idList,
      assets: z.array(z.object({ id: z.string().uuid(),
        newOwnerType: z.enum(['account', 'identity']).optional(),
        newOwnerId: z.string().uuid().optional() })).max(500).optional(),
    }).safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    // quota check first
    const accIds = parsed.data.accounts ?? []; const idnIds = parsed.data.identities ?? [];
    const effRestore = effectiveQuotas(user, (await planTemplates(db)).free);
    if (accIds.length && effRestore.maxAccounts !== -1) {
      const active = await activeCount(db, 'vault_accounts', user.id);
      let restoring = 0;
      for (const id of accIds) {
        const r = await db.first('SELECT id FROM vault_accounts WHERE id=? AND user_id=? AND deleted_at IS NOT NULL', [id, user.id]);
        if (r) restoring++;
      }
      if (active + restoring > effRestore.maxAccounts)
        return planExpired(user)
          ? err(c, 403, 'QUOTA_EXCEEDED', `套餐已到期，现有数据可正常查看，续费后恢复新增（还原后将超过免费版账号上限 ${effRestore.maxAccounts}）`)
          : err(c, 403, 'QUOTA_EXCEEDED', `还原后将超过账号上限（${effRestore.maxAccounts}）`);
    }
    if (idnIds.length && effRestore.maxIdentities !== -1) {
      const active = await activeCount(db, 'vault_identities', user.id);
      let restoring = 0;
      for (const id of idnIds) {
        const r = await db.first('SELECT id FROM vault_identities WHERE id=? AND user_id=? AND deleted_at IS NOT NULL', [id, user.id]);
        if (r) restoring++;
      }
      if (active + restoring > effRestore.maxIdentities)
        return planExpired(user)
          ? err(c, 403, 'QUOTA_EXCEEDED', `套餐已到期，现有数据可正常查看，续费后恢复新增（还原后将超过免费版身份上限 ${effRestore.maxIdentities}）`)
          : err(c, 403, 'QUOTA_EXCEEDED', `还原后将超过身份上限（${effRestore.maxIdentities}）`);
    }
    if (effRestore.maxAssets !== -1) {
      const activeAssets = await activeCount(db, 'vault_assets', user.id);
      const explicitIds = (parsed.data.assets ?? []).map((a) => a.id);
      const ownerIds = [...accIds, ...idnIds];
      let restoringAssets = 0;
      const counted = new Set<string>();
      for (const id of explicitIds) {
        const r = await db.first('SELECT id FROM vault_assets WHERE id=? AND user_id=? AND deleted_at IS NOT NULL', [id, user.id]);
        if (r && !counted.has(id)) { counted.add(id); restoringAssets++; }
      }
      if (ownerIds.length) {
        const marks = ownerIds.map(() => '?').join(',');
        const kids = await db.all(
          `SELECT id FROM vault_assets WHERE user_id=? AND deleted_at IS NOT NULL AND deleted_with_owner=1 AND owner_id IN (${marks})`,
          [user.id, ...ownerIds]);
        for (const k of kids) if (!counted.has(k.id)) { counted.add(k.id); restoringAssets++; }
      }
      if (activeAssets + restoringAssets > effRestore.maxAssets)
        return planExpired(user)
          ? err(c, 403, 'QUOTA_EXCEEDED', `套餐已到期，现有数据可正常查看，续费后恢复新增（还原后将超过免费版资产上限 ${effRestore.maxAssets}）`)
          : err(c, 403, 'QUOTA_EXCEEDED', `还原后将超过资产上限（${effRestore.maxAssets}）`);
    }
    // orphan asset check
    for (const a of parsed.data.assets ?? []) {
      const asset = await db.first('SELECT * FROM vault_assets WHERE id=? AND user_id=? AND deleted_at IS NOT NULL', [a.id, user.id]);
      if (!asset) continue;
      if (a.newOwnerId && a.newOwnerType) {
        const table = a.newOwnerType === 'account' ? 'vault_accounts' : 'vault_identities';
        const owner = await db.first(`SELECT id FROM ${table} WHERE id=? AND user_id=? AND deleted_at IS NULL`, [a.newOwnerId, user.id]);
        if (!owner) return err(c, 400, 'ORPHAN_ASSET_NEEDS_OWNER', '新归属对象不存在或在回收站中');
      } else {
        const table = asset.owner_type === 'account' ? 'vault_accounts' : 'vault_identities';
        const owner = await db.first(`SELECT id, deleted_at FROM ${table} WHERE id=? AND user_id=?`, [asset.owner_id, user.id]);
        if (!owner) return err(c, 400, 'ORPHAN_ASSET_NEEDS_OWNER', '原所属对象已彻底删除，请重新选择归属');
        if (owner.deleted_at && !accIds.includes(asset.owner_id) && !idnIds.includes(asset.owner_id))
          return err(c, 400, 'ORPHAN_ASSET_NEEDS_OWNER', '原所属对象在回收站中，请先还原它或重新选择归属');
      }
    }
    const now = Date.now(); const stmts: Stmt[] = [bumpRevisionStmt(user.id)];
    for (const id of accIds) {
      stmts.push({ sql: `UPDATE vault_accounts SET deleted_at=NULL, purge_at=NULL, revision=${REV_EXPR}, updated_at=? WHERE id=? AND user_id=?`,
        params: [user.id, now, id, user.id] });
      stmts.push({ sql: `UPDATE vault_assets SET deleted_at=NULL, purge_at=NULL, deleted_with_owner=0, revision=${REV_EXPR}, updated_at=?
        WHERE owner_type='account' AND owner_id=? AND user_id=? AND deleted_with_owner=1`,
        params: [user.id, now, id, user.id] });
    }
    for (const id of idnIds) {
      stmts.push({ sql: `UPDATE vault_identities SET deleted_at=NULL, purge_at=NULL, revision=${REV_EXPR}, updated_at=? WHERE id=? AND user_id=?`,
        params: [user.id, now, id, user.id] });
      stmts.push({ sql: `UPDATE vault_assets SET deleted_at=NULL, purge_at=NULL, deleted_with_owner=0, revision=${REV_EXPR}, updated_at=?
        WHERE owner_type='identity' AND owner_id=? AND user_id=? AND deleted_with_owner=1`,
        params: [user.id, now, id, user.id] });
    }
    for (const a of parsed.data.assets ?? []) {
      if (a.newOwnerId && a.newOwnerType)
        stmts.push({ sql: `UPDATE vault_assets SET owner_type=?, owner_id=?, deleted_at=NULL, purge_at=NULL, deleted_with_owner=0, revision=${REV_EXPR}, updated_at=? WHERE id=? AND user_id=?`,
          params: [a.newOwnerType, a.newOwnerId, user.id, now, a.id, user.id] });
      else
        stmts.push({ sql: `UPDATE vault_assets SET deleted_at=NULL, purge_at=NULL, deleted_with_owner=0, revision=${REV_EXPR}, updated_at=? WHERE id=? AND user_id=?`,
          params: [user.id, now, a.id, user.id] });
    }
    await db.batch(stmts);
    return ok(c, { vaultRevision: await currentRevision(db, user.id) });
  });
  async function purgeRecords(c: any, accIds: string[], idnIds: string[], assetIds: string[]) {
    const db = c.get('db'); const user = c.get('user');
    const now = Date.now();
    const stmts: Stmt[] = [bumpRevisionStmt(user.id)];
    // Every tombstone and cascade delete is conditional on the record
    // actually being trashed at batch time. A stale trash list (another
    // device restored the record meanwhile) must not emit tombstones
    // for active records or delete a restored owner's active assets.
    const tomb = (type: string, table: string, id: string) => stmts.push({
      sql: `INSERT INTO sync_tombstones (id,user_id,entity_type,entity_id,revision,created_at)
        SELECT ?,?,?,?,${REV_EXPR},? FROM ${table} WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL`,
      params: [crypto.randomUUID(), user.id, type, id, user.id, now, id, user.id] });
    const tombKids = (ownerType: string, ownerTable: string, id: string) => stmts.push({
      sql: `INSERT INTO sync_tombstones (id,user_id,entity_type,entity_id,revision,created_at)
        SELECT lower(hex(randomblob(16))), ?, 'asset', a.id, ${REV_EXPR}, ?
        FROM vault_assets a JOIN ${ownerTable} o ON o.id = a.owner_id AND o.user_id = a.user_id
        WHERE a.owner_type = ? AND a.owner_id = ? AND a.user_id = ?
          AND (a.deleted_at IS NULL OR a.deleted_with_owner = 1)
          AND o.deleted_at IS NOT NULL`,
      params: [user.id, user.id, now, ownerType, id, user.id] });
    for (const id of accIds) { tombKids('account', 'vault_accounts', id); tomb('account', 'vault_accounts', id); }
    for (const id of idnIds) { tombKids('identity', 'vault_identities', id); tomb('identity', 'vault_identities', id); }
    for (const id of assetIds) tomb('asset', 'vault_assets', id);
    for (const id of assetIds)
      stmts.push({ sql: 'DELETE FROM vault_assets WHERE id=? AND user_id=? AND deleted_at IS NOT NULL', params: [id, user.id] });
    for (const id of accIds) {
      // Separately-trashed assets survive as orphans (spec 05 §4.2): restore prompts for new owner.
      stmts.push({ sql: `DELETE FROM vault_assets WHERE owner_type='account' AND owner_id=? AND user_id=?
          AND (deleted_at IS NULL OR deleted_with_owner=1)
          AND EXISTS (SELECT 1 FROM vault_accounts WHERE id=? AND user_id=? AND deleted_at IS NOT NULL)`,
        params: [id, user.id, id, user.id] });
      stmts.push({ sql: 'DELETE FROM vault_accounts WHERE id=? AND user_id=? AND deleted_at IS NOT NULL', params: [id, user.id] });
    }
    for (const id of idnIds) {
      stmts.push({ sql: `DELETE FROM vault_assets WHERE owner_type='identity' AND owner_id=? AND user_id=?
          AND (deleted_at IS NULL OR deleted_with_owner=1)
          AND EXISTS (SELECT 1 FROM vault_identities WHERE id=? AND user_id=? AND deleted_at IS NOT NULL)`,
        params: [id, user.id, id, user.id] });
      stmts.push({ sql: 'DELETE FROM vault_identities WHERE id=? AND user_id=? AND deleted_at IS NOT NULL', params: [id, user.id] });
    }
    await db.batch(stmts);
    return ok(c, { vaultRevision: await currentRevision(db, user.id) });
  }
  app.post('/api/v1/trash/purge', auth, async (c) => {
    const parsed = z.object({ accounts: idList, identities: idList, assets: idList }).safeParse(await parseBody(c));
    if (!parsed.success) return err(c, 400, 'VALIDATION', '参数不合法');
    return purgeRecords(c, parsed.data.accounts ?? [], parsed.data.identities ?? [], parsed.data.assets ?? []);
  });
  app.delete('/api/v1/trash/empty', auth, async (c) => {
    const db = c.get('db'); const user = c.get('user');
    const [a, i, s] = await Promise.all([
      db.all('SELECT id FROM vault_accounts WHERE user_id=? AND deleted_at IS NOT NULL', [user.id]),
      db.all('SELECT id FROM vault_identities WHERE user_id=? AND deleted_at IS NOT NULL', [user.id]),
      db.all('SELECT id FROM vault_assets WHERE user_id=? AND deleted_at IS NOT NULL', [user.id]),
    ]);
    return purgeRecords(c, a.map((x: any) => x.id), i.map((x: any) => x.id),
      s.map((x: any) => x.id));
  });

  registerProRoutes(app, { auth, hooks });
  return app;
}
