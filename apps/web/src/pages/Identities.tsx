import { useMemo, useRef, useState } from 'react';
import { Plus, Users, Trash2, Pencil, Search, ChevronRight, Download, UserPlus, ChevronDown, MoreHorizontal, Package, Star, TriangleAlert, Lock } from 'lucide-react';
import type { IdentityPayload, AssetPayload, AccountPayload } from '@facetvault/shared';
import { resolveAssetType } from '@facetvault/shared';
import { useVault, type Decrypted } from '../stores/vault.js';
import { api } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import {
  AccountForm, AssetForm, AssetCard, AssetTypeIcon, ConfirmModal, CopyBtn,
  toast, download, GatedButton, GatedMenuItem,
} from '../components/shared.js';
import { useFeature } from '../modules/featureGate.js';
import { useDismissableLayer } from '../components/dismiss.js';
import { daysUntil } from '../lib/security.js';
import { normalizeExpiryWarnDays } from '../lib/convenience.js';
import { requestMasterVerify, showUpgrade } from '../components/verify.js';
import {
  Modal, Empty, Field, inputCls, btnPrimary, btnPrimaryCompact, btnGhost, AsyncButton, modalFooterCls,
  Checkbox, cardCls, DiscardConfirm, IdentityEmblem, IDENTITY_ICON_NAMES, h1Cls,
  normalizeIdentityIcon, ServiceBadge, sectionTitleCls, btnText,
} from '../components/ui/index.js';

export { IdentityEmblem, IDENTITY_ICON_NAMES, normalizeIdentityIcon };
import { AccountWorkspace } from './Accounts.js';

export const IDENTITY_COLORS = ['#0071e3', '#34c759', '#ff9f0a', '#ff3b30', '#af52de', '#5ac8fa', '#ff2d55', '#86868b'];
const menuItemCls = 'flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm transition duration-150 hover:bg-muted disabled:opacity-50 md:min-h-8';

