// DemoMemoryTransport: a faithful in-memory stand-in for the API, used
// only by the demo edition. It stores the same ciphertext records the
// real server would (AES-GCM blobs keyed by AAD user:type:id), so the
// whole vault UI — sync, CRUD, trash, links, prefs, import/export —
// runs unchanged with zero backend requests. Nothing persists: a page
// reload or the demo capsule's reset reseeds the sample vault.
import type { AccountPayload, AssetPayload, IdentityPayload, PublicUser } from '@facetvault/shared';
import { deriveKeys, encryptEntity, generateDek, randomSaltB64, wrapDek } from '../crypto/index.js';
import { emptyAccount } from './emptyAccount.js';
import { ApiError, type ApiRequestOptions, type ApiTransport } from './transport.js';

export const DEMO_USER_ID = 'demo-user-0000-4000-8000-000000000001';
export const DEMO_EMAIL = 'demo@facetvault.local';
/** Sample-only master password; plaintext-export verification is skipped
 *  in demo (see components/verify.tsx), this only wraps the demo DEK. */
export const DEMO_MASTER_PASSWORD = 'facetvault-demo';
const DEMO_KDF_ITERATIONS = 100000;

interface DemoRecord {
  id: string; encryptedBlob: string; iv: string; version: number;
  revision: number; deletedAt: number | null; purgeAt: number | null;
  createdAt: number; updatedAt: number;
  ownerType?: 'account' | 'identity'; ownerId?: string; deletedWithOwner?: boolean;
}
type Kind = 'account' | 'identity' | 'asset';

const now = () => Date.now();
const days = (n: number) => now() + n * 86400000;

function demoUser(): PublicUser {
  return {
    id: DEMO_USER_ID, email: DEMO_EMAIL, username: 'demo', avatar: null,
    role: 'user', status: 'active', plan: 'free', planExpiresAt: null,
    maxAccounts: -1, maxIdentities: -1, maxAssets: -1,
    canExport: true, trashRetentionDays: 30,
    planExpired: false, effectiveMaxAccounts: -1,
    effectiveMaxIdentities: -1, effectiveMaxAssets: -1,
  } as PublicUser;
}

const acct = (p: Partial<AccountPayload>): AccountPayload =>
  ({ ...emptyAccount(), ...p });
