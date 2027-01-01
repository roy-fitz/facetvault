import { create } from 'zustand';
import type {
  AccountPayload, AssetPayload, IdentityPayload, PublicUser,
  CipherRecord, AssetRecord, LinkRecord, NotificationItem, PublicPlanDefinition,
} from '@facetvault/shared';
import { withAccountDefaults, withAssetDefaults, withAssetTypeDefaults,
  DEFAULT_PLANS, publicPlan, type UpgradeNotice } from '@facetvault/shared';
import { api, setAccessToken, setOfflineMode, ApiError } from '../lib/api.js';
import { encryptEntity, decryptEntity } from '../crypto/index.js';
import * as idb from '../db/idb.js';
import { runSessionCleanups } from '../lib/cleanup.js';
import { clearPersistCredential, writePersistHint } from '../lib/sessionPersist.js';
import { normalizeShortcuts } from '../lib/shortcuts.js';
import { defaultWebPrefs, mergeWebPrefs, type WebPrefs } from '../lib/webPrefs.js';
import { applicableTombstones } from '../lib/syncTombstones.js';

// Store -> UI notice channel (conflict copies etc.) without import cycles.
let noticeFn: ((msg: string) => void) | null = null;
export function setVaultNotice(fn: (msg: string) => void) { noticeFn = fn; }
// Delayed so the caller's own success toast does not overwrite it.
const notify = (msg: string) => { setTimeout(() => noticeFn?.(msg), 350); };
const isVersionConflict = (e: any) => e instanceof ApiError && e.code === 'VERSION_CONFLICT';
const conflictMark = () => `\n[冲突副本 ${new Date().toLocaleString()}：其他设备同时修改了原记录，此为本机修改的完整保留]`;

export interface Decrypted<T> { id: string; version: number; deletedAt: number | null; purgeAt: number | null; createdAt?: number; updatedAt?: number; payload: T }
export interface DecryptedAsset extends Decrypted<AssetPayload> {
  ownerType: 'account' | 'identity'; ownerId: string; deletedWithOwner: boolean;
}
interface VaultState {
  user: PublicUser | null;
  dek: CryptoKey | null;
  locked: boolean;
  accounts: Decrypted<AccountPayload>[];
  identities: Decrypted<IdentityPayload>[];
  assets: DecryptedAsset[];
  links: LinkRecord[];
  prefs: WebPrefs;
  /** Dynamic plan definitions (non-sensitive subset) for name/color badges. */
  plans: PublicPlanDefinition[];
  wrappedDek: { encryptedDek: string; dekIv: string } | null;
  upgradeNotice: UpgradeNotice | null;
  notifications: NotificationItem[];
  unreadCount: number;
  markNotificationsRead: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  revision: number;
  /** Last successful incremental sync (ms epoch), for the sidebar sync button. */
  lastSyncAt: number | null;
  loading: boolean;
  offline: boolean;
  setOffline: (v: boolean) => void;
  loadFromCache: (user: PublicUser, dek: CryptoKey) => Promise<boolean>;
  reconnect: () => Promise<boolean>;
  setSession: (user: PublicUser, dek: CryptoKey, wrappedDek?: { encryptedDek: string; dekIv: string } | null) => Promise<void>;
  lock: () => void;
  logout: () => Promise<void>;
  sync: (opts?: { silent?: boolean }) => Promise<void>;
  saveAccount: (id: string | null, payload: AccountPayload, identityIds?: string[]) => Promise<string>;
  saveIdentity: (id: string | null, payload: IdentityPayload, accountIds?: string[]) => Promise<string>;
  saveAsset: (id: string | null, ownerType: 'account' | 'identity', ownerId: string, payload: AssetPayload) => Promise<string>;
  savePrefs: (prefs: WebPrefs, trashRetentionDays?: number) => Promise<void>;
}
let syncInFlight: Promise<void> | null = null;
async function decryptFromIdb(user: PublicUser, dek: CryptoKey, prefsCipher?: { encryptedPrefs?: string | null; prefsIv?: string | null }) {
  const [accRecs, idnRecs, assetRecs, linkRecs] = await Promise.all([
    idb.idbGetAll(user.id, 'account'), idb.idbGetAll(user.id, 'identity'),
    idb.idbGetAll(user.id, 'asset'), idb.idbGetAll(user.id, 'link'),
  ]);
  const dec = async <T,>(recs: CipherRecord[], type: string): Promise<Decrypted<T>[]> => {
    const out: Decrypted<T>[] = [];
    for (const r of recs) {
      try {
        const payload = await decryptEntity<T>(dek, user.id, type, r.id, r.encryptedBlob, r.iv);
        out.push({ id: r.id, version: r.version, deletedAt: r.deletedAt, purgeAt: r.purgeAt,
          createdAt: r.createdAt, updatedAt: r.updatedAt, payload });
      } catch { /* AAD mismatch / corrupted: skip, never crash */ }
    }
    return out;
  };
  const accounts = (await dec<AccountPayload>(accRecs, 'account')).map((a) => ({ ...a, payload: withAccountDefaults(a.payload) }));
  const identities = await dec<IdentityPayload>(idnRecs, 'identity');
  const assetDec = (await dec<AssetPayload>(assetRecs, 'asset')).map((a) => ({ ...a, payload: withAssetDefaults(a.payload) }));
  const assetMeta = new Map((assetRecs as AssetRecord[]).map((r) => [r.id, r]));
  const assets: DecryptedAsset[] = assetDec.map((a) => ({
    ...a, ownerType: assetMeta.get(a.id)!.ownerType, ownerId: assetMeta.get(a.id)!.ownerId,
    deletedWithOwner: assetMeta.get(a.id)!.deletedWithOwner,
  }));
  let prefs: WebPrefs | null = null;
  if (prefsCipher?.encryptedPrefs && prefsCipher?.prefsIv) {
    try {
      prefs = mergeWebPrefs(await decryptEntity<WebPrefs>(dek, user.id, 'prefs', user.id,
        prefsCipher.encryptedPrefs, prefsCipher.prefsIv));
      // Old prefs lack asset-type defaultFields: backfill preset templates
      // on read (explicit user templates, incl. [], are never overwritten).
      prefs.assetTypes = withAssetTypeDefaults(prefs.assetTypes);
      // Old prefs lack shortcuts (or carry a partial set): merge defaults.
      prefs.shortcuts = normalizeShortcuts(prefs.shortcuts);
    } catch { /* keep defaults */ }
  }
  return { accounts, identities, assets, links: linkRecs as LinkRecord[], prefs };
}

