// Shared core context: helpers + middleware used by core routes and
// handed to pro route registration (edition.ts) as `ctx`. Core code
// must never import from ../pro — pro modules import from here.
import { SignJWT, jwtVerify } from 'jose';
import { edition, type Env } from '../env.js';
import type { Database } from '../db/adapter.js';
import type { EmailProvider } from '../services/mailer.js';
import {
  DEFAULT_PLAN_QUOTAS, DEFAULT_PLANS, PLAN_ID_RE, publicPlan,
  USERNAME_RE, RESERVED_USERNAMES,
} from '@facetvault/shared';
import type { UpgradeNotice, AuditAction, PlanQuota, PlanQuotaTemplates, PlanDefinition } from '@facetvault/shared';
import type { Hono } from 'hono';

export type Ctx = { Bindings: Env; Variables: { db: Database; userId: string; role: string; sessionId?: string; user: any } };
export type App = Hono<Ctx>;
export type Middleware = (c: any, next: any) => Promise<any>;

/** Optional pro hooks into core flows. registerProRoutes fills these;
 *  in the community export edition.ts is an empty shell, hooks stay
 *  unset and core flows degrade to no-notification behaviour. */
export interface ProHooks {
  /** Extra fields spread into GET /vault/sync (notifications). */
  onSync?: (db: Database, user: any, env: Env) => Promise<Record<string, unknown>>;
  /** Best-effort in-app notification write. */
  notify?: (db: Database, userId: string, type: string, title: string, body: string, dedupeKey: string | undefined, env: Env) => Promise<void>;
  /** Optional extra login challenge (pro second factor). Returning a
   *  payload short-circuits session issuance; null = login completes. */
  loginChallenge?: (db: Database, user: any, env: Env) => Promise<Record<string, unknown> | null>;
  /** Extra fields merged into the public user object (pro-only flags). */
  decorateUser?: (db: Database, user: any, env: Env) => Promise<Record<string, unknown>>;
  /** Module gate for core routes (hosted plans): returns a 403
   *  response when the caller's plan lacks the module, else null.
   *  Unset in community — every core module is enabled there. */
  moduleGate?: (c: any, key: string) => Promise<any | null>;
}
/** Singleton filled by edition.ts registerProRoutes; pubUser reads it so
 *  every call site decorates consistently. Empty in community export. */
export const proHooks: ProHooks = {};
export interface ProContext { auth: Middleware; hooks: ProHooks }

export const enc = new TextEncoder();
export function toB64(bytes: Uint8Array): string {
  let s = ''; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}
export function fromB64(b64: string): Uint8Array {
  const bin = atob(b64); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const b64url = (b: Uint8Array) => toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export async function sha256Hex(s: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}
async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256));
}
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
export async function hashAuth(authHash: string): Promise<{ hash: string; salt: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(authHash, salt, 10000);
  return { hash: toB64(bits), salt: toB64(salt) };
}
export async function verifyAuth(authHash: string, storedHash: string | null, storedSalt: string | null): Promise<boolean> {
  if (!storedHash || !storedSalt) return false;
  const bits = await pbkdf2(authHash, fromB64(storedSalt), 10000);
  return constantTimeEqual(bits, fromB64(storedHash));
}
async function serverKey(env: Env): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(env.SERVER_ENCRYPTION_KEY));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
export async function encryptServer(env: Env, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await serverKey(env), enc.encode(plain)));
  return `${toB64(iv)}:${toB64(cipher)}`;
}
export async function decryptServer(env: Env, stored: string): Promise<string> {
  const [iv, cipher] = stored.split(':');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) as BufferSource }, await serverKey(env), fromB64(cipher) as BufferSource);
  return new TextDecoder().decode(plain);
}
export async function pseudoSalt(env: Env, email: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SERVER_ENCRYPTION_KEY),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(email.toLowerCase())));
  return toB64(sig.slice(0, 16));
}