const SEED_ACCOUNTS: { id: string; payload: AccountPayload }[] = [
  { id: 'demo-acct-github', payload: acct({
    service: 'GitHub', serviceKey: 'github', url: 'https://github.com',
    account: 'demo-dev', password: 'Demo-GitHub-2026!xK9',
    totpSecret: 'JBSWY3DPEHPK3PXP', pinned: true,
    notes: '演示账号：带 TOTP 验证码，可在「验证码 2FA」页查看动态码。' }) },
  { id: 'demo-acct-apple', payload: acct({
    service: 'Apple', serviceKey: 'apple', url: 'https://appleid.apple.com',
    account: 'demo@icloud.com', password: 'Demo-Apple-2026!mQ4',
    recoveryEmail: 'demo@facetvault.local', pinned: true }) },
  { id: 'demo-acct-google', payload: acct({
    service: 'Google', serviceKey: 'google', url: 'https://accounts.google.com',
    account: 'demo.user@gmail.com', password: 'Demo-Google-2026!zR7',
    totpSecret: 'JBSWY3DPEHPK3PXQ' }) },
  { id: 'demo-acct-bank', payload: acct({
    service: '示例银行', serviceKey: 'demo-bank', url: 'https://example.com/bank',
    account: '6222 **** **** 0018', password: 'Demo-Bank-2026!pL2',
    notes: '演示数据，不对应任何真实账户。' }) },
  { id: 'demo-acct-cloud', payload: acct({
    service: 'Cloudflare', serviceKey: 'cloudflare', url: 'https://dash.cloudflare.com',
    account: 'demo@facetvault.local', password: 'Demo-CF-2026!wT8',
    totpSecret: 'JBSWY3DPEHPK3PXR' }) },
  { id: 'demo-acct-mail', payload: acct({
    service: 'Proton Mail', serviceKey: 'proton', url: 'https://mail.proton.me',
    account: 'demo@proton.me', password: 'Demo-Proton-2026!hN5' }) },
];
const SEED_IDENTITIES: { id: string; payload: IdentityPayload }[] = [
  { id: 'demo-idn-work', payload: { schemaVersion: 1, name: '工作', color: '#0071e3',
    icon: 'Briefcase', tags: ['演示'], notes: '工作相关账号与资产。' } },
  { id: 'demo-idn-life', payload: { schemaVersion: 1, name: '生活', color: '#34c759',
    icon: 'Home', tags: ['演示'], notes: '个人生活账号与资产。' } },
];
const SEED_LINKS: { identityId: string; accountId: string }[] = [
  { identityId: 'demo-idn-work', accountId: 'demo-acct-github' },
  { identityId: 'demo-idn-work', accountId: 'demo-acct-cloud' },
  { identityId: 'demo-idn-life', accountId: 'demo-acct-apple' },
  { identityId: 'demo-idn-life', accountId: 'demo-acct-google' },
  { identityId: 'demo-idn-life', accountId: 'demo-acct-bank' },
];
const SEED_ASSETS: { id: string; ownerType: 'account' | 'identity'; ownerId: string;
  payload: AssetPayload }[] = [
  { id: 'demo-asset-domain', ownerType: 'account', ownerId: 'demo-acct-cloud',
    payload: { schemaVersion: 1, name: 'example.com 域名', category: 'domain',
      value: 'example.com', url: '', status: 'active', notes: '演示资产',
      customFields: [{ key: '注册商', value: 'Cloudflare', sensitive: false }],
      expiresAt: days(120) } },
  { id: 'demo-asset-card', ownerType: 'identity', ownerId: 'demo-idn-life',
    payload: { schemaVersion: 1, name: '示例信用卡', category: 'bank-card',
      value: '6222 **** **** 0018', url: '', status: 'active', notes: '',
      customFields: [{ key: '持卡人', value: 'DEMO USER', sensitive: false }],
      expiresAt: days(400) } },
  { id: 'demo-asset-license', ownerType: 'identity', ownerId: 'demo-idn-work',
    payload: { schemaVersion: 1, name: '示例软件授权', category: 'license',
      value: 'DEMO-LICENSE-0000-1111', url: '', status: 'active', notes: '',
      customFields: [], expiresAt: days(45) } },
];

export class DemoMemoryTransport implements ApiTransport {
  readonly kind = 'demo-memory' as const;
  private user: PublicUser = demoUser();
  private dek: CryptoKey | null = null;
  private wrappedDek: { encryptedDek: string; dekIv: string } | null = null;
  private kdfSalt = '';
  private records: Record<Kind, Map<string, DemoRecord>> = {
    account: new Map(), identity: new Map(), asset: new Map(),
  };
  private links = new Map<string, { identityId: string; accountId: string;
    revision: number; createdAt: number }>();
  private tombstones: { entityType: string; entityId: string; revision: number }[] = [];
  private revision = 0;
  private prefsCipher: { encryptedPrefs: string | null; prefsIv: string | null } =
    { encryptedPrefs: null, prefsIv: null };
  private ready: Promise<void> | null = null;

  setAccessToken(_token: string | null) { /* no session in demo */ }

  private bump() { return ++this.revision; }

