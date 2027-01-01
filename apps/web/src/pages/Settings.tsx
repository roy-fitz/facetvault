import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { X, KeyRound, MonitorSmartphone, ScrollText, Printer, Tag, Package, Keyboard } from 'lucide-react';
import { useVault } from '../stores/vault.js';
import { api } from '../lib/api.js';
import { deriveKeys, wrapDek, randomSaltB64 } from '../crypto/index.js';
import { Field, inputCls, btnPrimary, btnGhost, cardCls, StatusBadge, AsyncButton, Checkbox, Modal, EntryRow, PageLoading, h1Cls, pageNarrowCls } from '../components/ui/index.js';
import { AppleSelect, type AppleSelectOption } from '../components/appleControls.js';
import { toast, copyText, ConfirmModal, download, PasswordStrengthBar, AssetTypeIcon, ASSET_TYPE_ICON_NAMES, GatedButton } from '../components/shared.js';
import { FeatureGate, useFeature, type FeatureKey } from '../modules/featureGate.js';
import { Lock } from 'lucide-react';
import { withAssetTypeDefaults, resolvePlan, type AssetTypeOption, type AssetTypeScope } from '@facetvault/shared';
import { QUICK_FIELDS, appendQuickField, normalizeExpiryWarnDays } from '../lib/convenience.js';
import { Pencil, Trash2, Plus, ChevronLeft } from 'lucide-react';
import * as idb from '../db/idb.js';
import { friendlyUa } from '../lib/ua.js';
import { printRecoveryCard } from '../lib/recoveryCard.js';
import { navigate, type SettingsTab } from '../lib/router.js';
import { ShortcutsModal } from '../components/shortcutsSettings.js';
import { UserAvatar } from '../components/userAvatar.js';
import { ToggleSwitch, PasswordInput } from '../components/authBits.js';
import { createPersistFromPassword, clearPersistAll,
  clearPersistCredential } from '../lib/sessionPersist.js';
import { ProfileModal } from '../components/profile.js';
import { normalizeShortcuts, formatShortcut, isMacPlatform } from '../lib/shortcuts.js';
// Import/export (parsers + emergency HTML generator) loads on demand only.
const ImportExportPage = lazy(() => import('./ImportExport.js').then((m) => ({ default: m.ImportExportPage })));
import { SecurityRowsTop, SecurityRowAltReset, proAuditLabels, proSecurityCopy, RecoveryCardExtraRow, StorageCard } from '../lib/editionRegistry.js';
import { setAccessToken } from '../lib/api.js';
import type { SessionInfo, AuditLogEntry } from '@facetvault/shared';