export function err(c: any, status: number, code: string, message: string) {
  return c.json({ ok: false, error: { code, message } }, status);
}
export const ok = (c: any, data: any, status = 200) => c.json({ ok: true, data }, status);
export const FREE_MAX_ACCOUNTS = DEFAULT_PLAN_QUOTAS.free.maxAccounts;
export const FREE_MAX_IDENTITIES = DEFAULT_PLAN_QUOTAS.free.maxIdentities;
export const FREE_MAX_ASSETS = DEFAULT_PLAN_QUOTAS.free.maxAssets;
/** Paid plan past expiry falls back to the free template for create/restore
 *  only. Existing over-quota rows are never deleted or hidden. */
export function planExpired(u: any, now = Date.now()): boolean {
  return u.plan !== 'free' && u.plan_expires_at !== null && u.plan_expires_at !== undefined
    && u.plan_expires_at < now;
}
const capQuota = (own: number, cap: number) =>
  own === -1 ? cap : cap === -1 ? own : Math.min(own, cap);
export function effectiveQuotas(u: any, free: PlanQuota = DEFAULT_PLAN_QUOTAS.free, now = Date.now()):
  { maxAccounts: number; maxIdentities: number; maxAssets: number; expired: boolean } {
  const expired = planExpired(u, now);
  const own = { maxAccounts: u.max_accounts, maxIdentities: u.max_identities,
    maxAssets: u.max_assets ?? FREE_MAX_ASSETS };
  if (!expired) return { ...own, expired };
  return {
    maxAccounts: capQuota(own.maxAccounts, free.maxAccounts),
    maxIdentities: capQuota(own.maxIdentities, free.maxIdentities),
    maxAssets: capQuota(own.maxAssets, free.maxAssets),
    expired,
  };
}
export function sanitizeQuota(v: any, fallback: PlanQuota): PlanQuota {
  const n = (x: any, d: number) => Number.isInteger(x) && x >= -1 ? x : d;
  return { maxAccounts: n(v?.maxAccounts, fallback.maxAccounts),
    maxIdentities: n(v?.maxIdentities, fallback.maxIdentities),
    maxAssets: n(v?.maxAssets, fallback.maxAssets) };
}
const PLAN_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
/** Validate one stored/submitted plan. Returns null on any malformed field
 *  (bad id/name/color/quota) so callers can reject or fall back cleanly. */