export const useVault = create<VaultState>((set, get) => ({
  user: null, dek: null, locked: false, accounts: [], identities: [], assets: [], links: [],
  prefs: defaultWebPrefs(), plans: DEFAULT_PLANS.map(publicPlan), wrappedDek: null, upgradeNotice: null, notifications: [], unreadCount: 0, revision: 0, lastSyncAt: null, loading: false, offline: false,

  setOffline(v) { setOfflineMode(v); set({ offline: v }); },
  async setSession(user, dek, wrappedDek) {
    get().setOffline(false);
    set({ user, dek, locked: false, ...(wrappedDek !== undefined ? { wrappedDek } : {}) });
    if (wrappedDek) await idb.idbPutMeta(user.id, { user, wrappedDek, cachedAt: Date.now() }).catch(() => {});
    await get().sync();
    // Keep-unlocked calibration: pref on + module still granted ->
    // hint mirrors prefs; pref off or module revoked -> credential
    // and hint are dropped immediately (fail-closed).
    const st = get();
    const granted = __FV_EDITION__ !== 'pro'
      || (Array.isArray((st.user as any)?.enabledFeatures)
        && (st.user as any).enabledFeatures.includes('session_persist'));
    if (st.prefs.sessionPersist && granted)
      writePersistHint({ userId: user.id, autoLockMinutes: st.prefs.autoLockMinutes });
    else if (!st.prefs.sessionPersist || !granted) {
      clearPersistCredential();
      if (!st.prefs.sessionPersist) writePersistHint(null);
    }
  },
  async loadFromCache(user, dek) {
    const meta = await idb.idbGetMeta(user.id).catch(() => null);
    const data = await decryptFromIdb(user, dek, meta ?? undefined);
    set({ user, dek, locked: false, accounts: data.accounts, identities: data.identities,
      assets: data.assets, links: data.links, revision: meta?.revision ?? 0,
      ...(Array.isArray(meta?.plans) && meta.plans.length ? { plans: meta.plans } : {}),
      ...(data.prefs ? { prefs: data.prefs } : {}) });
    get().setOffline(true);
    return true;
  },
  async reconnect() {
    // Back online after offline unlock: rotate refresh cookie for a fresh
    // access token, then incremental sync. Session revoked server-side ->
    // lock instead of silently keeping the offline view.
    try {
      const data = await api('/auth/refresh', { method: 'POST', body: {} });
      setAccessToken(data.accessToken);
      const wrappedDek = data.encryptedDek ? { encryptedDek: data.encryptedDek, dekIv: data.dekIv } : get().wrappedDek;
      set({ user: { ...get().user, ...data.user }, wrappedDek });
      get().setOffline(false);
      await get().sync({ silent: true });
      return true;
    } catch (e: any) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        get().setOffline(false);
        get().lock();
      }
      return false;
    }
  },
  lock() {
    // Clear DEK + decrypted state tree from memory, clipboard timer and
    // temporary Blob URLs; keep IndexedDB ciphertext + refresh cookie so
    // master-password / device quick-unlock still works. CryptoKey objects
    // cannot be zeroed by the platform — dropping every reference is the
    // strongest available guarantee.
    runSessionCleanups();
    clearPersistCredential();
    setAccessToken(null);
    set({ dek: null, locked: true, accounts: [], identities: [], assets: [], links: [],
      wrappedDek: null, prefs: defaultWebPrefs(), plans: DEFAULT_PLANS.map(publicPlan), upgradeNotice: null, notifications: [], unreadCount: 0 });
  },
  async logout() {
    const user = get().user;
    try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* */ }
    runSessionCleanups();
    clearPersistCredential();
    // idbClearUser also removes device quick-unlock extension caches.
    if (user) await idb.idbClearUser(user.id).catch(() => {});
    setAccessToken(null);
    get().setOffline(false);
    set({ user: null, dek: null, locked: false, accounts: [], identities: [], assets: [], links: [], revision: 0, wrappedDek: null, upgradeNotice: null, prefs: defaultWebPrefs(), notifications: [], unreadCount: 0 });
  },
  async sync(opts) {
    const { user, dek } = get();
    if (!user || !dek || get().offline) return;
    if (syncInFlight) return syncInFlight;
    const run = (async () => {
      if (!opts?.silent) set({ loading: true });
      try {
        const since = await idb.idbGetRevision(user.id);
        let data: any;
        try {
          data = await api(`/vault/sync?since=${since}`);
        } catch (e: any) {
          // Access token expired (15m) during long idle/offline: rotate once.
          if (e instanceof ApiError && e.status === 401) {
            const refreshed = await api('/auth/refresh', { method: 'POST', body: {} });
            setAccessToken(refreshed.accessToken);
            if (refreshed.encryptedDek)
              set({ wrappedDek: { encryptedDek: refreshed.encryptedDek, dekIv: refreshed.dekIv } });
            data = await api(`/vault/sync?since=${since}`);
          } else throw e;
        }
        // Server says regular reads stopped (storage grace over):
        // purge local cipher cache + decrypted state so stale
        // records cannot linger; exit export/migrate stay open.
        if (data.status === ['exit', 'only'].join('_')) {
          await idb.idbClearRecords(user.id).catch(() => {});
          await idb.idbSetRevision(user.id, 0).catch(() => {});
          set({ accounts: [], identities: [], assets: [], links: [],
            revision: 0, lastSyncAt: Date.now(),
            user: { ...user, ...data.user },
            ...(Array.isArray(data.plans) && data.plans.length
              ? { plans: data.plans } : {}),
            ...(Array.isArray(data.notifications)
              ? { notifications: data.notifications,
                  unreadCount: data.unreadCount ?? 0 } : {}) });
          return;
        }
        await Promise.all([
          idb.idbPutRecords(user.id, 'account', data.accounts),
          idb.idbPutRecords(user.id, 'identity', data.identities),
          idb.idbPutRecords(user.id, 'asset', data.assets),
          idb.idbPutRecords(user.id, 'link', data.links.map((l: LinkRecord) => ({ ...l, id: `${l.identityId}:${l.accountId}` }))),
        ]);
        // A tombstone older than a row in this same payload (removed
        // then re-added while away) must not delete the fresh row.
        for (const t of applicableTombstones(data)) {
          await idb.idbDeleteRecords(user.id, t.kind, [t.entityId]);
        }
        await idb.idbSetRevision(user.id, data.vaultRevision);
        const mergedUser = { ...user, ...data.user };
        if (Array.isArray(data.notifications)) {
          // Toast once per fresh plan/quota/security notice (seen ids kept
          // locally; marking read is a separate explicit action).
          const seenKey = `fv-notif-seen-${user.id}`;
          let seen: string[] = [];
          try { seen = JSON.parse(localStorage.getItem(seenKey) ?? '[]'); } catch { seen = []; }
          const fresh = data.notifications.filter((n: NotificationItem) =>
            !n.readAt && !seen.includes(n.id)
            && ['plan', 'quota', 'security', 'plan_expiring', 'plan_expired', 'admin_message', 'announcement'].includes(n.type));
          if (fresh.length) notify(`${fresh[0].title}：${fresh[0].body}`);
          const allIds = data.notifications.map((n: NotificationItem) => n.id);
          try { localStorage.setItem(seenKey, JSON.stringify([...new Set([...seen, ...allIds])].slice(-100))); } catch { /* */ }
          set({ notifications: data.notifications, unreadCount: data.unreadCount ?? 0 });
        }
        if (Array.isArray(data.plans) && data.plans.length) set({ plans: data.plans });
        const decrypted = await decryptFromIdb(mergedUser, dek, data.user);
        set({ lastSyncAt: Date.now(),
              accounts: decrypted.accounts, identities: decrypted.identities,
              assets: decrypted.assets, links: decrypted.links,
              ...(decrypted.prefs ? { prefs: decrypted.prefs } : {}),
              revision: data.vaultRevision, user: mergedUser });
        // Refresh offline-unlock cache (ciphertext + wrapped DEK + KDF params).
        const meta = await idb.idbGetMeta(user.id).catch(() => null);
        const patch: any = { user: mergedUser, cachedAt: Date.now(),
          plans: get().plans,
          encryptedPrefs: data.user.encryptedPrefs ?? null, prefsIv: data.user.prefsIv ?? null };
        if (get().wrappedDek) patch.wrappedDek = get().wrappedDek;
        if (!meta?.kdfSalt) {
          try {
            const kp = await api(`/auth/kdf-params?email=${encodeURIComponent(user.email)}`);
            patch.kdfSalt = kp.kdfSalt; patch.kdfIterations = kp.kdfIterations;
          } catch { /* retry next sync */ }
        }
        await idb.idbPutMeta(user.id, patch).catch(() => {});
      } catch (e: any) {
        if (opts?.silent) {
          // Silent sync never surfaces errors; network loss flips to offline
          // read-only so the banner explains the state.
          if (!(e instanceof ApiError) || e.status === 0) get().setOffline(true);
          return;
        }
        throw e;
      } finally { if (!opts?.silent) set({ loading: false }); }
    })();
    syncInFlight = run;
    try { await run; } finally { if (syncInFlight === run) syncInFlight = null; }
  },
  async markNotificationsRead() {
    const prev = get().notifications;
    set({ notifications: prev.map((n) => ({ ...n, readAt: n.readAt ?? Date.now() })), unreadCount: 0 });
    try {
      const data = await api('/notifications/read', { method: 'POST', body: { all: true } });
      set({ notifications: data.notifications, unreadCount: data.unreadCount });
    } catch { set({ notifications: prev, unreadCount: prev.filter((n) => !n.readAt).length }); }
  },
  async markNotificationRead(id) {
    // Closing an announcement banner marks just that one read (optimistic).
    const prev = get().notifications;
    set({ notifications: prev.map((n) => n.id === id ? { ...n, readAt: n.readAt ?? Date.now() } : n),
      unreadCount: Math.max(0, get().unreadCount - (prev.find((n) => n.id === id && !n.readAt) ? 1 : 0)) });
    try {
      const data = await api('/notifications/read', { method: 'POST', body: { ids: [id] } });
      set({ notifications: data.notifications, unreadCount: data.unreadCount });
    } catch { set({ notifications: prev, unreadCount: prev.filter((n) => !n.readAt).length }); }
  },
  async saveAccount(id, payload, identityIds) {
    if (get().offline) throw new Error('离线只读模式：联网后可编辑');
    const { user, dek, accounts } = get();
    if (!user || !dek) throw new Error('未解锁');
    const recordId = id ?? crypto.randomUUID();
    let toSave = withAccountDefaults(payload);
    const existing = id ? accounts.find((a) => a.id === id) : undefined;
    if (existing) {
      const oldPw = existing.payload.password ?? '';
      if (oldPw && oldPw !== toSave.password) {
        const history = [{ password: oldPw, changedAt: Date.now() },
          ...(existing.payload.passwordHistory ?? []).filter((h) => h.password !== oldPw)].slice(0, 5);
        toSave = { ...toSave, passwordHistory: history };
      }
    }
    // Optimistic update: UI reflects the edit immediately, sync confirms.
    const prevAccounts = get().accounts; const prevLinks = get().links;
    const optimistic: Decrypted<AccountPayload> = existing
      ? { ...existing, version: existing.version + 1, updatedAt: Date.now(), payload: toSave }
      : { id: recordId, version: 1, deletedAt: null, purgeAt: null,
          createdAt: Date.now(), updatedAt: Date.now(), payload: toSave };
    set({ accounts: existing
      ? prevAccounts.map((a) => (a.id === id ? optimistic : a))
      : [...prevAccounts, optimistic],
      ...(identityIds?.length
        ? { links: [...prevLinks, ...identityIds.map((identityId) =>
            ({ identityId, accountId: recordId, revision: get().revision, createdAt: Date.now() }))] }
        : {}) });
    try {
      const enc = await encryptEntity(dek, user.id, 'account', recordId, toSave);
      if (id) {
        await api(`/vault/accounts/${id}`, { method: 'PUT',
          body: { ...enc, expectedVersion: existing?.version ?? 1 } });
      } else {
        await api('/vault/accounts', { method: 'POST', body: { id: recordId, ...enc, identityIds } });
      }
    } catch (e: any) {
      if (id && isVersionConflict(e)) {
        // Concurrent edit on another device: never silently overwrite.
        // Preserve this device's full edit as a conflict-copy record.
        const copyId = crypto.randomUUID();
        const copyPayload = { ...toSave, pinned: false,
          service: `${toSave.service}（冲突副本）`, notes: (toSave.notes ?? '') + conflictMark() };
        try {
          const encCopy = await encryptEntity(dek, user.id, 'account', copyId, copyPayload);
          await api('/vault/accounts', { method: 'POST', body: { id: copyId, ...encCopy } });
          await get().sync();
          notify('检测到其他设备同时修改了该账号：你的修改已完整保存为「冲突副本」，原记录保留对方版本');
          return copyId;
        } catch (copyErr: any) {
          set({ accounts: prevAccounts, links: prevLinks });
          await get().sync().catch(() => {});
          throw new Error(`记录已被其他设备修改，且冲突副本保存失败（${copyErr.message}），请勿关闭页面并重试`);
        }
      }
      set({ accounts: prevAccounts, links: prevLinks });
      throw e;
    }
    await get().sync();
    return recordId;
  },
  async saveIdentity(id, payload, accountIds) {
    if (get().offline) throw new Error('离线只读模式：联网后可编辑');
    const { user, dek, identities } = get();
    if (!user || !dek) throw new Error('未解锁');
    const recordId = id ?? crypto.randomUUID();
    const existing = id ? identities.find((a) => a.id === id) : undefined;
    const prev = get().identities; const prevLinks = get().links;
    const optimistic: Decrypted<IdentityPayload> = existing
      ? { ...existing, version: existing.version + 1, updatedAt: Date.now(), payload }
      : { id: recordId, version: 1, deletedAt: null, purgeAt: null,
          createdAt: Date.now(), updatedAt: Date.now(), payload };
    set({ identities: existing ? prev.map((a) => (a.id === id ? optimistic : a)) : [...prev, optimistic],
      ...(accountIds?.length
        ? { links: [...prevLinks, ...accountIds.map((accountId) =>
            ({ identityId: recordId, accountId, revision: get().revision, createdAt: Date.now() }))] }
        : {}) });
    try {
      const enc = await encryptEntity(dek, user.id, 'identity', recordId, payload);
      if (id) {
        await api(`/vault/identities/${id}`, { method: 'PUT',
          body: { ...enc, expectedVersion: existing?.version ?? 1 } });
      } else {
        await api('/vault/identities', { method: 'POST', body: { id: recordId, ...enc, accountIds } });
      }
    } catch (e: any) {
      if (id && isVersionConflict(e)) {
        const copyId = crypto.randomUUID();
        const copyPayload = { ...payload, name: `${payload.name}（冲突副本）`,
          notes: (payload.notes ?? '') + conflictMark() };
        try {
          const encCopy = await encryptEntity(dek, user.id, 'identity', copyId, copyPayload);
          await api('/vault/identities', { method: 'POST', body: { id: copyId, ...encCopy } });
          await get().sync();
          notify('检测到其他设备同时修改了该身份：你的修改已完整保存为「冲突副本」');
          return copyId;
        } catch (copyErr: any) {
          set({ identities: prev, links: prevLinks });
          await get().sync().catch(() => {});
          throw new Error(`记录已被其他设备修改，且冲突副本保存失败（${copyErr.message}）`);
        }
      }
      set({ identities: prev, links: prevLinks });
      throw e;
    }
    await get().sync();
    return recordId;
  },
  async saveAsset(id, ownerType, ownerId, payload) {
    if (get().offline) throw new Error('离线只读模式：联网后可编辑');
    const { user, dek, assets } = get();
    if (!user || !dek) throw new Error('未解锁');
    const recordId = id ?? crypto.randomUUID();
    const toSave = withAssetDefaults(payload);
    const existing = id ? assets.find((a) => a.id === id) : undefined;
    const prev = get().assets;
    const optimistic: DecryptedAsset = existing
      ? { ...existing, version: existing.version + 1, updatedAt: Date.now(), payload: toSave }
      : { id: recordId, version: 1, deletedAt: null, purgeAt: null, createdAt: Date.now(),
          updatedAt: Date.now(), payload: toSave, ownerType, ownerId, deletedWithOwner: false };
    set({ assets: existing ? prev.map((a) => (a.id === id ? optimistic : a)) : [...prev, optimistic] });
    try {
      const enc = await encryptEntity(dek, user.id, 'asset', recordId, toSave);
      if (id) {
        await api(`/vault/assets/${id}`, { method: 'PUT',
          body: { ...enc, expectedVersion: existing?.version ?? 1 } });
      } else {
        await api('/vault/assets', { method: 'POST', body: { id: recordId, ownerType, ownerId, ...enc } });
      }
    } catch (e: any) {
      if (id && isVersionConflict(e)) {
        const copyId = crypto.randomUUID();
        const copyPayload = { ...toSave, name: `${toSave.name}（冲突副本）`,
          notes: (toSave.notes ?? '') + conflictMark() };
        try {
          const encCopy = await encryptEntity(dek, user.id, 'asset', copyId, copyPayload);
          await api('/vault/assets', { method: 'POST',
            body: { id: copyId, ownerType, ownerId, ...encCopy } });
          await get().sync();
          notify('检测到其他设备同时修改了该资产：你的修改已完整保存为「冲突副本」');
          return copyId;
        } catch (copyErr: any) {
          set({ assets: prev });
          await get().sync().catch(() => {});
          throw new Error(`记录已被其他设备修改，且冲突副本保存失败（${copyErr.message}）`);
        }
      }
      set({ assets: prev });
      throw e;
    }
    await get().sync();
    return recordId;
  },
  async savePrefs(prefs, trashRetentionDays) {
    if (get().offline) throw new Error('离线只读模式：联网后可编辑');
    const { user, dek } = get();
    if (!user || !dek) throw new Error('未解锁');
    const enc = await encryptEntity(dek, user.id, 'prefs', user.id, prefs);
    await api('/vault/preferences', { method: 'PUT',
      body: { encryptedPrefs: enc.encryptedBlob, prefsIv: enc.iv, trashRetentionDays } });
    set({ prefs });
    // Keep the tab-local keep-unlocked hint in step with the synced
    // preference (the credential itself is created/cleared by the
    // settings toggle and lock/logout paths).
    writePersistHint(prefs.sessionPersist
      ? { userId: user.id, autoLockMinutes: prefs.autoLockMinutes } : null);
    if (trashRetentionDays) set({ user: { ...user, trashRetentionDays } });
  },
}));