function PrefSelect({ value, disabled, onChange, options, ariaLabel }: {
  value: string | number; disabled?: boolean; ariaLabel?: string;
  onChange: (v: string) => void; options: AppleSelectOption[];
}) {
  return <AppleSelect value={String(value)} disabled={disabled} onChange={onChange}
    options={options} ariaLabel={ariaLabel} />;
}
/** Apple segmented control for short preference choices: one tap, no menu. */
function PrefSegmented({ value, disabled, onChange, options, ariaLabel }: {
  value: string | number; disabled?: boolean; ariaLabel?: string;
  onChange: (v: string) => void; options: AppleSelectOption[];
}) {
  return (
    <div className="flex gap-1 rounded-full bg-muted p-0.5 dark:bg-white/[0.04]" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button type="button" key={o.value} role="radio" aria-checked={String(value) === o.value}
          disabled={disabled} onClick={() => onChange(o.value)}
          className={`min-h-11 flex-1 whitespace-nowrap rounded-full px-2 text-[13px] tabular-nums transition duration-150 active:scale-[0.98] disabled:opacity-50 md:min-h-8 ${
            String(value) === o.value
              ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]'
              : 'text-sub hover:text-text'}`}>{o.label}</button>
      ))}
    </div>
  );
}
/** Apple Settings row: label left, control right on desktop; stacked on mobile. */
function PrefRow({ label, desc, children, controlCls = 'sm:w-[300px]' }: {
  label: string; desc?: string; children: ReactNode; controlCls?: string;
}) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        {desc && <span className="mt-0.5 block text-xs text-sub">{desc}</span>}
      </span>
      <div className={`shrink-0 ${controlCls}`}>{children}</div>
    </div>
  );
}
export function SettingsPage({ tab = 'security' }: { tab?: SettingsTab } = {}) {
  const { user, prefs, plans } = useVault();
  // security_audit is a pro-tier module key: the community registry
  // strips it, hence the cast — there the payload carries no feature
  // list; community whitelist keeps sessions/logs available.
  const securityFeature = useFeature('security_audit' as string as FeatureKey);
  const emergencyEnabled = useFeature('emergency_kit').enabled;
  const savePrefs = useVault((s) => s.savePrefs);
  const sync = useVault((s) => s.sync);
  const [oldPw, setOldPw] = useState(''); const [newPw, setNewPw] = useState(''); const [newPw2, setNewPw2] = useState('');
  const [error, setError] = useState('');
  const [newStatus, setNewStatus] = useState({ label: '', color: '#7A6B8A' });
  const [typeScope, setTypeScope] = useState<AssetTypeScope>('account');
  const [typeDraft, setTypeDraft] = useState<AssetTypeOption | null>(null);
  const assetTypes = withAssetTypeDefaults(prefs.assetTypes);
  const [prefsBusy, setPrefsBusy] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [secModal, setSecModal] = useState<'password' | 'sessions' | 'audit' | 'recovery' | null>(null);
  const [prefsModal, setPrefsModal] = useState<'statuses' | 'types' | 'shortcuts' | null>(null);
  const [confirmStatus, setConfirmStatus] = useState<{ id: string; label: string } | null>(null);
  const [confirmType, setConfirmType] = useState<{ id: string; label: string } | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [sessionCount, setSessionCount] = useState<number | null>(null);
  const [persistPwOpen, setPersistPwOpen] = useState(false);
  const [persistPw, setPersistPw] = useState('');
  const [persistBusy, setPersistBusy] = useState(false);
  const [persistError, setPersistError] = useState('');
  // Plan name/badge + quotas at the top must reflect admin changes without
  // waiting for the 60s background sync.
  useEffect(() => { sync({ silent: true }).catch(() => {}); }, [sync]);
  useEffect(() => {
    if (tab !== 'security' || !securityFeature.enabled) return;
    api('/auth/sessions')
      .then((d) => setSessionCount((Array.isArray(d) ? d : d.sessions ?? []).length))
      .catch(() => setSessionCount(null));
  }, [tab, secModal, securityFeature.enabled]);
  const savePrefsBusy = async (fn: () => Promise<void>) => {
    if (prefsBusy) return;
    setPrefsBusy(true);
    try { await fn(); toast('已保存'); } finally { setPrefsBusy(false); }
  };
  if (!user) return null;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
    <div className={`${pageNarrowCls} space-y-4`}>
      <h1 className={h1Cls}>个人设置</h1>
      <div className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-full bg-muted p-0.5 dark:bg-white/[0.04]" role="tablist">
        {([['security', '安全'], ['prefs', '偏好'], ['import', '导入与导出']] as [SettingsTab, string][]).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k}
            className={`min-h-11 whitespace-nowrap rounded-full px-3.5 text-sm transition duration-150 active:scale-[0.98] md:min-h-8 ${tab === k ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]' : 'text-sub hover:text-text'}`}
            onClick={() => navigate(`/settings?tab=${k}`)}>{label}</button>
        ))}
      </div>
      <div className={`${cardCls} flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3`}>
        <UserAvatar user={user} size={40} />
        <span className="min-w-0 flex-1 basis-44">
          <span className="block truncate font-medium" title={user.username || user.email}>
            {user.username || user.email}</span>
          {user.username && <span className="mono block truncate text-xs text-sub">{user.email}</span>}
        </span>
        <button type="button" className={btnGhost} onClick={() => setProfileOpen(true)}>
          个人资料</button>
        {__FV_EDITION__ === 'pro' && (<>
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium dark:bg-white/[0.06]">{user.role === 'super_admin' || user.role === 'admin' ? '超级管理员' : user.role === 'ops_admin' ? '运营管理员' : user.role === 'support' ? '客服' : '普通用户'}</span>
        {(() => { const plan = resolvePlan(plans, user.plan); return (
          <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
            style={{ color: plan.color, background: `${plan.color}1F` }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: plan.color }} />{plan.name}</span>
        ); })()}
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs tabular-nums text-sub dark:bg-white/[0.06]">
          账号配额 {(user.effectiveMaxAccounts ?? user.maxAccounts) === -1 ? '不限' : (user.effectiveMaxAccounts ?? user.maxAccounts)}</span>
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs tabular-nums text-sub dark:bg-white/[0.06]">
          身份配额 {(user.effectiveMaxIdentities ?? user.maxIdentities) === -1 ? '不限' : (user.effectiveMaxIdentities ?? user.maxIdentities)}</span>
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs tabular-nums text-sub dark:bg-white/[0.06]">
          资产配额 {(user.effectiveMaxAssets ?? user.maxAssets ?? -1) === -1 ? '不限' : (user.effectiveMaxAssets ?? user.maxAssets)}</span>
        {user.planExpired && <span className="rounded-full bg-warn/10 px-2.5 py-1 text-xs font-medium text-warn-text">套餐已到期 · 按免费版配额</span>}
        </>)}
      </div>
      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
      {tab === 'prefs' && <>
      <div className={`${cardCls} p-5`}>
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">偏好</h2>
        <div className="divide-y divide-hairline">
          <PrefRow label="自动锁定" controlCls="sm:w-[180px]"><PrefSelect value={prefs.autoLockMinutes} disabled={prefsBusy} ariaLabel="自动锁定"
            onChange={(v) => savePrefsBusy(() => savePrefs({ ...prefs, autoLockMinutes: +v }))} options={[{ value: String(5), label: '5 分钟' }, { value: String(15), label: '15 分钟' }, { value: String(30), label: '30 分钟' }, { value: String(60), label: '60 分钟' }, { value: String(0), label: '仅刷新时锁定' }]} /></PrefRow>
          <PrefRow label="剪贴板自动清理"><PrefSegmented value={prefs.clipboardClearSeconds} disabled={prefsBusy} ariaLabel="剪贴板自动清理"
            onChange={(v) => savePrefsBusy(() => savePrefs({ ...prefs, clipboardClearSeconds: +v }))} options={[{ value: String(0), label: '关闭' }, { value: String(15), label: '15 秒' }, { value: String(30), label: '30 秒' }, { value: String(60), label: '60 秒' }]} /></PrefRow>
          <PrefRow label="账号池默认视图"><PrefSegmented value={prefs.defaultAccountView} disabled={prefsBusy} ariaLabel="账号池默认视图"
            onChange={(v) => savePrefsBusy(() => savePrefs({ ...prefs, defaultAccountView: v as any }))} options={[{ value: "grouped", label: '按服务分组' }, { value: "flat", label: '平铺列表' }]} /></PrefRow>
          <PrefRow label="回收站保留天数"><PrefSegmented value={user.trashRetentionDays} disabled={prefsBusy} ariaLabel="回收站保留天数"
            onChange={(v) => savePrefsBusy(() => savePrefs(prefs, +v))} options={[{ value: String(7), label: '7 天' }, { value: String(15), label: '15 天' }, { value: String(30), label: '30 天' }, { value: String(90), label: '90 天' }]} /></PrefRow>
          <PrefRow label="资产临期提醒提前天数" controlCls="sm:w-[240px]"><PrefSegmented value={normalizeExpiryWarnDays(prefs.assetExpiryWarnDays)} disabled={prefsBusy} ariaLabel="资产临期提醒提前天数"
            onChange={(v) => savePrefsBusy(() => savePrefs({ ...prefs, assetExpiryWarnDays: +v }))} options={[{ value: String(7), label: '7 天' }, { value: String(15), label: '15 天' }, { value: String(30), label: '30 天' }]} /></PrefRow>
          <FeatureGate feature="privacy_mode" locked={(f) => (
            <PrefRow label="切换窗口时自动模糊敏感信息" controlCls="sm:w-auto"
              desc="切到后台时自动模糊敏感信息。">
              <span className="flex sm:justify-end">
                <button type="button" aria-label="隐私模式未开通，升级套餐解锁"
                  className="fv-textbtn flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-medium text-sub transition duration-150 hover:bg-muted md:min-h-8"
                  onClick={() => void f.goUpgrade()}>
                  <Lock size={13} strokeWidth={1.75} aria-hidden />
                  <span className="text-xs font-medium text-primary">升级解锁</span></button>
              </span>
            </PrefRow>
          )}>
          <PrefRow label="切换窗口时自动模糊敏感信息" controlCls="sm:w-auto"
            desc="切到后台时自动模糊敏感信息。">
            <span className="flex sm:justify-end">
              <ToggleSwitch checked={!!prefs.blurOnWindowBlur} disabled={prefsBusy}
                label="切换窗口时自动模糊敏感信息"
                onChange={(v) => savePrefsBusy(() => savePrefs({ ...prefs, blurOnWindowBlur: v }))} />
            </span>
          </PrefRow>
          </FeatureGate>
        </div>
        <div className="border-t border-hairline">
          <PrefRow label="加载网站图标" controlCls="sm:w-auto"
            desc="关闭或开启防窥模式时不向第三方请求图标，只显示首字母。">
            <span className="flex sm:justify-end">
              <ToggleSwitch checked={prefs.fetchSiteIcons !== false}
                disabled={prefsBusy} label="加载网站图标"
                onChange={(v) => savePrefsBusy(() => savePrefs({
                  ...prefs, fetchSiteIcons: v,
                  // Keep the chosen provider when turning off so
                  // re-enabling restores it; seed Google if the
                  // legacy source never picked one.
                  iconSource: v && (!prefs.iconSource || prefs.iconSource === 'builtin')
                    ? 'google' : prefs.iconSource,
                }))} />
            </span>
          </PrefRow>
        </div>
      </div>
      <div className={`${cardCls} divide-y divide-hairline overflow-hidden`}>
        <EntryRow icon={Tag} title="自定义状态标签" summary={<><span className="tabular-nums">{prefs.statuses.length}</span> 个</>}
          onClick={() => setPrefsModal('statuses')} />
        <EntryRow icon={Package} title="资产类型管理" summary={<><span className="tabular-nums">{assetTypes.length}</span> 个</>}
          onClick={() => setPrefsModal('types')} />
        <FeatureGate feature="command_shortcuts" title="快捷键管理">
        <EntryRow icon={Keyboard} title="快捷键管理"
          summary={(() => {
            const sc = normalizeShortcuts(prefs.shortcuts);
            return sc.enabled
              ? formatShortcut(sc.items.commandPalette.key, isMacPlatform())
              : '已关闭';
          })()}
          onClick={() => setPrefsModal('shortcuts')} />
        </FeatureGate>
      </div>
      <ShortcutsModal open={prefsModal === 'shortcuts'}
        onClose={() => setPrefsModal(null)} />
      <Modal open={prefsModal === 'statuses'} onClose={() => setPrefsModal(null)} title="自定义状态标签">
  <div>
    <div className="flex flex-wrap gap-2">
      {prefs.statuses.map((s) => s.isPreset
        ? <StatusBadge key={s.id} label={s.label} color={s.color} />
        : (
          <span key={s.id} className="inline-flex min-h-11 items-center gap-1 rounded-full pl-3 pr-1 text-[13px] font-medium md:min-h-8"
            style={{ background: s.color + '1F', color: s.color }}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />{s.label}
            <button type="button" aria-label={`删除状态 ${s.label}`}
              className="grid min-h-11 min-w-11 place-items-center rounded-full transition duration-150 active:scale-[0.98] hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-50 md:min-h-8 md:min-w-8"
              onClick={() => setConfirmStatus({ id: s.id, label: s.label })}>
              <X size={12} strokeWidth={1.75} /></button>
          </span>
        ))}
    </div>
    <FeatureGate feature="digital_assets" title="新增状态标签">
    <div className="mt-3 flex flex-wrap items-end gap-3">
      <Field label="新状态名称"><input className={inputCls} value={newStatus.label}
        onChange={(e) => setNewStatus({ ...newStatus, label: e.target.value })} /></Field>
      <div>
        <span className="mb-1 block text-xs font-medium text-sub">颜色</span>
        <div className="flex flex-wrap items-center gap-1">
          {['#7D8C74', '#6B7F8A', '#7A6B8A', '#8A6B6B', '#857A5C', '#5F7A8C', '#7C6A7E', '#86868b'].map((c) => (
            <button type="button" key={c} aria-label={`颜色 ${c}`} aria-pressed={newStatus.color === c}
              className="grid min-h-11 min-w-11 place-items-center rounded-full transition duration-150 active:scale-[0.98] md:min-h-8 md:min-w-8"
              onClick={() => setNewStatus({ ...newStatus, color: c })}>
              <span aria-hidden className={`h-6 w-6 rounded-full ${newStatus.color === c ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''}`}
                style={{ background: c }} /></button>
          ))}
        </div>
      </div>
      <AsyncButton className={btnGhost} disabled={!newStatus.label.trim()} onClick={async () => {
        await savePrefs({ ...prefs, statuses: [...prefs.statuses,
          { id: crypto.randomUUID(), label: newStatus.label.trim(), color: newStatus.color, isPreset: false }] });
        setNewStatus({ label: '', color: '#7A6B8A' }); toast('已添加状态');
      }}>添加</AsyncButton>
    </div>
    </FeatureGate>
  </div>
      </Modal>
      <ConfirmModal open={!!confirmStatus} danger title="删除状态标签"
        text={`删除「${confirmStatus?.label ?? ''}」？相关账号回退默认状态。`}
        confirmLabel="删除" onClose={() => setConfirmStatus(null)}
        onConfirm={async () => {
          await savePrefs({ ...prefs, statuses: prefs.statuses.filter((x) => x.id !== confirmStatus?.id) });
          toast('已删除状态');
        }} />
      <Modal open={prefsModal === 'types'} onClose={() => { setPrefsModal(null); setTypeDraft(null); }} title="资产类型管理" wide>
  <div>
    {!typeDraft && <>
    <div className="flex flex-wrap items-center justify-end gap-2">
      <GatedButton feature="digital_assets" label="新增类型" className={btnGhost} disabled={prefsBusy}>
      <button type="button" className={btnGhost} disabled={prefsBusy}
        onClick={() => setTypeDraft({
          id: crypto.randomUUID(), label: '', scope: typeScope,
          icon: 'Package', color: '#7A6B8A', isPreset: false, defaultFields: [],
        })}>
        <Plus strokeWidth={1.75} size={14} />新增类型</button>
      </GatedButton>
    </div>
    <div className="mt-2 flex w-fit gap-1 rounded-full bg-muted p-0.5 dark:bg-white/[0.04]" role="tablist" aria-label="资产类型作用域">
      {([['account', '账号资产'], ['identity', '身份资产'], ['general', '通用']] as [AssetTypeScope, string][]).map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={typeScope === k}
          className={`min-h-11 whitespace-nowrap rounded-full px-3.5 text-sm transition duration-150 active:scale-[0.98] md:min-h-8 ${typeScope === k ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]' : 'text-sub hover:text-text'}`}
          onClick={() => setTypeScope(k)}>{label}</button>
      ))}
    </div>
    <div className="mt-3 space-y-1">
      {assetTypes.filter((t) => t.scope === typeScope).map((t) => (
        <div key={t.id} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2 transition duration-150 hover:bg-muted/60 md:min-h-9">
          <AssetTypeIcon icon={t.icon} color={t.color} size={15} />
          <span className="min-w-0 flex-1 truncate text-sm">{t.label}</span>
          {!!t.defaultFields?.length && (
            <span className="shrink-0 text-xs tabular-nums text-sub">默认字段 {t.defaultFields.length}</span>)}
          {t.isPreset && <span className="hidden shrink-0 text-xs text-sub sm:inline">预设</span>}
          <button type="button" aria-label={`编辑类型 ${t.label}`} disabled={prefsBusy}
            className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text disabled:opacity-40 md:min-h-8 md:min-w-8"
            onClick={() => setTypeDraft({ ...t, defaultFields: (t.defaultFields ?? []).map((f) => ({ ...f })) })}><Pencil strokeWidth={1.75} size={14} /></button>
          {t.id !== 'other' && (
            <button type="button" aria-label={`删除类型 ${t.label}`} disabled={prefsBusy}
              className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-danger/10 hover:text-danger-text disabled:opacity-40 md:min-h-8 md:min-w-8"
              onClick={() => setConfirmType({ id: t.id, label: t.label })}>
              <Trash2 strokeWidth={1.75} size={14} /></button>
          )}
        </div>
      ))}
      {assetTypes.filter((t) => t.scope === typeScope).length === 0 && (
        <p className="px-2 py-3 text-sm text-sub">该作用域暂无类型，点「新增类型」添加。</p>
      )}
    </div>
    <p className="mt-2 text-xs text-sub">删除后相关资产显示为「其他」。</p>
    </>}
    {typeDraft && <>
      <button type="button" disabled={prefsBusy}
        className="fv-textbtn mb-3 flex min-h-11 items-center gap-0.5 rounded-lg pr-2 text-sm font-medium text-primary transition duration-150 hover:bg-muted disabled:opacity-50 md:min-h-8"
        onClick={() => setTypeDraft(null)}>
        <ChevronLeft strokeWidth={1.75} size={16} />返回类型列表</button>
      <div className="space-y-3 rounded-[12px] bg-canvas p-4 dark:bg-white/[0.04]">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="类型名称"><input className={inputCls} value={typeDraft.label} autoComplete="off"
            placeholder="如：游戏账号" onChange={(e) => setTypeDraft({ ...typeDraft, label: e.target.value })} /></Field>
          <Field label="适用范围"><PrefSelect value={typeDraft.scope}
            onChange={(v) => setTypeDraft({ ...typeDraft, scope: v as AssetTypeScope })} options={[{ value: "account", label: '账号资产' }, { value: "identity", label: '身份资产' }, { value: "general", label: '通用' }]} /></Field>
        </div>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-sub">图标</span>
          <div className="flex flex-wrap gap-1.5">
            {ASSET_TYPE_ICON_NAMES.map((name) => (
              <button type="button" key={name} aria-label={`图标 ${name}`} aria-pressed={typeDraft.icon === name}
                className={`grid min-h-11 min-w-11 place-items-center rounded-lg transition duration-150 active:scale-[0.98] md:min-h-8 md:min-w-8 ${typeDraft.icon === name ? 'ring-2 ring-primary' : 'hover:bg-muted'}`}
                onClick={() => setTypeDraft({ ...typeDraft, icon: name })}>
                <AssetTypeIcon icon={name} color={typeDraft.color} size={15} />
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1.5 block text-xs font-medium text-sub">颜色</span>
          <div className="flex flex-wrap items-center gap-1">
            {['#0071e3', '#34c759', '#ff9f0a', '#ff3b30', '#af52de', '#ff2d55', '#5ac8fa', '#515154', '#ff9500', '#86868b'].map((c) => (
              <button type="button" key={c} aria-label={`颜色 ${c}`} aria-pressed={typeDraft.color === c}
                className="grid min-h-11 min-w-11 place-items-center rounded-full transition duration-150 active:scale-[0.98] md:min-h-8 md:min-w-8"
                onClick={() => setTypeDraft({ ...typeDraft, color: c })}>
                <span aria-hidden className={`h-6 w-6 rounded-full ${typeDraft.color === c ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''}`}
                  style={{ background: c }} /></button>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-sub">默认字段模板</span>
            <button type="button" className="fv-textbtn flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-medium text-primary transition duration-150 hover:bg-muted md:min-h-8"
              onClick={() => setTypeDraft({ ...typeDraft,
                defaultFields: [...(typeDraft.defaultFields ?? []), { key: '', sensitive: false }] })}>
              <Plus strokeWidth={1.75} size={14} />添加字段</button>
          </div>
          <p className="mb-2 text-xs text-sub">新建资产时自动带出，只填值即可。</p>
          <div className="mb-2 flex flex-wrap gap-1.5" aria-label="常用字段快捷添加">
            {QUICK_FIELDS.map((q) => {
              const exists = (typeDraft.defaultFields ?? []).some((f) => f.key.trim() === q.key);
              return (
                <button type="button" key={q.key} disabled={exists}
                  aria-label={`添加默认字段 ${q.key}`}
                  className="inline-flex min-h-11 items-center rounded-full bg-muted px-3 text-[13px] font-medium text-sub transition duration-150 active:scale-[0.98] hover:text-text disabled:opacity-40 md:min-h-8 dark:bg-white/[0.06]"
                  onClick={() => setTypeDraft({ ...typeDraft,
                    defaultFields: appendQuickField(typeDraft.defaultFields ?? [], q,
                      (qq) => ({ key: qq.key, sensitive: qq.sensitive })) })}>
                  + {q.key}</button>
              );
            })}
          </div>
          <div className="space-y-2">
            {(typeDraft.defaultFields ?? []).map((f, i) => (
              <div key={i} className="flex items-center gap-2">
                <input className={`${inputCls} min-w-0 flex-1`} value={f.key} autoComplete="off"
                  placeholder="字段名，如：有效期" aria-label={`默认字段 ${i + 1} 名称`}
                  onChange={(e) => { const dfs = [...(typeDraft.defaultFields ?? [])];
                    dfs[i] = { ...f, key: e.target.value };
                    setTypeDraft({ ...typeDraft, defaultFields: dfs }); }} />
                <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-1 text-xs md:min-h-8">
                  <Checkbox checked={f.sensitive} ariaLabel={`默认字段 ${f.key || i + 1} 敏感`}
                    onChange={(v) => { const dfs = [...(typeDraft.defaultFields ?? [])];
                      dfs[i] = { ...f, sensitive: v };
                      setTypeDraft({ ...typeDraft, defaultFields: dfs }); }} />敏感</label>
                <button type="button" aria-label={`删除默认字段 ${f.key || i + 1}`}
                  className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-danger/10 hover:text-danger-text md:min-h-8 md:min-w-8"
                  onClick={() => setTypeDraft({ ...typeDraft,
                    defaultFields: (typeDraft.defaultFields ?? []).filter((_, x) => x !== i) })}>
                  <Trash2 strokeWidth={1.75} size={14} /></button>
              </div>
            ))}
            {(typeDraft.defaultFields ?? []).length === 0 && (
              <p className="text-xs text-sub">暂无默认字段。</p>)}
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={() => setTypeDraft(null)}>取消</button>
          <AsyncButton className={btnPrimary} disabled={!typeDraft.label.trim() || prefsBusy}
            onClick={async () => {
              const seenKeys = new Set<string>();
              const defaultFields = (typeDraft.defaultFields ?? [])
                .map((f) => ({ key: f.key.trim(), sensitive: !!f.sensitive }))
                .filter((f) => f.key && !seenKeys.has(f.key) && (seenKeys.add(f.key), true));
              const draft = { ...typeDraft, label: typeDraft.label.trim(), defaultFields };
              const exists = assetTypes.some((t) => t.id === draft.id);
              await savePrefs({ ...prefs, assetTypes: exists
                ? assetTypes.map((t) => (t.id === draft.id ? draft : t))
                : [...assetTypes, draft] });
              setTypeScope(draft.scope);
              setTypeDraft(null);
              toast('资产类型已保存');
            }}>保存类型</AsyncButton>
        </div>
      </div>
    </>}
  </div>
      </Modal>
      <ConfirmModal open={!!confirmType} danger title="删除资产类型"
        text={`删除「${confirmType?.label ?? ''}」？相关资产显示为「其他」。`}
        confirmLabel="删除" onClose={() => setConfirmType(null)}
        onConfirm={async () => {
          await savePrefs({ ...prefs, assetTypes: assetTypes.filter((x) => x.id !== confirmType?.id) });
          toast('已删除类型，相关资产将显示为「其他」');
        }} />
      </>}
      {tab === 'security' && <>
      {__FV_EDITION__ === 'demo' ? (
        <div className={`${cardCls} p-5`}>
          <p className="text-sm leading-relaxed text-sub">
            演示模式下安全设置不可用。</p>
        </div>
      ) : (
      <div className={`${cardCls} divide-y divide-hairline overflow-hidden`}>
        {SecurityRowsTop && (
          <Suspense fallback={null}><SecurityRowsTop /></Suspense>
        )}
        <FeatureGate feature="session_persist" locked={(f) => (
          <div className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">刷新页面保持解锁</span>
              <span className="mt-0.5 block text-xs text-sub">
                仅限当前标签页，关闭标签页或超时自动锁定。</span>
            </span>
            <button type="button" aria-label="刷新保持解锁未开通，升级套餐解锁"
              className="fv-textbtn flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-sub transition duration-150 hover:bg-muted md:min-h-8"
              onClick={() => void f.goUpgrade()}>
              <Lock size={13} strokeWidth={1.75} aria-hidden />
              <span className="text-xs font-medium text-primary">升级解锁</span>
            </button>
          </div>
        )}>
        <div className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">刷新页面保持解锁</span>
            <span className="mt-0.5 block text-xs text-sub">
              仅限当前标签页，关闭标签页或超时自动锁定。</span>
          </span>
          <ToggleSwitch checked={!!prefs.sessionPersist} disabled={prefsBusy}
            label="刷新页面保持解锁"
            onChange={(v) => {
              if (v) { setPersistError(''); setPersistPw(''); setPersistPwOpen(true); }
              else void savePrefsBusy(async () => {
                clearPersistAll();
                await savePrefs({ ...prefs, sessionPersist: false });
              });
            }} />
        </div>
        </FeatureGate>
        <EntryRow icon={KeyRound} title="修改主密码" summary="重新封装库密钥"
          onClick={() => setSecModal('password')} />
        {SecurityRowAltReset && (
          <Suspense fallback={null}><SecurityRowAltReset /></Suspense>
        )}
        <FeatureGate feature={'security_audit' as string as FeatureKey} title="活跃登录会话">
        <EntryRow icon={MonitorSmartphone} title="活跃登录会话"
          summary={sessionCount === null ? '' : `${sessionCount} 台设备`}
          onClick={() => setSecModal('sessions')} />
        </FeatureGate>
        <FeatureGate feature={'security_audit' as string as FeatureKey} title="安全审计日志">
        <EntryRow icon={ScrollText} title="安全审计日志" summary="最近 20 条"
          onClick={() => setSecModal('audit')} />
        </FeatureGate>
        <FeatureGate feature="emergency_kit" title="紧急恢复卡">
        <EntryRow icon={Printer} title="紧急恢复卡" summary="打印"
          onClick={() => setSecModal('recovery')} />
        </FeatureGate>
        {StorageCard && (
          <Suspense fallback={null}><StorageCard /></Suspense>
        )}
      </div>)}
      <Modal open={persistPwOpen} onClose={() => setPersistPwOpen(false)}
        title="刷新页面保持解锁">
        <p className="mb-3 text-sm text-sub">
          输入主密码确认开启。仅限当前标签页，关闭标签页或超时自动锁定。</p>
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault(); if (persistBusy) return;
          setPersistBusy(true); setPersistError('');
          try {
            const kp = await api(`/auth/kdf-params?email=${encodeURIComponent(user.email)}`);
            const { kek } = await deriveKeys(user.email, persistPw, kp.kdfSalt, kp.kdfIterations);
            let wrappedDek = useVault.getState().wrappedDek;
            if (!wrappedDek) {
              const refreshed = await api('/auth/refresh', { method: 'POST', body: {} });
              setAccessToken(refreshed.accessToken);
              wrappedDek = { encryptedDek: refreshed.encryptedDek, dekIv: refreshed.dekIv };
            }
            await createPersistFromPassword({ userId: user.id, kek, wrappedDek,
              autoLockMinutes: prefs.autoLockMinutes });
            await savePrefs({ ...prefs, sessionPersist: true });
            setPersistPw(''); setPersistPwOpen(false);
            toast('已开启刷新保持解锁');
          } catch {
            clearPersistAll();
            setPersistError('主密码不正确，未开启');
          } finally { setPersistBusy(false); }
        }}>
          <Field label="主密码"><PasswordInput value={persistPw}
            onChange={setPersistPw} placeholder="输入主密码确认"
            autoFocus autoComplete="current-password" /></Field>
          {persistError && <p className="text-sm text-danger-text">{persistError}</p>}
          <AsyncButton type="submit" className={btnPrimary} busy={persistBusy}
            busyLabel="开启中…">开启</AsyncButton>
        </form>
      </Modal>
      <Modal open={secModal === 'password'} onClose={() => setSecModal(null)} title="修改主密码">
      <p className="text-sm text-sub mb-3">其他设备需重新登录。</p>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault(); if (pwBusy) return; setPwBusy(true); setError('');
        try {
          if (newPw.length < 10) throw new Error('新主密码至少 10 位');
          if (newPw !== newPw2) throw new Error('两次输入不一致');
          const { dek } = useVault.getState();
          if (!dek) throw new Error('未解锁');
          const kp = await api(`/auth/kdf-params?email=${encodeURIComponent(user.email)}`);
          const old = await deriveKeys(user.email, oldPw, kp.kdfSalt, kp.kdfIterations);
          const newSalt = randomSaltB64();
          const next = await deriveKeys(user.email, newPw, newSalt, 600000);
          // DEK in memory is non-extractable after unwrap; re-wrap needs raw DEK.
          // We verify old password via server, then request re-wrap using a fresh
          // extractable copy obtained by decrypting with old KEK is not possible
          // without encryptedDek; fetch it via refresh.
          const refreshed = await api('/auth/refresh', { method: 'POST', body: {} });
          const { setAccessToken } = await import('../lib/api.js');
          setAccessToken(refreshed.accessToken);
          const { unwrapDek } = await import('../crypto/index.js');
          // unwrap returns non-extractable; instead decrypt raw manually:
          const { fromBase64 } = await import('../crypto/index.js');
          const rawDek = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: fromBase64(refreshed.dekIv) as BufferSource }, old.kek,
            fromBase64(refreshed.encryptedDek) as BufferSource);
          const extractable = await crypto.subtle.importKey('raw', rawDek, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
          const wrapped = await wrapDek(extractable, next.kek);
          await api('/auth/change-password', { method: 'POST', body: {
            oldAuthHash: old.authHash, newAuthHash: next.authHash, newKdfSalt: newSalt,
            newKdfIterations: 600000, newEncryptedDek: wrapped.encryptedDek, newDekIv: wrapped.dekIv,
          } });
          useVault.setState({ wrappedDek: { encryptedDek: wrapped.encryptedDek, dekIv: wrapped.dekIv } });
          await idb.idbPutMeta(user.id, { wrappedDek: { encryptedDek: wrapped.encryptedDek, dekIv: wrapped.dekIv },
            kdfSalt: newSalt, kdfIterations: 600000 }).catch(() => {});
          setOldPw(''); setNewPw(''); setNewPw2('');
          // Device quick-unlock caches are bound to the old password
          // era: drop every extension cache for this user.
          await idb.idbClearExtMeta(user.id).catch(() => {});
          clearPersistCredential();
          setSecModal(null);
            toast(proSecurityCopy?.passwordChangedToast ?? '主密码已修改');
        } catch (err: any) { setError(err.message || '修改失败，旧主密码可能不正确'); }
        finally { setPwBusy(false); }
      }}>
        <Field label="旧主密码"><input className={inputCls} type="password" autoComplete="current-password" required value={oldPw} onChange={(e) => setOldPw(e.target.value)} /></Field>
        <div>
          <Field label="新主密码"><input className={inputCls} type="password" autoComplete="new-password" required value={newPw} onChange={(e) => setNewPw(e.target.value)} /></Field>
          <PasswordStrengthBar value={newPw} />
          <p className={`mt-1 text-xs ${newPw && newPw.length < 10 ? 'text-danger-text' : 'text-sub'}`}>
            至少 10 位{newPw ? `（当前 ${newPw.length} 位${newPw.length < 10 ? '，还差 ' + (10 - newPw.length) + ' 位' : '，已满足'}）` : '，建议使用长口令短语'}</p>
        </div>
        <Field label="确认新主密码"><input className={inputCls} type="password" autoComplete="new-password" required value={newPw2} onChange={(e) => setNewPw2(e.target.value)} /></Field>
        {error && <p className="text-sm text-danger-text">{error}</p>}
        <AsyncButton type="submit" className={btnPrimary} busy={pwBusy} busyLabel="修改中…">修改主密码</AsyncButton>
      </form>
      </Modal>
      <Modal open={secModal === 'sessions' && securityFeature.enabled} onClose={() => setSecModal(null)} title="活跃登录会话">
        <SessionsCard />
      </Modal>
      <Modal open={secModal === 'audit' && securityFeature.enabled} onClose={() => setSecModal(null)} title="安全审计日志">
        <AuditCard />
      </Modal>
      <Modal open={secModal === 'recovery' && emergencyEnabled} onClose={() => setSecModal(null)} title="紧急恢复卡">
        <RecoveryCard />
      </Modal>
      </>}
      {tab === 'import' && <Suspense fallback={<PageLoading />}><ImportExportPage embedded /></Suspense>}
    </div>
    </div>
  );
}