export function sanitizePlan(v: any): PlanDefinition | null {
  if (!v || typeof v !== 'object') return null;
  if (typeof v.id !== 'string' || !PLAN_ID_RE.test(v.id)) return null;
  const name = typeof v.name === 'string' ? v.name.trim() : '';
  if (!name || name.length > 40) return null;
  if (typeof v.color !== 'string' || !PLAN_COLOR_RE.test(v.color)) return null;
  const q = (x: any) => Number.isInteger(x) && x >= -1 && x <= 1000000;
  if (!q(v.maxAccounts) || !q(v.maxIdentities) || !q(v.maxAssets)) return null;
  const dflt = DEFAULT_PLANS.find((x) => x.id === v.id);
  // defaultDurationDays: absent/null = permanent; else int 1..36500.
  const dur = v.defaultDurationDays;
  if (dur !== undefined && dur !== null
    && !(Number.isInteger(dur) && dur >= 1 && dur <= 36500)) return null;
  const desc = v.description === undefined ? '' : v.description;
  if (typeof desc !== 'string' || desc.length > 200) return null;
  // Billing presentation fields (optional; pre-existing stored plans lack
  // them and sanitize to '' / [] / isPublic=true / isRecommended=false).
  const text = (x: any, max: number) => x === undefined ? '' :
    (typeof x === 'string' && x.length <= max ? x.trim() : null);
  const priceText = text(v.priceText, 40);
  const billingCycleLabel = text(v.billingCycleLabel, 40);
  const purchaseUrl = text(v.purchaseUrl, 2048);
  if (priceText === null || billingCycleLabel === null || purchaseUrl === null) return null;
  if (purchaseUrl) {
    try {
      const u = new URL(purchaseUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    } catch { return null; }
  }
  let features: string[] = [];
  if (v.features !== undefined) {
    if (!Array.isArray(v.features) || v.features.length > 20
      || v.features.some((f: any) => typeof f !== 'string' || f.length > 80)) return null;
    features = v.features.map((f: string) => f.trim()).filter(Boolean);
  }
  return { id: v.id, name, color: v.color.toLowerCase(),
    maxAccounts: v.maxAccounts, maxIdentities: v.maxIdentities, maxAssets: v.maxAssets,
    defaultCanExport: typeof v.defaultCanExport === 'boolean' ? v.defaultCanExport : dflt?.defaultCanExport ?? true,
    defaultForce2fa: typeof v.defaultForce2fa === 'boolean' ? v.defaultForce2fa : dflt?.defaultForce2fa ?? false,
    defaultDurationDays: dur ?? null,
    // Presentation copy: stored plans seeded before copy existed carry
    // empty fields — fall back to the built-in seed copy so the pricing
    // page never renders blank (admin edits with real copy win).
    description: desc.trim() || dflt?.description || '',
    priceText: priceText || dflt?.priceText || '',
    billingCycleLabel: billingCycleLabel || dflt?.billingCycleLabel || '',
    purchaseUrl, features: features.length ? features : [...(dflt?.features ?? [])],
    isPublic: typeof v.isPublic === 'boolean' ? v.isPublic : true,
    isRecommended: typeof v.isRecommended === 'boolean' ? v.isRecommended : dflt?.isRecommended ?? false };
}
/** Dynamic plan list (system_settings 'plans'). Migration: when no valid
 *  plans are stored yet, generate free/pro/enterprise from the legacy
 *  plan_quota_templates (or built-in defaults) — read-only generation, the
 *  first admin save persists 'plans'. 'free' is always present. */
export async function loadPlans(db: Database): Promise<PlanDefinition[]> {
  const stored = await getSetting(db, 'plans', null);
  if (Array.isArray(stored) && stored.length) {
    const seen = new Set<string>(); const plans: PlanDefinition[] = [];
    for (const raw of stored.slice(0, 50)) {
      const plan = sanitizePlan(raw);
      if (plan && !seen.has(plan.id)) { seen.add(plan.id); plans.push(plan); }
    }
    if (plans.length) {
      if (!seen.has('free')) plans.unshift({ ...DEFAULT_PLANS[0] });
      return plans;
    }
  }
  const templates = await getSetting(db, 'plan_quota_templates', null);
  return DEFAULT_PLANS.map((d) => ({
    ...d, ...sanitizeQuota(templates?.[d.id], DEFAULT_PLAN_QUOTAS[d.id as keyof PlanQuotaTemplates]),
  }));
}
export const freePlanOf = (plans: PlanDefinition[]) =>
  plans.find((x) => x.id === 'free') ?? DEFAULT_PLANS[0];
export const planNameOf = (plans: PlanDefinition[], id: string) =>
  plans.find((x) => x.id === id)?.name
  ?? DEFAULT_PLANS.find((x) => x.id === id)?.name ?? id;
export const plansPayload = async (db: Database) => (await loadPlans(db)).map(publicPlan);
export function templatesFromPlans(plans: PlanDefinition[]): PlanQuotaTemplates {
  const pick = (id: string) => {
    const plan = plans.find((x) => x.id === id);
    const d = DEFAULT_PLAN_QUOTAS[id as keyof PlanQuotaTemplates];
    return plan ? { maxAccounts: plan.maxAccounts, maxIdentities: plan.maxIdentities, maxAssets: plan.maxAssets } : { ...d };
  };
  return { free: pick('free'), pro: pick('pro'), enterprise: pick('enterprise') };
}
/** Legacy template view derived from the dynamic plans (free = expiry
 *  downgrade / new-user default quotas). Kept for internal callers. */
export async function planTemplates(db: Database): Promise<PlanQuotaTemplates> {
  return templatesFromPlans(await loadPlans(db));
}
export function publicUser(u: any, free: PlanQuota = DEFAULT_PLAN_QUOTAS.free) {
  const eff = effectiveQuotas(u, free);
  return {
    id: u.id, email: u.email, username: u.username ?? null, avatar: u.avatar ?? null,
    role: u.role, status: u.status, plan: u.plan,
    planExpiresAt: u.plan_expires_at, maxAccounts: u.max_accounts, maxIdentities: u.max_identities,
    maxAssets: u.max_assets ?? FREE_MAX_ASSETS,
    canExport: !!u.can_export,
    trashRetentionDays: u.trash_retention_days,
    planExpired: eff.expired, effectiveMaxAccounts: eff.maxAccounts,
    effectiveMaxIdentities: eff.maxIdentities, effectiveMaxAssets: eff.maxAssets,
  };
}
export async function pubUser(db: Database, u: any, env?: Env) {
  const base = publicUser(u, (await planTemplates(db)).free);
  if (!proHooks.decorateUser) return base;
  try {
    return { ...base, ...(await proHooks.decorateUser(db, u, env as Env)) };
  } catch (e) {
    console.error('[pubUser] decorate failed', e);
    return base;
  }
}
// ---------- Notifications (non-sensitive system events only) ----------
export async function getSetting(db: Database, key: string, fallback: any): Promise<any> {
  const r = await db.first('SELECT value FROM system_settings WHERE key = ?', [key]);
  if (!r) return fallback;
  try { return JSON.parse(r.value); } catch { return fallback; }
}
export async function setSetting(db: Database, key: string, value: any) {
  await db.run(
    'INSERT INTO system_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
    [key, JSON.stringify(value), Date.now()]);
}
// upgrade_notice stored shape is {text,url}; admin reads it back verbatim-ish
// (trimmed), while the public config only emits a notice that is safe to show:
// non-empty text within the limit and an empty or http(s) URL.
export function storedUpgradeNotice(v: any): UpgradeNotice {
  if (!v || typeof v !== 'object') return { text: '', url: '' };
  return {
    text: typeof v.text === 'string' ? v.text.trim() : '',
    url: typeof v.url === 'string' ? v.url.trim() : '',
  };
}
export function publicUpgradeNotice(v: any): UpgradeNotice | null {
  const n = storedUpgradeNotice(v);
  if (!n.text || n.text.length > 500) return null;
  if (n.url) {
    try {
      const p = new URL(n.url);
      if (p.protocol !== 'http:' && p.protocol !== 'https:') return null;
    } catch { return null; }
  }
  return n;
}
export async function emailProvider(db: Database, env: Env): Promise<EmailProvider> {
  const s = await getSetting(db, 'email_provider', { enabled: false });
  let apiKey: string | undefined;
  if (s.api_key_enc) { try { apiKey = await decryptServer(env, s.api_key_enc); } catch { apiKey = undefined; } }
  return { enabled: !!s.enabled, apiKey, from: s.from };
}
/** Atomic fixed-window limiter: one upsert increments (or resets an
 *  expired window) and RETURNING yields the post-increment count, so
 *  concurrent callers can never all read the same pre-increment value. */
export async function rateLimit(db: Database, key: string, limit: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const row = await db.first(
    `INSERT INTO rate_limits (key,count,window_start,expires_at) VALUES (?,1,?,?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.expires_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.expires_at <= ? THEN excluded.window_start ELSE rate_limits.window_start END,
       expires_at = CASE WHEN rate_limits.expires_at <= ? THEN excluded.expires_at ELSE rate_limits.expires_at END
     RETURNING count`,
    [key, now, now + windowMs, now, now, now]);
  return !!row && row.count <= limit;
}
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';
export const TURNSTILE_TEST_SECRET_KEY = '1x0000000000000000000000000000000AA';
export type TurnstileMode = 'off' | 'test' | 'live';
export interface TurnstileConfig { enabled: boolean; mode: TurnstileMode; siteKey: string | null; secretKey: string | null; forcedOff: boolean; }
/** Stored shape: system_settings 'turnstile' = {mode, siteKey, secretKeyEnc}.
 *  Default when unset: env test pair -> test, env formal pair -> live, else off.
 *  Test mode never overwrites stored formal keys. Secret never returned. */
export async function resolveTurnstileConfig(db: Database, env: Env): Promise<TurnstileConfig> {
  // Community edition: Turnstile is configured purely from env; any
  // stored pro configuration is ignored (admin settings are gated off).
  const stored = edition(env) === 'community' ? null : await getSetting(db, 'turnstile', null);
  const envSite = env.TURNSTILE_SITE_KEY?.trim() || null;
  const envSecret = env.TURNSTILE_SECRET_KEY?.trim() || null;
  let mode: TurnstileMode;
  if (stored && ['off','test','live'].includes(stored.mode)) mode = stored.mode;
  else if (envSite === TURNSTILE_TEST_SITE_KEY && envSecret === TURNSTILE_TEST_SECRET_KEY) mode = 'test';
  else if (envSite && envSecret) mode = 'live';
  else mode = 'off';
  if (env.TURNSTILE_FORCE_OFF === 'true' || env.TURNSTILE_FORCE_OFF === '1')
    return { enabled: false, mode: 'off', siteKey: null, secretKey: null, forcedOff: true };
  if (mode === 'off') return { enabled: false, mode, siteKey: null, secretKey: null, forcedOff: false };
  if (mode === 'test') return { enabled: true, mode, siteKey: TURNSTILE_TEST_SITE_KEY, secretKey: TURNSTILE_TEST_SECRET_KEY, forcedOff: false };
  // Live mode fails CLOSED: it stays enabled even when keys are missing,
  // undecryptable, or only the env *test* pair is present (test keys must
  // never masquerade as a live fallback). verifyTurnstile then rejects.
  const envSiteLive = envSite && envSite !== TURNSTILE_TEST_SITE_KEY ? envSite : null;
  const envSecretLive = envSecret && envSecret !== TURNSTILE_TEST_SECRET_KEY ? envSecret : null;
  const storedSite = typeof stored?.siteKey === 'string' ? stored.siteKey.trim() : '';
  const siteKey = (storedSite && storedSite !== TURNSTILE_TEST_SITE_KEY ? storedSite : null) || envSiteLive;
  let secretKey: string | null = null;
  if (stored?.secretKeyEnc) { try { secretKey = await decryptServer(env, stored.secretKeyEnc); } catch { secretKey = null; } }
  if (secretKey === TURNSTILE_TEST_SECRET_KEY) secretKey = null;
  secretKey = secretKey || envSecretLive;
  return { enabled: true, mode, siteKey: siteKey || null, secretKey, forcedOff: false };
}
export async function verifyTurnstile(db: Database, env: Env, token: string | undefined, ip: string): Promise<boolean> {
  const cfg = await resolveTurnstileConfig(db, env);
  if (!cfg.enabled) return true;
  if (!cfg.secretKey) return false; // live but misconfigured: fail closed
  if (!token) return false;
  try {
    const body = new FormData();
    body.set('secret', cfg.secretKey);
    body.set('response', token);
    if (ip) body.set('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const j: any = await r.json();
    return !!j.success;
  } catch { return false; }
}
export function blobTooBig(b64: string): boolean { return Math.floor((b64.length * 3) / 4) > 65536; }
/** Revision allocation must be atomic with the record write it labels.
 *  Bumping users.vault_revision in a separate statement first lets a
 *  second device sync inside the window, store the new cursor, and
 *  permanently skip the not-yet-stored record. So writers put
 *  bumpRevisionStmt() first in the same db.batch as their record
 *  statements and stamp records with REV_EXPR (param: userId), which
 *  reads the just-bumped value inside the batch transaction. A sync
 *  then sees either the whole write or none of it. */
export const REV_EXPR = '(SELECT vault_revision FROM users WHERE id = ?)';
export function bumpRevisionStmt(userId: string): { sql: string; params: unknown[] } {
  return {
    sql: 'UPDATE users SET vault_revision = vault_revision + 1, updated_at = ? WHERE id = ?',
    params: [Date.now(), userId],
  };
}
/** Read-back for response payloads only; may include a concurrent
 *  writer's later bump. Clients must take their sync cursor from
 *  GET /vault/sync, never from a write response. */
export async function currentRevision(db: Database, userId: string): Promise<number> {
  const u = await db.first('SELECT vault_revision FROM users WHERE id = ?', [userId]);
  return u?.vault_revision ?? 0;
}
export async function issueSession(c: any, db: Database, env: Env, user: any) {
  const refresh = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const sessionId = crypto.randomUUID();
  const now = Date.now();
  await db.run('INSERT INTO sessions (id,user_id,refresh_token_hash,user_agent,ip_address,expires_at,created_at) VALUES (?,?,?,?,?,?,?)',
    [sessionId, user.id, await sha256Hex(refresh), c.req.header('user-agent') ?? null,
     c.req.header('cf-connecting-ip') ?? null, now + 30 * 86400000, now]);
  const sameSite = env.COOKIE_SAME_SITE === 'None' ? 'None' : 'Strict';
  c.header('Set-Cookie',
    `refresh_token=${refresh}; HttpOnly; Secure; SameSite=${sameSite}; Path=/api/v1/auth; Max-Age=${30 * 86400}`);
  return signAccessToken(env, user, sessionId);
}
/** Access JWT. `tv` is the user's token_version at mint time; auth
 *  rejects any token whose tv no longer matches (password change,
 *  freeze, role change, admin credential reset all bump token_version).
 *  Pre-0008 tokens carry no tv and are rejected — the refresh cookie
 *  silently mints a fresh one, so users are not logged out. */
export async function signAccessToken(env: Env, user: any, sessionId?: string) {
  return new SignJWT({ role: user.role, sid: sessionId, tv: user.token_version ?? 1 })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(user.id)
    .setIssuedAt().setExpirationTime('15m').sign(enc.encode(env.JWT_SECRET));
}
export function clearCookie(c: any, env: Env) {
  const sameSite = env.COOKIE_SAME_SITE === 'None' ? 'None' : 'Strict';
  c.header('Set-Cookie', `refresh_token=; HttpOnly; Secure; SameSite=${sameSite}; Path=/api/v1/auth; Max-Age=0`);
}
export function parseBody(c: any) { return c.req.json().catch(() => null); }

export const auth = async (c: any, next: any) => {
  const header = c.req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return err(c, 401, 'UNAUTHORIZED', '未登录');
  let payload: any;
  try {
    ({ payload } = await jwtVerify(token, enc.encode(c.env.JWT_SECRET)));
  } catch { return err(c, 401, 'UNAUTHORIZED', '登录已过期'); }
  const db = c.get('db');
  const user = await db.first('SELECT * FROM users WHERE id = ?', [payload.sub]);
  if (!user) return err(c, 401, 'UNAUTHORIZED', '用户不存在');
  if (user.status === 'frozen') return err(c, 403, 'ACCOUNT_DISABLED', '账号已被冻结');
  if (user.status !== 'active') return err(c, 403, 'FORBIDDEN', '账号未激活');
  // Token-version epoch: password change / freeze / role change /
  // admin credential reset bump token_version, killing every older JWT
  // (including pre-0008 tokens that carry no tv claim at all).
  if (payload.tv !== (user.token_version ?? 1))
    return err(c, 401, 'UNAUTHORIZED', '登录已过期');
  if (payload.sid) {
    const sess = await db.first('SELECT * FROM sessions WHERE id = ?', [payload.sid]);
    if (!sess || sess.revoked_at || sess.expires_at <= Date.now())
      return err(c, 401, 'UNAUTHORIZED', '会话已失效');
  }
  c.set('userId', user.id); c.set('role', user.role); c.set('sessionId', payload.sid);
  c.set('user', user);
  await next();
};
// RBAC tiers: user < support < ops_admin < super_admin. The role is
// read from the DB row in `auth`, never trusted from the JWT claim.
export const ROLE_RANK: Record<string, number> = { user: 0, support: 1, ops_admin: 2, super_admin: 3 };
export const roleRank = (role: string) => ROLE_RANK[role] ?? 0;
export const requireRole = (min: 'support' | 'ops_admin' | 'super_admin') =>
  async (c: any, next: any) => {
    if (roleRank(c.get('role')) < ROLE_RANK[min])
      return err(c, 403, 'FORBIDDEN', '权限不足');
    await next();
  };

export const pageParams = (c: any, def: number, max: number) => ({
  page: Math.max(1, parseInt(c.req.query('page') ?? '1', 10) || 1),
  limit: Math.min(max, Math.max(1, parseInt(c.req.query('limit') ?? String(def), 10) || def)),
});

// Only Cloudflare's connecting-IP header is trustworthy; X-Forwarded-For
// is client-controlled and must never key rate limits or audit rows.
export const ipOf = (c: any) => c.req.header('cf-connecting-ip') ?? 'local';
// Personal security audit trail. Best-effort: an audit write must never
// break login/password change (e.g. during the migration rollout window).
export async function writeAudit(c: any, userId: string, action: AuditAction | string) {
  try {
    await c.get('db').run(
      'INSERT INTO audit_logs (id,user_id,action,ip_address,user_agent,created_at) VALUES (?,?,?,?,?,?)',
      [crypto.randomUUID(), userId, action,
       c.req.header('cf-connecting-ip') ?? null,
       c.req.header('user-agent') ?? null, Date.now()]);
  } catch (e) { console.error('[audit] write failed', action, e); /* best-effort: never break auth */ }
}
export const quotaErr = (c: any, user: any, kind: '账号' | '身份' | '资产', max: number) =>
  err(c, 403, 'QUOTA_EXCEEDED', planExpired(user)
    ? `套餐已到期，现有数据可正常查看，续费后恢复新增（当前按免费版${kind}上限 ${max}）`
    : `已达${kind}上限（${max}）`);


/** Insert an active user. With `guardSql` (a boolean SQL fragment using
 *  `?` params) the INSERT ... SELECT only lands while the guard holds
 *  (e.g. bootstrap on an empty table) — the check and the insert are one
 *  statement, so concurrent callers cannot both pass. Null = guard lost. */
export async function createActiveUser(c: any, fields: any, role: string, quotas?: any,
  guard?: { sql: string; params: unknown[] }) {
  const db = c.get('db');
  const { hash, salt } = await hashAuth(fields.authHash);
  const id = crypto.randomUUID(); const now = Date.now();
  const values = [id, fields.email, fields.username ?? null,
     fields.username ? String(fields.username).toLowerCase() : null, role, hash, salt, fields.kdfSalt, fields.kdfIterations,
     fields.encryptedDek, fields.dekIv,
     quotas?.plan ?? 'free', quotas?.planExpiresAt ?? null,
     quotas?.maxAccounts ?? DEFAULT_PLAN_QUOTAS.free.maxAccounts,
     quotas?.maxIdentities ?? DEFAULT_PLAN_QUOTAS.free.maxIdentities,
     quotas?.maxAssets ?? DEFAULT_PLAN_QUOTAS.free.maxAssets,
     quotas?.canExport === false ? 0 : 1, now, now];
  const cols = `id,email,username,username_lower,role,status,auth_hash,auth_salt,kdf_salt,kdf_iterations,encrypted_dek,dek_iv,
    plan,plan_expires_at,max_accounts,max_identities,max_assets,can_export,created_at,updated_at`;
  const marks = values.map(() => '?').join(',');
  const r = guard
    ? await db.run(`INSERT INTO users (${cols}) SELECT ${marks.replace('?,?,?,?,?,', "?,?,?,?,?,'active',")}
        WHERE ${guard.sql}`, [...values, ...guard.params])
    : await db.run(`INSERT INTO users (${cols})
        VALUES (?,?,?,?,?,'active',${values.slice(5).map(() => '?').join(',')})`, values);
  if (!r.changes) return null;
  return db.first('SELECT * FROM users WHERE id = ?', [id]);
}
/** Username gate shared by register/bootstrap/activate/profile.
 *  Returns an error Response, or null when usable. Uniqueness is
 *  case-insensitive; the partial unique index is the race backstop. */
export async function usernameGate(c: any, raw: unknown, opts: { allowReserved?: boolean; selfId?: string } = {}) {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!USERNAME_RE.test(name))
    return err(c, 400, 'VALIDATION', '用户 ID 需为 3–24 位字母、数字、下划线或连字符，且以字母或数字开头');
  const taken = await c.get('db').first(
    'SELECT id FROM users WHERE username_lower = ?', [name.toLowerCase()]);
  if (taken && taken.id !== opts.selfId)
    return err(c, 409, 'USERNAME_TAKEN', '该用户 ID 已被占用，请更换其他 ID');
  if (!opts.allowReserved && RESERVED_USERNAMES.includes(name.toLowerCase()))
    return err(c, 400, 'VALIDATION', '该用户 ID 为系统保留字，请更换其他 ID');
  return null;
}