  /** (Re)seed the sample vault. Safe to call repeatedly (reset capsule). */
  async reset(): Promise<{ user: PublicUser; dek: CryptoKey;
    wrappedDek: { encryptedDek: string; dekIv: string } }> {
    this.ready = this.seed();
    await this.ready;
    return { user: this.user, dek: this.dek!, wrappedDek: this.wrappedDek! };
  }
  private ensure() {
    if (!this.ready) this.ready = this.seed();
    return this.ready;
  }
  private async seed() {
    this.user = demoUser();
    this.records = { account: new Map(), identity: new Map(), asset: new Map() };
    this.links = new Map(); this.tombstones = []; this.revision = 0;
    this.prefsCipher = { encryptedPrefs: null, prefsIv: null };
    this.dek = await generateDek();
    this.kdfSalt = randomSaltB64();
    const { kek } = await deriveKeys(DEMO_EMAIL, DEMO_MASTER_PASSWORD,
      this.kdfSalt, DEMO_KDF_ITERATIONS);
    this.wrappedDek = await wrapDek(this.dek, kek);
    const put = async (kind: Kind, id: string, payload: unknown,
      extra: Partial<DemoRecord> = {}) => {
      const enc = await encryptEntity(this.dek!, DEMO_USER_ID, kind, id, payload);
      const ts = now();
      this.records[kind].set(id, { id, ...enc, version: 1, revision: this.bump(),
        deletedAt: null, purgeAt: null, createdAt: ts, updatedAt: ts, ...extra });
    };
    for (const a of SEED_ACCOUNTS) await put('account', a.id, a.payload);
    for (const i of SEED_IDENTITIES) await put('identity', i.id, i.payload);
    for (const a of SEED_ASSETS)
      await put('asset', a.id, a.payload,
        { ownerType: a.ownerType, ownerId: a.ownerId, deletedWithOwner: false });
    for (const l of SEED_LINKS)
      this.links.set(`${l.identityId}:${l.accountId}`,
        { ...l, revision: this.bump(), createdAt: now() });
  }