function SessionsCard() {
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<{ kind: 'one'; id: string } | { kind: 'others' } | null>(null);
  const load = async () => {
    try {
      const data = await api('/auth/sessions');
      setSessions(Array.isArray(data) ? data : data.sessions ?? []);
    } catch (e: any) { setError(e.message); setSessions([]); }
  };
  useEffect(() => { load(); }, []);
  const others = (sessions ?? []).filter((s) => !s.current).length;
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <span className="mr-auto text-sm font-medium">登录会话</span>
        {others > 0 && (
          <button type="button" className="text-sm text-danger-text" onClick={() => setConfirm({ kind: 'others' })}>
            退出其他设备（{others}）</button>
        )}
      </div>
      <p className="mb-3 text-sm text-sub">不认识的会话请踢出并改主密码。</p>
      {error && <p className="text-sm text-danger-text">{error}</p>}
      {sessions === null
        ? <p className="text-sm text-sub">加载中…</p>
        : sessions.length === 0
          ? <p className="text-sm text-sub">暂无会话信息</p>
          : <div>{sessions.map((s) => (
              <div key={s.id} className="flex items-center gap-3 border-b border-hairline py-2.5 last:border-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {friendlyUa(s.userAgent)}
                    {s.current && <span className="rounded-full bg-ok/10 px-2 py-0.5 text-xs font-medium text-ok-text">当前设备</span>}
                  </div>
                  <div className="mono truncate text-xs text-sub">
                    {s.ipAddress ?? '未知 IP'} · 登录于 {new Date(s.createdAt).toLocaleString()}
                    {' · '}有效至 {new Date(s.expiresAt).toLocaleDateString()}
                  </div>
                </div>
                {!s.current && (
                  <button type="button" className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-2.5 text-sm font-medium text-sub transition duration-150 active:scale-[0.98] hover:bg-danger/10 hover:text-danger-text md:min-h-8"
                    onClick={() => setConfirm({ kind: 'one', id: s.id })}>踢出</button>
                )}
              </div>
            ))}</div>}
      <ConfirmModal open={!!confirm} danger
        title={confirm?.kind === 'others' ? '退出其他设备' : '踢出该会话'}
        text={confirm?.kind === 'others'
          ? '其他设备需重新登录。'
          : '该设备需重新登录。'}
        confirmLabel={confirm?.kind === 'others' ? '退出其他设备' : '踢出'}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          if (confirm?.kind === 'others') await api('/auth/sessions/others', { method: 'DELETE' });
          else if (confirm) await api(`/auth/sessions/${confirm.id}`, { method: 'DELETE' });
          await load(); toast('已处理');
        }} />
    </div>
  );
}
const AUDIT_LABELS: Record<string, string> = {
  login: '登录', change_password: '修改主密码', export_plaintext: '明文导出',
  ...(proAuditLabels ?? {}),
};
function AuditCard() {
  const offline = useVault((s) => s.offline);
  const [logs, setLogs] = useState<AuditLogEntry[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (offline) { setLogs([]); return; }
    api('/auth/audit-logs')
      .then((d) => setLogs(d.logs ?? []))
      .catch((e: any) => { setError(e.message); setLogs([]); });
  }, [offline]);
  return (
    <div>
      <p className="mb-3 text-sm text-sub">{proSecurityCopy?.auditIntro
        ?? '最近 20 条记录，保留 90 天。'}</p>
      {offline && <p className="text-sm text-sub">联网后可查看。</p>}
      {error && <p className="text-sm text-danger-text">{error}</p>}
      {!offline && (logs === null
        ? <p className="text-sm text-sub">加载中…</p>
        : logs.length === 0
          ? <p className="text-sm text-sub">暂无记录</p>
          : <div>{logs.map((l) => (
              <div key={l.id} className="flex items-center gap-3 border-b border-hairline py-2.5 last:border-0">
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                  l.action === 'export_plaintext' ? 'bg-warn/10 text-warn-text'
                  : 'bg-muted dark:bg-white/[0.06]'}`}>{AUDIT_LABELS[l.action] ?? l.action}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{friendlyUa(l.userAgent)}</div>
                  <div className="mono truncate text-xs text-sub">
                    {l.ipAddress ?? '未知 IP'} · {new Date(l.createdAt).toLocaleString()}</div>
                </div>
              </div>
            ))}</div>)}
    </div>
  );
}
function RecoveryCard() {
  const user = useVault((s) => s.user);
  if (!user) return null;
  return (
    <div>
      <p className="mb-3 text-sm text-sub">
        打印后手写主密码{proSecurityCopy?.recoveryCardWithCodes ?? ''}，放在安全的地方。零知识架构下，忘记主密码且没有恢复信息将无法找回数据。
        {proSecurityCopy?.recoveryCardCodeNote ?? ''}
      </p>
      <button type="button" className={btnPrimary} onClick={() => printRecoveryCard({
        origin: location.origin, email: user.email, date: new Date().toLocaleDateString(),
        extraRowsHtml: proSecurityCopy?.recoveryCardExtraRowsHtml ?? '',
      })}>打印恢复卡</button>
      <div className="mt-4 rounded-[12px] border border-dashed border-hairline p-5">
        <div className="mb-4 flex items-center gap-2.5">
          <img src="/icon.svg" alt="" className="h-8 w-8" />
          <div>
            <div className="font-bold leading-tight">FacetVault 紧急恢复卡</div>
            <div className="text-xs text-sub">请离线保管，不要拍照上传</div>
          </div>
        </div>
        <dl className="space-y-3 text-sm">
          <div><dt className="text-xs text-sub">服务地址</dt><dd className="mono">{location.origin}</dd></div>
          <div><dt className="text-xs text-sub">登录邮箱</dt><dd className="mono">{user.email}</dd></div>
          <div><dt className="text-xs text-sub">主密码（手写）</dt>
            <dd className="mt-5 border-b border-hairline" /></div>
          {RecoveryCardExtraRow && (
            <Suspense fallback={null}><RecoveryCardExtraRow /></Suspense>)}
          <div><dt className="text-xs text-sub">填写日期</dt><dd className="tabular-nums">{new Date().toLocaleDateString()}</dd></div>
        </dl>
      </div>
    </div>
  );
}