export function IdentitiesPage({ detailId }: { detailId?: string | null } = {}) {
  const { identities, accounts, assets, links, user } = useVault();
  const sync = useVault((s) => s.sync);
  const [editing, setEditing] = useState<any>(null);
  const [confirmTrash, setConfirmTrash] = useState<string | null>(null);
  const active = identities.filter((i) => !i.deletedAt);
  const detail = identities.find((i) => i.id === detailId && !i.deletedAt);
  const effMaxIdentities = user?.effectiveMaxIdentities ?? user?.maxIdentities ?? -1;
  const quotaFull = !!user && effMaxIdentities !== -1 && active.length >= effMaxIdentities;
  const startNew = () => quotaFull && __FV_EDITION__ === 'pro'
    ? showUpgrade(user?.planExpired ? '套餐已到期，现有数据可正常查看，续费后恢复新增' : `身份配额已达上限（${effMaxIdentities} 个）`) : setEditing('new');

  if (detail) return (
    <>
      <IdentityWorkbench identity={detail}
        onEdit={() => setEditing(detail)} onTrash={() => setConfirmTrash(detail.id)} />
      <IdentityModal editing={editing} setEditing={setEditing} />
      <ConfirmModal open={!!confirmTrash} title="身份移入回收站" danger confirmLabel="移入回收站"
        text="身份及其专属资产将移入回收站；关联的账号池账号不受影响，保留期内还原可恢复全部关联。"
        onClose={() => setConfirmTrash(null)}
        onConfirm={async () => {
          await api('/trash/move', { method: 'POST', body: { identities: [confirmTrash] } });
          navigate('/identities'); await sync(); toast('已移入回收站');
        }} />
    </>
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-6 md:px-8 md:py-8">
        <div className="mb-4 flex items-center gap-2">
          <h1 className={`${h1Cls} mr-auto`}>身份
            <span className="ml-2 text-sm font-normal tabular-nums text-sub">{active.length} 个</span></h1>
          <button type="button" className={btnPrimary} onClick={startNew}><Plus strokeWidth={1.75} size={16} />新建身份</button>
        </div>
        {active.length === 0
          ? <Empty icon={Users} title="还没有身份"
              description="身份用来隔离多套马甲账号与专属资产"
              action={<button type="button" className={btnPrimaryCompact} onClick={startNew}>新建第一个身份</button>} />
          : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {active.map((i) => {
                const accCount = links.filter((l) => l.identityId === i.id
                  && accounts.some((a) => a.id === l.accountId && !a.deletedAt)).length;
                const assetCount = assets.filter((a) => a.ownerType === 'identity' && a.ownerId === i.id && !a.deletedAt).length;
                return (
                  <div key={i.id} role="button" tabIndex={0}
                    className={`${cardCls} cursor-pointer p-4 transition hover:-translate-y-0.5 hover:shadow-[0_4px_12px_rgba(0,0,0,0.06)]`}
                    onClick={() => navigate(`/identities/${encodeURIComponent(i.id)}`)}
                    onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/identities/${encodeURIComponent(i.id)}`); } }}>
                    <div className="mb-2 flex items-center gap-2.5">
                      <IdentityEmblem icon={i.payload.icon} color={i.payload.color} size={36} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{i.payload.name}</div>
                        <div className="text-xs tabular-nums text-sub">{accCount} 个账号 · {assetCount} 项专属资产</div>
                      </div>
                      <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-sub" />
                    </div>
                    {i.payload.tags.length > 0 && (
                      <div className="mb-1 flex flex-wrap gap-1">
                        {i.payload.tags.map((t) => <span key={t} className="rounded-full bg-muted px-2 py-0.5 text-xs">{t}</span>)}
                      </div>
                    )}
                    {i.payload.notes && <p className="line-clamp-2 text-sm text-sub">{i.payload.notes}</p>}
                  </div>
                );
              })}
            </div>}
      </div>
      <IdentityModal editing={editing} setEditing={setEditing} />
    </div>
  );
}

function IdentityWorkbench({ identity, onEdit, onTrash }: {
  identity: Decrypted<IdentityPayload>; onEdit: () => void; onTrash: () => void;
}) {
  const { accounts, assets, links, prefs, user, offline } = useVault();
  const saveAccount = useVault((st) => st.saveAccount);
  const saveAsset = useVault((st) => st.saveAsset);
  const [pickOpen, setPickOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const identityMenuRef = useRef<HTMLDivElement>(null);
  useDismissableLayer(mobileMenuOpen, () => setMobileMenuOpen(false), [identityMenuRef]);
  const overviewFeature = useFeature('identity_overview');
  const assetsEnabled = useFeature('digital_assets').enabled;
  const bulkEnabled = useFeature('bulk_import_export').enabled;
  const [tab, setTab] = useState<'overview' | 'accounts' | 'assets'>(
    overviewFeature.enabled ? 'overview' : 'accounts');
  // Downgrade while open: overview falls back to the accounts tab.
  const effectiveTab = tab === 'overview' && !overviewFeature.enabled
    ? 'accounts' : tab;
  const [focusRequest, setFocusRequest] = useState<{ id: string; nonce: number } | null>(null);
  const [newAccountOpen, setNewAccountOpen] = useState(false);
  const [assetEditing, setAssetEditing] = useState<any>(null);
  const linked = accounts.filter((a) => !a.deletedAt
    && links.some((l) => l.identityId === identity.id && l.accountId === a.id));
  const ownAssets = assets.filter((a) => a.ownerType === 'identity' && a.ownerId === identity.id && !a.deletedAt);
  const startNewAccount = () => {
    if (offline) { toast('离线只读模式：联网后可新建'); return; }
    const effMax = user?.effectiveMaxAccounts ?? user?.maxAccounts ?? -1;
    if (user && effMax !== -1
      && accounts.filter((a) => !a.deletedAt).length >= effMax) {
      if (__FV_EDITION__ === 'pro') showUpgrade(user.planExpired
        ? '套餐已到期，现有数据可正常查看，续费后恢复新增'
        : `账号配额已达上限（${effMax} 个）`);
      return;
    }
    setNewAccountOpen(true);
  };
  const openAccountDetail = (id: string) => {
    setTab('accounts');
    setFocusRequest({ id, nonce: Date.now() });
  };

  async function exportIdentity(format: 'apple' | 'native') {
    if (!bulkEnabled) return;
    if (user?.canExport === false) { toast(__FV_EDITION__ === 'pro' ? '管理员已禁用导出' : '导出已被禁用'); return; }
    if (!(await requestMasterVerify(`按身份导出「${identity.payload.name}」`))) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const safeName = identity.payload.name.replace(/[^\w一-龥-]+/g, '_');
    if (format === 'apple') {
      const items = linked.map((a) => ({ account: a.payload,
        assets: assets.filter((x) => x.ownerType === 'account' && x.ownerId === a.id && !x.deletedAt).map((x) => x.payload) }));
      const { exportAppleCsv } = await import('../importers/index.js');
      download(`facetvault-${safeName}-apple-${stamp}.csv`, exportAppleCsv(items, prefs.statuses), 'text/csv');
    } else {
      const backup = {
        format: 'facetvault-native-v1', exportedAt: new Date().toISOString(), encrypted: false,
        data: {
          accounts: linked.map((a) => ({ id: a.id, ...a.payload })),
          identities: [{ id: identity.id, ...identity.payload }],
          links: linked.map((a) => ({ identityId: identity.id, accountId: a.id })),
          assets: assets.filter((a) => !a.deletedAt
            && ((a.ownerType === 'identity' && a.ownerId === identity.id)
              || (a.ownerType === 'account' && linked.some((x) => x.id === a.ownerId))))
            .map((a) => ({ id: a.id, ownerType: a.ownerType, ownerId: a.ownerId, ...a.payload })),
          statuses: prefs.statuses,
        },
      };
      download(`facetvault-${safeName}-backup-${stamp}.json`, JSON.stringify(backup, null, 2), 'application/json');
    }
    toast('已导出');
  }

  // Accounts tab right canvas: only the selected account detail. Identity
  // assets/actions live in the top bar + assets tab, not duplicated here.
  const rightEmpty = linked.length === 0 ? (
    <div className="flex flex-1 items-center justify-center">
      <Empty icon={Users} title="暂无关联账号"
        description={`「${identity.payload.name}」还没有关联账号，从账号池勾选或新建一个`}
        action={<button type="button" className={btnPrimaryCompact}
          onClick={() => setPickOpen(true)}>关联已有账号</button>} />
    </div>
  ) : (
    <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 text-center">
      <IdentityEmblem icon={identity.payload.icon} color={identity.payload.color} size={40} />
      <p className="text-sm font-medium">{identity.payload.name}</p>
      <p className="text-sm tabular-nums text-sub">{linked.length} 个关联账号 · 从左侧选择账号查看详情</p>
      {identity.payload.tags.length > 0 && (
        <p className="mt-1 flex flex-wrap justify-center gap-1">
          {identity.payload.tags.map((t) => <span key={t} className="rounded-full bg-muted px-2 py-0.5 text-xs">{t}</span>)}
        </p>
      )}
    </div>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
    <div className="fv-glass relative z-20 flex shrink-0 items-center gap-2 border-b border-hairline px-3 py-2 md:px-4">
      <IdentityEmblem icon={identity.payload.icon} color={identity.payload.color} size={24} />
      <span className="min-w-0 truncate text-sm font-semibold">{identity.payload.name}</span>
      <span className="hidden shrink-0 text-xs tabular-nums text-sub sm:inline">{linked.length} 个账号 · {ownAssets.length} 项专属资产</span>
      <div className="relative ml-auto shrink-0" ref={identityMenuRef}>
        <button type="button" aria-label="身份操作" title="身份操作" aria-haspopup="menu" aria-expanded={mobileMenuOpen}
          className="grid min-h-11 min-w-11 place-items-center rounded-lg border border-hairline text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-9 md:min-w-9"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
          <MoreHorizontal size={17} strokeWidth={1.75} /></button>
        {mobileMenuOpen && (
            <div role="menu" className="fv-menu fv-shadow-modal absolute right-0 top-full z-20 mt-1.5 w-64 rounded-[14px] bg-surface p-1">
              <GatedMenuItem feature="bulk_import_export" label="导出该身份账号 · Apple CSV"
                icon={Download} className={menuItemCls}>
              <button type="button" role="menuitem" className={menuItemCls} disabled={user?.canExport === false}
                title={user?.canExport === false ? (__FV_EDITION__ === 'pro' ? '管理员已禁用导出' : '导出已被禁用') : undefined}
                onClick={() => { setMobileMenuOpen(false); exportIdentity('apple'); }}>
                <Download size={15} strokeWidth={1.75} />导出该身份账号 · Apple CSV</button>
              </GatedMenuItem>
              <GatedMenuItem feature="bulk_import_export" label="导出该身份账号 · JSON"
                icon={Download} className={menuItemCls}>
              <button type="button" role="menuitem" className={menuItemCls} disabled={user?.canExport === false}
                title={user?.canExport === false ? (__FV_EDITION__ === 'pro' ? '管理员已禁用导出' : '导出已被禁用') : undefined}
                onClick={() => { setMobileMenuOpen(false); exportIdentity('native'); }}>
                <Download size={15} strokeWidth={1.75} />导出该身份账号 · JSON</button>
              </GatedMenuItem>
              <p className="px-3 py-1.5 text-xs text-sub">明文导出前需重新验证主密码</p>
              <div className="border-t border-hairline">
                <button type="button" role="menuitem" className={menuItemCls}
                  onClick={() => { setMobileMenuOpen(false); onEdit(); }}><Pencil size={15} strokeWidth={1.75} />编辑身份</button>
                <button type="button" role="menuitem" className={`${menuItemCls} text-danger-text`}
                  onClick={() => { setMobileMenuOpen(false); onTrash(); }}><Trash2 size={15} strokeWidth={1.75} />移入回收站</button>
              </div>
            </div>
        )}
      </div>
    </div>
    <div className="fv-glass flex shrink-0 gap-1 border-b border-hairline px-3 py-2 md:px-4" role="tablist" aria-label="身份工作台视图">
      {([['overview', '一览'], ['accounts', `关联账号 (${linked.length})`], ['assets', `专属资产 (${ownAssets.length})`]] as const)
        .filter(([k]) => k !== 'overview'
          || overviewFeature.enabled || overviewFeature.display === 'lock')
        .map(([k, label]) => {
          const lockedTab = k === 'overview' && !overviewFeature.enabled;
          return (
        <button key={k} type="button" role="tab" aria-selected={effectiveTab === k}
          aria-label={lockedTab ? '身份一览未开通，升级套餐解锁' : undefined}
          className={`flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm transition duration-150 active:scale-[0.98] md:min-h-8 ${effectiveTab === k ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]' : 'text-sub hover:text-text'}`}
          onClick={() => lockedTab
            ? void overviewFeature.goUpgrade() : setTab(k)}>
          {lockedTab && <Lock size={13} strokeWidth={1.75} aria-hidden />}
          {label}
          {lockedTab && <span className="text-xs font-medium text-primary">升级解锁</span>}
        </button>
          );
        })}
    </div>
    {effectiveTab === 'overview'
      ? <IdentityOverview identity={identity} linked={linked} ownAssets={ownAssets}
          onPickAccounts={() => setPickOpen(true)}
          onNewAccount={startNewAccount}
          onNewAsset={() => setAssetEditing('new')}
          onEditAsset={(a: any) => setAssetEditing(a)}
          onViewAccounts={() => setTab('accounts')}
          onViewAssets={() => setTab('assets')}
          onSelectAccount={openAccountDetail} />
      : effectiveTab === 'assets'
      ? <IdentityAssets identity={identity} ownAssets={ownAssets}
          onAddAsset={() => setAssetEditing('new')}
          onEditAsset={(a: any) => setAssetEditing(a)} />
      : <AccountWorkspace scopeAccounts={linked} scopeKey={`identity-${identity.id}`}
      title={identity.payload.name} identityId={identity.id} identityName={identity.payload.name}
      rightEmpty={rightEmpty} autoSelect={false} focusRequest={focusRequest}
      plusMenuExtra={(close) => (
        <button type="button" className={menuItemCls} onClick={() => { close(); setPickOpen(true); }}>
          <UserPlus strokeWidth={1.75} size={15} /><span className="whitespace-nowrap">关联已有账号</span></button>
      )}
      menuExtra={(
        <>
          <button type="button" className={menuItemCls} onClick={() => setPickOpen(true)}>
            <UserPlus strokeWidth={1.75} size={15} />从账号池勾选</button>
          <button type="button" className={menuItemCls} onClick={onEdit}><Pencil strokeWidth={1.75} size={15} />编辑身份</button>
        </>
      )} />}
      <Modal open={newAccountOpen} onClose={() => setNewAccountOpen(false)} title="新建关联账号" wide>
        <p className="mb-3 inline-flex rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
          保存后将自动关联至：{identity.payload.name}</p>
        <AccountForm warnDuplicate
          onCancel={() => setNewAccountOpen(false)}
          onSave={async (payload: AccountPayload) => {
            const id = await saveAccount(null, payload, [identity.id]);
            setNewAccountOpen(false); toast('已保存');
            openAccountDetail(id);
          }} />
      </Modal>
      <Modal open={!!assetEditing && (assetEditing !== 'new' || assetsEnabled)}
        onClose={() => setAssetEditing(null)}
        title={assetEditing === 'new' ? '添加身份专属资产' : '编辑资产'}>
        <AssetForm scope="identity" initial={assetEditing !== 'new' ? assetEditing?.payload : undefined}
          onCancel={() => setAssetEditing(null)}
          onSave={async (payload: AssetPayload) => {
            await saveAsset(assetEditing !== 'new' ? assetEditing.id : null,
              'identity', identity.id, payload);
            setAssetEditing(null); toast('资产已保存');
          }} />
      </Modal>
      <PickAccountsModal open={pickOpen} onClose={() => setPickOpen(false)} identityId={identity.id} />
    </div>
  );
}

/** Identity overview （一览）: Inset Grouped summary + account/asset
 *  previews (top 5). Desktop two columns, mobile single column. */
function IdentityOverview({ identity, linked, ownAssets, onPickAccounts,
  onNewAccount, onNewAsset, onEditAsset, onViewAccounts, onViewAssets,
  onSelectAccount }: {
  identity: Decrypted<IdentityPayload>;
  linked: Decrypted<AccountPayload>[];
  ownAssets: any[];
  onPickAccounts: () => void; onNewAccount: () => void;
  onNewAsset: () => void; onEditAsset: (a: any) => void;
  onViewAccounts: () => void; onViewAssets: () => void;
  onSelectAccount: (id: string) => void;
}) {
  const prefs = useVault((st) => st.prefs);
  const offline = useVault((st) => st.offline);
  const warnDays = normalizeExpiryWarnDays(prefs.assetExpiryWarnDays);
  const previewAccounts = useMemo(() => [...linked].sort((a, b) =>
    Number(!!b.payload.pinned) - Number(!!a.payload.pinned)
    || (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 5), [linked]);
  const sortedAssets = useMemo(() => [...ownAssets].sort((a, b) => {
    const ea = a.payload.expiresAt ?? null; const eb = b.payload.expiresAt ?? null;
    if (ea != null && eb != null) return ea - eb;
    if (ea != null) return -1;
    if (eb != null) return 1;
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  }), [ownAssets]);
  const previewAssets = sortedAssets.slice(0, 5);
  const expiring = sortedAssets.filter((a) => a.payload.expiresAt != null
    && daysUntil(a.payload.expiresAt) <= warnDays);
  const nearest = expiring[0];
  const bothEmpty = linked.length === 0 && ownAssets.length === 0;
  const groupCard = 'divide-y divide-hairline overflow-hidden rounded-[12px] bg-surface fv-shadow-card';
  const expiryLabel = (ts: number) => {
    const d = daysUntil(ts);
    if (d < 0) return { text: `已过期 ${-d} 天`, cls: 'font-medium text-danger-text' };
    if (d === 0) return { text: '今天到期', cls: 'font-medium text-warn-text' };
    if (d <= warnDays) return { text: `${d} 天后到期`, cls: 'font-medium text-warn-text' };
    return { text: `到期 ${new Date(ts).toLocaleDateString()}`, cls: 'text-sub' };
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-6 md:px-8 md:py-6">
        <h2 className={`${sectionTitleCls} mb-2 px-1`}>概览</h2>
        <div className={groupCard}>
          <div className="flex items-center gap-3 px-4 py-3.5">
            <IdentityEmblem icon={identity.payload.icon} color={identity.payload.color} size={40} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold tracking-[-0.01em]">{identity.payload.name}</p>
              <p className="text-sm tabular-nums text-sub">
                {linked.length} 个关联账号 · {ownAssets.length} 项专属资产</p>
            </div>
            {identity.payload.tags.length > 0 && (
              <span className="flex shrink-0 flex-wrap justify-end gap-1">
                {identity.payload.tags.map((t) => (
                  <span key={t} className="rounded-full bg-muted px-2 py-0.5 text-xs">{t}</span>))}
              </span>)}
          </div>
          <div className="flex items-start gap-3 px-4 py-3">
            <span className="w-16 shrink-0 text-xs leading-5 text-sub">备注</span>
            <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-5">
              {identity.payload.notes || <span className="text-sub">暂无备注</span>}</p>
          </div>
          <div className="flex items-start gap-3 px-4 py-3">
            <span className="w-16 shrink-0 text-xs leading-5 text-sub">临期提醒</span>
            {nearest ? (
              <p className="flex min-w-0 flex-1 items-center gap-1.5 text-sm leading-5">
                <TriangleAlert size={14} strokeWidth={1.75} className="shrink-0 text-warn-text" />
                <span className="min-w-0">
                  <span className="tabular-nums">{expiring.length}</span> 项资产临期/已过期，
                  最近「{nearest.payload.name}」
                  <span className={expiryLabel(nearest.payload.expiresAt).cls}>
                    {expiryLabel(nearest.payload.expiresAt).text}</span>
                </span>
              </p>
            ) : (
              <p className="min-w-0 flex-1 text-sm leading-5 text-sub">
                未来 <span className="tabular-nums">{warnDays}</span> 天内无临期资产</p>
            )}
          </div>
        </div>

        {bothEmpty ? (
          <div className="mt-4 rounded-[12px] bg-surface fv-shadow-card">
            <Empty icon={Users} title="这个身份还是空的"
              description="关联或新建账号，添加专属资产"
              action={(
                <span className="flex flex-wrap justify-center gap-2">
                  <button type="button" className={btnPrimaryCompact} onClick={onPickAccounts}>
                    关联已有账号</button>
                  <button type="button" className={btnGhost} disabled={offline} onClick={onNewAccount}>
                    <Plus strokeWidth={1.75} size={15} />新建账号</button>
                  <GatedButton feature="digital_assets" label="添加专属资产" className={btnGhost} disabled={offline}>
                    <button type="button" className={btnGhost} disabled={offline} onClick={onNewAsset}>
                      <Plus strokeWidth={1.75} size={15} />添加专属资产</button>
                  </GatedButton>
                </span>)} />
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-2 lg:gap-4">
            <section aria-label="关联账号预览">
              <div className="mb-2 flex items-center gap-1 px-1">
                <h2 className={`${sectionTitleCls} mr-auto`}>
                  关联账号 <span className="tabular-nums">{linked.length}</span></h2>
                <button type="button" className={btnText} disabled={offline} onClick={onNewAccount}>
                  <Plus strokeWidth={1.75} size={14} />新建关联账号</button>
                <button type="button" className={btnText} onClick={onViewAccounts}>
                  查看全部<ChevronRight strokeWidth={1.75} size={14} /></button>
              </div>
              <div className={groupCard}>
                {previewAccounts.map((a) => {
                  const loginId = a.payload.account || a.payload.username;
                  return (
                    <div key={a.id} role="button" tabIndex={0}
                      aria-label={`查看 ${a.payload.service} 账号详情`}
                      className="flex min-h-11 cursor-pointer items-center gap-2.5 px-3.5 py-2 transition hover:bg-hover/50 dark:hover:bg-white/[0.04]"
                      onClick={() => onSelectAccount(a.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault(); onSelectAccount(a.id);
                        }
                      }}>
                      <ServiceBadge service={a.payload.service}
                        serviceKey={a.payload.serviceKey} size={30}
                        url={a.payload.url} override={a.payload.iconOverride} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="fv-private truncate text-sm font-medium">{a.payload.service}</span>
                          {a.payload.pinned && (
                            <Star size={12} strokeWidth={1.75} className="shrink-0 fill-warn text-warn" />)}
                        </span>
                        <span className="fv-private mono block truncate text-xs text-sub">
                          {loginId || a.payload.platformId || '—'}</span>
                      </span>
                      {loginId && <CopyBtn text={loginId} label="登录 ID" icon="user" />}
                      {a.payload.password && (
                        <CopyBtn text={a.payload.password} label="密码" icon="key" />)}
                      <ChevronRight size={15} strokeWidth={1.75} className="shrink-0 text-faint" />
                    </div>
                  );
                })}
                {linked.length === 0 && (
                  <div className="px-4 py-5 text-center">
                    <p className="text-sm text-sub">暂无关联账号</p>
                    <span className="mt-3 flex flex-wrap justify-center gap-2">
                      <button type="button" className={btnPrimaryCompact} onClick={onPickAccounts}>
                        关联已有账号</button>
                      <button type="button" className={btnGhost} disabled={offline} onClick={onNewAccount}>
                        <Plus strokeWidth={1.75} size={15} />新建账号</button>
                    </span>
                  </div>
                )}
              </div>
            </section>

            <section aria-label="专属资产预览">
              <div className="mb-2 flex items-center gap-1 px-1">
                <h2 className={`${sectionTitleCls} mr-auto`}>
                  专属资产 <span className="tabular-nums">{ownAssets.length}</span></h2>
                <GatedButton feature="digital_assets" label="新建专属资产" className={btnText} disabled={offline}>
                  <button type="button" className={btnText} disabled={offline} onClick={onNewAsset}>
                    <Plus strokeWidth={1.75} size={14} />新建专属资产</button>
                </GatedButton>
                <button type="button" className={btnText} onClick={onViewAssets}>
                  查看全部<ChevronRight strokeWidth={1.75} size={14} /></button>
              </div>
              <div className={groupCard}>
                {previewAssets.map((a) => {
                  const type = resolveAssetType(a.payload.category, prefs.assetTypes);
                  const sensitive = (a.payload.customFields ?? [])
                    .find((f: any) => f.sensitive && f.value);
                  const exp = a.payload.expiresAt != null
                    ? expiryLabel(a.payload.expiresAt) : null;
                  return (
                    <div key={a.id} role="button" tabIndex={0}
                      aria-label={`编辑资产 ${a.payload.name}`}
                      className="flex min-h-11 cursor-pointer items-center gap-2.5 px-3.5 py-2 transition hover:bg-hover/50 dark:hover:bg-white/[0.04]"
                      onClick={() => onEditAsset(a)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault(); onEditAsset(a);
                        }
                      }}>
                      <AssetTypeIcon icon={type.icon} color={type.color} />
                      <span className="min-w-0 flex-1">
                        <span className="fv-private block truncate text-sm font-medium">
                          {a.payload.name}
                          <span className="ml-2 text-xs font-normal" style={{ color: type.color }}>
                            {type.label}</span>
                        </span>
                        <span className={`block truncate text-xs tabular-nums ${exp ? exp.cls : 'text-sub'}`}>
                          {exp ? exp.text : (a.payload.value ? '无到期日期' : a.payload.status)}
                        </span>
                      </span>
                      {sensitive
                        ? <CopyBtn text={sensitive.value} label={sensitive.key} sensitive />
                        : a.payload.value
                          ? <CopyBtn text={a.payload.value} label="资产值" /> : null}
                      <ChevronRight size={15} strokeWidth={1.75} className="shrink-0 text-faint" />
                    </div>
                  );
                })}
                {ownAssets.length === 0 && (
                  <div className="px-4 py-5 text-center">
                    <p className="text-sm text-sub">
                      暂无专属资产，如实体手机号、信用卡、硬件钱包</p>
                    <span className="mt-3 flex justify-center">
                      <GatedButton feature="digital_assets" label="添加专属资产" className={btnPrimaryCompact} disabled={offline}>
                        <button type="button" className={btnPrimaryCompact} disabled={offline}
                          onClick={onNewAsset}>添加专属资产</button>
                      </GatedButton>
                    </span>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function IdentityAssets({ identity, ownAssets, onAddAsset, onEditAsset }: any) {
  const sync = useVault((s) => s.sync);
  const offline = useVault((s) => s.offline);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[660px] px-5 pb-24 pt-6 md:px-8 md:py-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">身份专属资产
            <span className="ml-2 text-sm font-normal tabular-nums text-sub">{ownAssets.length} 项</span></h2>
          <GatedButton feature="digital_assets" label="添加资产" className={btnPrimary} disabled={offline}>
            <button type="button" className={btnPrimary} disabled={offline}
              onClick={onAddAsset}><Plus strokeWidth={1.75} size={16} />添加资产</button>
          </GatedButton>
        </div>
        {identity.payload.notes && <p className="mb-3 whitespace-pre-wrap text-sm text-sub">{identity.payload.notes}</p>}
        <div className="space-y-2">
          {ownAssets.map((a: any) => (
            <AssetCard key={a.id} asset={a} onEdit={() => onEditAsset(a)}
              onDelete={async () => { await api('/trash/move', { method: 'POST', body: { assets: [a.id] } }); await sync(); toast('资产已移入回收站'); }} />
          ))}
          {ownAssets.length === 0 && (
            <Empty icon={Package} title="暂无专属资产"
              description="只属于这个身份的资产"
              action={<GatedButton feature="digital_assets" label="添加资产" className={btnPrimaryCompact} disabled={offline}>
                <button type="button" className={btnPrimaryCompact} disabled={offline}
                  onClick={onAddAsset}>添加资产</button>
              </GatedButton>} />
          )}
        </div>
      </div>
    </div>
  );
}


export function IdentityModal({ editing, setEditing }: any) {
  const saveIdentity = useVault((s) => s.saveIdentity);
  const accounts = useVault((s) => s.accounts).filter((a) => !a.deletedAt);
  const identities = useVault((s) => s.identities).filter((i) => !i.deletedAt);
  const [form, setForm] = useState<IdentityPayload | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  if (!editing) return null;
  const defaultColor = IDENTITY_COLORS.find((c) => !identities.some((i) => i.payload.color === c))
    ?? IDENTITY_COLORS[identities.length % IDENTITY_COLORS.length];
  const current = form ?? (editing === 'new'
    ? { schemaVersion: 1 as const, name: '', color: defaultColor, icon: 'User', tags: [], notes: '' }
    : editing.payload);
  const set = (patch: Partial<IdentityPayload>) => setForm({ ...current, ...patch });
  const initialPayload = editing === 'new'
    ? { schemaVersion: 1 as const, name: '', color: defaultColor, icon: 'User', tags: [], notes: '' }
    : editing.payload;
  const dirty = picked.size > 0
    || (form !== null && JSON.stringify(form) !== JSON.stringify(initialPayload));
  const forceClose = () => { setConfirmDiscard(false); setEditing(null); setForm(null); setPicked(new Set()); };
  const close = () => { if (dirty) setConfirmDiscard(true); else forceClose(); };
  return (
    <Modal open onClose={close} title={editing === 'new' ? '新建身份' : '编辑身份'}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        if (!current.name.trim()) { setError('身份名称必填'); return; }
        setBusy(true);
        try {
          const id = await saveIdentity(editing === 'new' ? null : editing.id, current,
            editing === 'new' ? [...picked] : undefined);
          forceClose(); toast('已保存');
          if (editing === 'new') navigate(`/identities/${encodeURIComponent(id)}`);
        } catch (err: any) { setError(err.message); }
        finally { setBusy(false); }
      }}>
        <div className="flex items-end gap-3">
          <IdentityEmblem icon={current.icon} color={current.color} size={44} />
          <div className="min-w-0 flex-1">
            <Field label="身份名称"><input className={inputCls} value={current.name}
              onChange={(e) => set({ name: e.target.value })} placeholder="个人主身份 / 海外工作马甲" /></Field>
          </div>
        </div>
        <div>
          <span className="text-xs font-medium text-sub">徽章图标</span>
          <div className="mt-1.5 grid grid-cols-8 gap-1">
            {IDENTITY_ICON_NAMES.map((name) => {
              const active = normalizeIdentityIcon(current.icon) === name;
              return (
                <button type="button" key={name} title={name} aria-label={`徽章图标 ${name}`}
                  aria-pressed={active}
                  className={`flex min-h-11 min-w-11 items-center justify-center rounded-lg transition duration-150 active:scale-[0.98] hover:bg-muted ${active ? 'bg-primary/10 ring-1 ring-inset ring-primary/50' : ''}`}
                  onClick={() => set({ icon: name })}>
                  <IdentityEmblem icon={name} color={current.color} size={30} />
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <span className="text-xs font-medium text-sub">颜色</span>
          <div className="mt-1 flex flex-wrap gap-1">{IDENTITY_COLORS.map((c) => (
            <button type="button" key={c} aria-label={`颜色 ${c}`} aria-pressed={current.color === c}
              className="grid min-h-11 min-w-11 place-items-center rounded-full transition duration-150 active:scale-[0.98] md:min-h-8 md:min-w-8"
              onClick={() => set({ color: c })}>
              <span aria-hidden className={`h-8 w-8 rounded-full md:h-7 md:w-7 ${current.color === c ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''}`}
                style={{ background: c }} /></button>))}</div>
        </div>
        <Field label="标签（逗号分隔）"><input className={inputCls} value={current.tags.join(',')}
          onChange={(e) => set({ tags: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></Field>
        <Field label="备注"><textarea className={`${inputCls} resize-none`} rows={2} value={current.notes}
          onChange={(e) => set({ notes: e.target.value })} /></Field>
        {editing === 'new' && accounts.length > 0 && (
          <div>
            <span className="text-xs font-medium text-sub">从账号池勾选已有账号</span>
            <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-hairline">
              {accounts.map((a) => (
                <label key={a.id} className="flex min-h-11 cursor-pointer items-center gap-1 px-3 text-sm transition duration-150 hover:bg-muted md:min-h-9">
                  <Checkbox checked={picked.has(a.id)} ariaLabel="选择账号" onChange={() => {
                    const n = new Set(picked); n.has(a.id) ? n.delete(a.id) : n.add(a.id); setPicked(n);
                  }} />
                  <span className="font-medium">{a.payload.service}</span>
                  <span className="mono truncate text-sub">{a.payload.account}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {error && <p className="text-sm text-danger-text">{error}</p>}
        <div className={modalFooterCls}>
          <button type="button" className={btnGhost} disabled={busy} onClick={close}>取消</button>
          <AsyncButton type="submit" className={btnPrimary} busy={busy} busyLabel="保存中…">保存</AsyncButton>
        </div>
        <DiscardConfirm open={confirmDiscard} onKeep={() => setConfirmDiscard(false)} onDiscard={forceClose} />
      </form>
    </Modal>
  );
}

function PickAccountsModal({ open, onClose, identityId }: any) {
  const { accounts, links } = useVault();
  const sync = useVault((s) => s.sync);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const candidates = accounts.filter((a) => !a.deletedAt
    && !links.some((l) => l.identityId === identityId && l.accountId === a.id)
    && `${a.payload.service} ${a.payload.account}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal open={open} onClose={onClose} title="从账号池勾选">
      <div className="relative mb-3">
        <Search strokeWidth={1.75} size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-sub" />
        <input className={`${inputCls} pl-9`} placeholder="搜索账号…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="max-h-72 overflow-y-auto rounded-lg border border-hairline">
        {candidates.map((a) => (
          <label key={a.id} className="flex min-h-11 cursor-pointer items-center gap-1 px-3 text-sm transition duration-150 hover:bg-muted md:min-h-9">
            <Checkbox checked={picked.has(a.id)} ariaLabel="选择账号" onChange={() => {
              const n = new Set(picked); n.has(a.id) ? n.delete(a.id) : n.add(a.id); setPicked(n);
            }} />
            <span className="font-medium">{a.payload.service}</span>
            <span className="mono truncate text-sub">{a.payload.account}</span>
          </label>
        ))}
        {candidates.length === 0 && <p className="p-4 text-sm text-sub">没有可添加的账号</p>}
      </div>
      <div className={`${modalFooterCls} mt-4`}>
        <button type="button" className={btnGhost} onClick={onClose}>取消</button>
        <AsyncButton className={btnPrimary} disabled={picked.size === 0} onClick={async () => {
          await api(`/vault/identities/${identityId}/links`, { method: 'POST', body: { addAccountIds: [...picked] } });
          await sync(); toast(`已添加 ${picked.size} 个账号`); onClose();
        }}>添加 {picked.size} 个</AsyncButton>
      </div>
    </Modal>
  );
}