  private publicRecord(r: DemoRecord) {
    const { ownerType, ownerId, deletedWithOwner, ...rest } = r;
    return rest;
  }
  private sync(since: number) {
    const full = since === 0 || since > this.revision;
    const pick = (kind: Kind) => [...this.records[kind].values()]
      .filter((r) => full || r.revision > since)
      .map((r) => kind === 'asset'
        ? { ...this.publicRecord(r), ownerType: r.ownerType, ownerId: r.ownerId,
            deletedWithOwner: !!r.deletedWithOwner }
        : this.publicRecord(r));
    return {
      vaultRevision: this.revision,
      user: { ...this.user, ...this.prefsCipher },
      plans: [], notifications: [], unreadCount: 0,
      accounts: pick('account'), identities: pick('identity'), assets: pick('asset'),
      links: [...this.links.values()].filter((l) => full || l.revision > since),
      tombstones: this.tombstones.filter((t) => full || t.revision > since),
    };
  }
  private create(kind: Kind, body: any, extra: Partial<DemoRecord> = {}) {
    if (this.records[kind].has(body.id))
      throw new ApiError('VALIDATION', '记录 ID 已存在', 409);
    const ts = now();
    this.records[kind].set(body.id, { id: body.id, encryptedBlob: body.encryptedBlob,
      iv: body.iv, version: 1, revision: this.bump(), deletedAt: null, purgeAt: null,
      createdAt: ts, updatedAt: ts, ...extra });
    return { id: body.id, vaultRevision: this.revision };
  }
  private update(kind: Kind, id: string, body: any) {
    const r = this.records[kind].get(id);
    if (!r) throw new ApiError('NOT_FOUND', '记录不存在', 404);
    if (body.expectedVersion !== undefined && body.expectedVersion !== r.version)
      throw new ApiError('VERSION_CONFLICT', '记录已被其他设备修改', 409);
    r.encryptedBlob = body.encryptedBlob; r.iv = body.iv;
    r.version += 1; r.revision = this.bump(); r.updatedAt = now();
    return { id, version: r.version, vaultRevision: this.revision };
  }
  private trashMove(body: any) {
    const ts = now(); const purgeAt = ts + this.user.trashRetentionDays * 86400000;
    const rev = this.bump();
    const move = (kind: Kind, ids: string[] = [], withOwner = false) => {
      for (const id of ids) {
        const r = this.records[kind].get(id);
        if (r && !r.deletedAt) {
          r.deletedAt = ts; r.purgeAt = purgeAt; r.revision = rev; r.updatedAt = ts;
          if (kind === 'asset') r.deletedWithOwner = withOwner;
        }
      }
    };
    move('account', body.accounts); move('identity', body.identities);
    for (const a of this.records.asset.values())
      if (!a.deletedAt && ((a.ownerType === 'account' && body.accounts?.includes(a.ownerId))
        || (a.ownerType === 'identity' && body.identities?.includes(a.ownerId)))) {
        a.deletedAt = ts; a.purgeAt = purgeAt; a.deletedWithOwner = true;
        a.revision = rev; a.updatedAt = ts;
      }
    move('asset', body.assets);
    return { vaultRevision: rev, purgeAt };
  }
  private trashRestore(body: any) {
    const rev = this.bump(); const ts = now();
    const restore = (kind: Kind, ids: string[] = []) => {
      for (const id of ids) {
        const r = this.records[kind].get(id);
        if (r?.deletedAt) {
          r.deletedAt = null; r.purgeAt = null; r.revision = rev; r.updatedAt = ts;
          if (kind === 'asset') r.deletedWithOwner = false;
        }
      }
    };
    restore('account', body.accounts); restore('identity', body.identities);
    const owners = [...(body.accounts ?? []), ...(body.identities ?? [])];
    for (const a of this.records.asset.values())
      if (a.deletedAt && a.deletedWithOwner && owners.includes(a.ownerId)) {
        a.deletedAt = null; a.purgeAt = null; a.deletedWithOwner = false;
        a.revision = rev; a.updatedAt = ts;
      }
    for (const item of body.assets ?? []) {
      const a = this.records.asset.get(item.id);
      if (!a?.deletedAt) continue;
      if (item.newOwnerType && item.newOwnerId) {
        a.ownerType = item.newOwnerType; a.ownerId = item.newOwnerId;
      } else {
        const owner = this.records[a.ownerType!].get(a.ownerId!);
        if (!owner || owner.deletedAt)
          throw new ApiError('ORPHAN_ASSET_NEEDS_OWNER',
            '原所属对象已彻底删除，请重新选择归属', 400);
      }
      a.deletedAt = null; a.purgeAt = null; a.deletedWithOwner = false;
      a.revision = rev; a.updatedAt = ts;
    }
    return { vaultRevision: rev };
  }
  private purge(body: any) {
    const rev = this.bump();
    const drop = (kind: Kind, ids: string[] = []) => {
      for (const id of ids) {
        const r = this.records[kind].get(id);
        if (r?.deletedAt) {
          this.records[kind].delete(id);
          this.tombstones.push({ entityType: kind, entityId: id, revision: rev });
        }
      }
    };
    drop('account', body.accounts); drop('identity', body.identities);
    drop('asset', body.assets);
    // Assets orphaned by an owner purge go with it (deletedWithOwner).
    for (const a of [...this.records.asset.values()])
      if (a.deletedAt && a.deletedWithOwner
        && !this.records[a.ownerType!].has(a.ownerId!)) {
        this.records.asset.delete(a.id);
        this.tombstones.push({ entityType: 'asset', entityId: a.id, revision: rev });
      }
    return { vaultRevision: rev };
  }

  async request<T = any>(path: string, opts: ApiRequestOptions = {}): Promise<T> {
    await this.ensure();
    const method = (opts.method ?? 'GET').toUpperCase();
    const [pathname, query] = path.split('?');
    const params = new URLSearchParams(query ?? '');
    const body = opts.body ?? {};
    const seg = pathname.split('/').filter(Boolean);

    if (pathname === '/auth/config') return {
      edition: 'demo', maintenanceMode: false, registrationMode: 'closed',
      turnstileEnabled: false, turnstileMode: 'off', turnstileSiteKey: null,
      allowedEmailDomains: [], emailEnabled: false, needsBootstrap: false,
      plans: [], upgradeNotice: null,
    } as T;
    if (pathname === '/auth/refresh' || pathname === '/auth/login')
      return { accessToken: 'demo', user: this.user,
        encryptedDek: this.wrappedDek!.encryptedDek, dekIv: this.wrappedDek!.dekIv } as T;
    if (pathname === '/auth/kdf-params')
      return { kdfSalt: this.kdfSalt, kdfIterations: DEMO_KDF_ITERATIONS } as T;
    if (pathname === '/auth/logout') return { ok: true } as T;
    if (pathname === '/auth/check-username') return { available: true } as T;
    if (pathname === '/auth/profile' && method === 'PATCH') {
      this.user = { ...this.user,
        ...(body.username !== undefined ? { username: body.username } : {}),
        ...(body.avatar !== undefined ? { avatar: body.avatar } : {}) };
      return { user: this.user } as T;
    }
    if (pathname === '/auth/sessions') return { sessions: [] } as T;
    if (pathname.startsWith('/auth/sessions')) return { ok: true } as T;
    if (pathname === '/auth/audit-logs')
      return (method === 'GET' ? { logs: [] } : { ok: true }) as T;
    if (pathname === '/notifications' || pathname === '/notifications/read')
      return { notifications: [], unreadCount: 0 } as T;

    if (pathname === '/vault/sync')
      return this.sync(Math.max(0, parseInt(params.get('since') ?? '0', 10) || 0)) as T;
    if (pathname === '/vault/preferences' && method === 'PUT') {
      this.prefsCipher = { encryptedPrefs: body.encryptedPrefs, prefsIv: body.prefsIv };
      if (body.trashRetentionDays)
        this.user = { ...this.user, trashRetentionDays: body.trashRetentionDays };
      return { saved: true } as T;
    }
    if (pathname === '/vault/accounts' && method === 'POST') {
      const out = this.create('account', body);
      for (const identityId of body.identityIds ?? [])
        this.links.set(`${identityId}:${body.id}`,
          { identityId, accountId: body.id, revision: this.bump(), createdAt: now() });
      return out as T;
    }
    if (pathname === '/vault/accounts/batch' && method === 'POST') {
      for (const item of body.items ?? [])
        if (body.action === 'update') this.update('account', item.id, item);
        else this.create('account', item);
      return { vaultRevision: this.revision } as T;
    }
    if (pathname === '/vault/identities' && method === 'POST') {
      const out = this.create('identity', body);
      for (const accountId of body.accountIds ?? [])
        this.links.set(`${body.id}:${accountId}`,
          { identityId: body.id, accountId, revision: this.bump(), createdAt: now() });
      return out as T;
    }
    if (pathname === '/vault/assets' && method === 'POST')
      return this.create('asset', body, { ownerType: body.ownerType,
        ownerId: body.ownerId, deletedWithOwner: false }) as T;
    if (seg[0] === 'vault' && seg[1] === 'identities' && seg[3] === 'links'
      && method === 'POST') {
      const id = decodeURIComponent(seg[2]);
      const rev = this.bump();
      for (const accountId of body.addAccountIds ?? [])
        this.links.set(`${id}:${accountId}`,
          { identityId: id, accountId, revision: rev, createdAt: now() });
      for (const accountId of body.removeAccountIds ?? []) {
        this.links.delete(`${id}:${accountId}`);
        this.tombstones.push({ entityType: 'link',
          entityId: `${id}:${accountId}`, revision: rev });
      }
      return { vaultRevision: rev } as T;
    }
    if (seg[0] === 'vault' && seg.length === 3 && method === 'PUT') {
      const kind = ({ accounts: 'account', identities: 'identity',
        assets: 'asset' } as Record<string, Kind>)[seg[1]];
      if (kind) return this.update(kind, decodeURIComponent(seg[2]), body) as T;
    }
    if (pathname === '/trash/move') return this.trashMove(body) as T;
    if (pathname === '/trash/restore') return this.trashRestore(body) as T;
    if (pathname === '/trash/purge') return this.purge(body) as T;
    if (pathname === '/trash/empty') {
      const all = (kind: Kind) => [...this.records[kind].values()]
        .filter((r) => r.deletedAt).map((r) => r.id);
      return this.purge({ accounts: all('account'), identities: all('identity'),
        assets: all('asset') }) as T;
    }
    throw new ApiError('NOT_FOUND', '演示模式不支持此功能', 404);
  }
}
