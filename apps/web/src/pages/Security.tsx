import { useMemo, useRef, useState } from 'react';
import { ShieldCheck, ShieldAlert, Pencil, ScanSearch, CalendarClock } from 'lucide-react';
import { useVault } from '../stores/vault.js';
import { navigate } from '../lib/router.js';
import { computeIssues, ISSUE_LABELS, daysUntil, type IssueKind } from '../lib/security.js';
import { FeatureGate, useFeature, type FeatureKey } from '../modules/featureGate.js';
import { collectExpiryItems } from '../lib/expirySync.js';
import { normalizeExpiryWarnDays } from '../lib/convenience.js';
import { toast, AccountForm, ConfirmModal } from '../components/shared.js';
import { AccountDetail, AccountDrawer } from '../components/detail.js';
import { Empty, h1Cls, sectionTitleCls } from '../components/ui/index.js';
import { api } from '../lib/api.js';
import { cloneAccountPayload } from '../lib/clone.js';
import { THREE_COLUMN_MIN_WIDTH } from '../lib/layout.js';
import { useDismissableLayer, DismissDepth } from '../components/dismiss.js';

export function SecurityPage() {
  const { accounts, assets, offline, prefs } = useVault();
  const sync = useVault((s) => s.sync);
  const saveAccount = useVault((s) => s.saveAccount);
  const issues = useMemo(() => computeIssues(accounts, assets, normalizeExpiryWarnDays(prefs.assetExpiryWarnDays)), [accounts, assets, prefs.assetExpiryWarnDays]);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [confirmTrash, setConfirmTrash] = useState<string | null>(null);
  // breach_check / security_audit are pro-tier module keys: the
  // community registry strips them, hence the casts (same precedent
  // as SECURITY_AUDIT in VaultApp). Each block below is gated on its
  // own feature so one locked module never blocks the others.
  const breachFeature = useFeature('breach_check' as string as FeatureKey);
  const auditFeature = useFeature('security_audit' as string as FeatureKey);
  const expiryFeature = useFeature('expiry_reminders');
  const [breachHits, setBreachHits] = useState<
    { accountId: string; title: string; count: number }[] | null>(null);
  const [breachBusy, setBreachBusy] = useState(false);
  const [breachError, setBreachError] = useState('');
  const [showBreachOnly, setShowBreachOnly] = useState(false);
  const expiryItems = expiryFeature.enabled
    ? collectExpiryItems(accounts, assets)
        .filter((i) => daysUntil(i.expiresAt) <= i.remindDays)
    : [];
  async function runBreachCheck() {
    if (breachBusy || !breachFeature.enabled) return;
    setBreachBusy(true); setBreachError('');
    try {
      const byPrefix = new Map<string, { suffix: string; id: string; title: string }[]>();
      for (const a of accounts) {
        if (a.deletedAt || !a.payload.password) continue;
        const buf = await crypto.subtle.digest('SHA-1',
          new TextEncoder().encode(a.payload.password));
        const hex = [...new Uint8Array(buf)]
          .map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
        const list = byPrefix.get(hex.slice(0, 5)) ?? [];
        list.push({ suffix: hex.slice(5), id: a.id,
          title: `${a.payload.service}${a.payload.account ? ` · ${a.payload.account}` : ''}` });
        byPrefix.set(hex.slice(0, 5), list);
      }
      const hits: { accountId: string; title: string; count: number }[] = [];
      for (const [prefix, entries] of byPrefix) {
        let range: string;
        if (__FV_EDITION__ !== 'demo') {
          const d = await api(`/security/breach-prefix/${prefix}`);
          range = d.range ?? '';
        } else {
          const res = await fetch(
            `https://api.pwnedpasswords.com/range/${prefix}`,
            { headers: { 'Add-Padding': 'true' } });
          if (!res.ok) throw new Error('检测服务暂不可用');
          range = await res.text();
        }
        const counts = new Map<string, number>();
        for (const line of range.split('\n')) {
          const [suffix, count] = line.trim().split(':');
          if (suffix && Number(count) > 0) counts.set(suffix, Number(count));
        }
        for (const e of entries) {
          const count = counts.get(e.suffix);
          if (count) hits.push({ accountId: e.id, title: e.title, count });
        }
      }
      setBreachHits(hits.sort((a, b) => b.count - a.count));
      setShowBreachOnly(hits.length > 0);
    } catch (e: any) {
      setBreachError(e.message ?? '检测失败，请稍后再试');
    } finally { setBreachBusy(false); }
  }
  const editOverlayRef = useRef<HTMLDivElement>(null);
  useDismissableLayer(!!editing, () => setEditing(null),
    [editOverlayRef], { pointerClose: false });
  const detail = accounts.find((a) => a.id === detailId && !a.deletedAt);
  const kinds = (Object.keys(ISSUE_LABELS) as IssueKind[])
    .map((kind) => ({ kind, items: issues.filter((i) => i.kind === kind) }))
    .filter((g) => g.items.length > 0);
  const red = issues.filter((i) => i.severity === 'red').length;
  const amber = issues.filter((i) => i.severity === 'amber').length;

  const locate = (issue: (typeof issues)[number]) => {
    if (issue.accountId) {
      setDetailId(issue.accountId);
      if (window.innerWidth < THREE_COLUMN_MIN_WIDTH) setDrawerOpen(true);
    } else if (issue.identityId) navigate(`/identities/${encodeURIComponent(issue.identityId)}`);
  };
  const editIssue = (issue: (typeof issues)[number]) => {
    if (!issue.accountId) return;
    const account = accounts.find((a) => a.id === issue.accountId && !a.deletedAt);
    if (!account) return;
    locate(issue);
    setEditing(account);
  };
  const detailNode = detail ? (
    <AccountDetail account={detail} onEdit={() => setEditing(detail)}
      onClone={() => setEditing({ clone: cloneAccountPayload(detail.payload) })}
      onTrash={() => setConfirmTrash(detail.id)}
      onSelectAccount={(id) => { setDetailId(id); if (window.innerWidth < THREE_COLUMN_MIN_WIDTH) setDrawerOpen(true); }} />
  ) : null;

  return (
    <div className="flex min-h-0 flex-1">
      {/* Master list keeps the 680px reading-column rhythm (px-5/py-6,
          md:px-8/md:py-8 on the header) inside the two-pane workspace. */}
      <section className="flex w-full min-w-0 flex-col border-r border-hairline bg-list lg:w-[340px] lg:shrink-0">
        <div className="mx-auto flex min-h-0 w-full max-w-[660px] flex-1 flex-col">
        <div className="shrink-0 border-b border-hairline px-5 pb-4 pt-6 md:px-8 md:pt-8 lg:px-5 lg:pt-6">
          <h1 className={`${h1Cls} flex items-center gap-2`}>
            <ShieldAlert size={18} strokeWidth={1.75} className="text-primary" />安全建议</h1>
          <p className="mt-1 text-[13px] tabular-nums text-sub">
            {auditFeature.enabled
              ? (issues.length === 0 ? '未发现问题' : `${red} 项需尽快处理 · ${amber} 项建议改进`)
              : '查看泄露、到期与账号安全状态'}</p>
        </div>
        <div className="shrink-0 space-y-2 px-5 pb-3 md:px-8 lg:px-5">
          <FeatureGate feature={'breach_check' as string as FeatureKey} title="密码泄露检测">
            <div className="rounded-[12px] bg-canvas p-3.5 dark:bg-white/[0.04]">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">已泄露密码
                    {breachHits !== null && (
                      <span className="ml-1.5 tabular-nums text-danger-text">
                        {breachHits.length}</span>)}</span>
                  <span className="block text-xs text-sub">
                    仅在本地比对匿名特征，平台无法得知你的密码。</span>
                </span>
                <button type="button" disabled={breachBusy || offline}
                  onClick={() => void runBreachCheck()}
                  className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-hover/70 px-3 text-[13px] font-medium text-primary transition active:scale-[0.98] disabled:opacity-40 md:min-h-8 dark:bg-white/[0.08]">
                  <ScanSearch size={13} strokeWidth={1.75} />
                  {breachBusy ? '检测中…' : '检查泄露风险'}</button>
              </div>
              {breachError && <p className="mt-2 text-xs text-danger-text" role="alert">{breachError}</p>}
              {breachHits !== null && breachHits.length === 0 && (
                <p className="mt-2 text-xs text-sub">未发现已泄露密码。</p>)}
              {breachHits !== null && breachHits.length > 0 && (
                <button type="button" aria-pressed={showBreachOnly}
                  onClick={() => setShowBreachOnly(!showBreachOnly)}
                  className="mt-2 text-xs font-medium text-primary">
                  {showBreachOnly ? '显示全部建议' : '只看已泄露'}</button>)}
            </div>
          </FeatureGate>
          <FeatureGate feature="expiry_reminders" title="到期提醒">
            <div className="rounded-[12px] bg-canvas p-3.5 dark:bg-white/[0.04]">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <CalendarClock size={14} strokeWidth={1.75} className="text-sub" />
                即将到期 / 已过期
                <span className="tabular-nums text-sub">{expiryItems.length}</span></p>
              {expiryItems.length === 0 && (
                <p className="mt-1 text-xs text-sub">暂无即将到期的项目。</p>)}
              <div className="mt-1.5 space-y-0.5">
                {expiryItems.slice(0, 10).map((i) => {
                  const d = daysUntil(i.expiresAt);
                  return (
                    <button key={i.ref} type="button"
                      onClick={() => {
                        if (i.accountId) {
                          const a = accounts.find((x) => x.id === i.accountId);
                          if (a) { locate({ kind: 'expiring', severity: 'amber',
                            accountId: a.id, title: i.title, detail: '' });
                            setEditing(a); }
                        } else if (i.identityId)
                          navigate(`/identities/${encodeURIComponent(i.identityId)}`);
                      }}
                      className="flex min-h-9 w-full items-center gap-2 rounded-lg px-1 text-left transition hover:bg-hover/60">
                      <span className="min-w-0 flex-1 truncate text-sm">{i.title}</span>
                      <span className={`shrink-0 text-xs tabular-nums ${d < 0 ? 'font-medium text-danger-text' : 'text-warn-text'}`}>
                        {d < 0 ? `已过期 ${-d} 天` : d === 0 ? '今天到期' : `${d} 天后到期`}</span>
                    </button>);
                })}
              </div>
            </div>
          </FeatureGate>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-24 md:pb-4">
          {showBreachOnly && breachHits && breachFeature.enabled ? (
            <div>
              <div className="mt-3 flex items-center gap-2 px-5 pb-1.5 pt-2 first:mt-1 md:px-8 lg:px-5">
                <span className="h-1.5 w-1.5 rounded-full bg-danger" />
                <span className={sectionTitleCls}>已泄露密码</span>
                <span className="text-xs tabular-nums text-sub">{breachHits.length}</span>
              </div>
              {breachHits.map((hit) => (
                <div key={hit.accountId}
                  className="mx-2 flex items-center gap-2 rounded-lg px-3 transition hover:bg-hover/60 dark:hover:bg-white/[0.04]">
                  <button type="button"
                    onClick={() => locate({ kind: 'weak', severity: 'red',
                      accountId: hit.accountId, title: hit.title, detail: '' })}
                    className="min-h-11 min-w-0 flex-1 py-2.5 text-left">
                    <span className="block truncate text-sm font-medium">{hit.title}</span>
                    <span className="block truncate text-xs tabular-nums text-danger-text">
                      已在泄露中出现 {hit.count.toLocaleString()} 次</span>
                  </button>
                  <button type="button" disabled={offline}
                    className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-hover/70 px-3 text-[13px] font-medium text-primary transition active:scale-[0.98] disabled:opacity-40 md:min-h-8 dark:bg-white/[0.08]"
                    onClick={() => editIssue({ kind: 'weak', severity: 'red',
                      accountId: hit.accountId, title: hit.title, detail: '' })}>
                    <Pencil size={12} strokeWidth={1.75} />修改</button>
                </div>
              ))}
            </div>
          ) : (
          <FeatureGate feature={'security_audit' as string as FeatureKey} title="安全建议">
          {issues.length === 0 ? (
            <Empty icon={ShieldCheck} tone="success" title="没有安全建议"
              description="密码库状态良好" />
          ) : kinds.map(({ kind, items }) => (
            <div key={kind}>
              <div className="mt-3 flex items-center gap-2 px-5 pb-1.5 pt-2 first:mt-1 md:px-8 lg:px-5">
                <span className={`h-1.5 w-1.5 rounded-full ${items[0].severity === 'red' ? 'bg-danger' : 'bg-warn'}`} />
                <span className={sectionTitleCls}>{ISSUE_LABELS[kind]}</span>
                <span className="text-xs tabular-nums text-sub">{items.length}</span>
              </div>
              {items.map((issue, i) => (
                <div key={`${kind}-${i}`}
                  className={`mx-2 flex items-center gap-2 rounded-lg px-3 transition hover:bg-hover/60 dark:hover:bg-white/[0.04] ${
                    issue.accountId && issue.accountId === detailId ? 'bg-hover dark:bg-hover' : ''}`}>
                  <button type="button" onClick={() => locate(issue)}
                    className="min-h-11 min-w-0 flex-1 py-2.5 text-left transition duration-150">
                    <span className="block truncate text-sm font-medium">{issue.title}</span>
                    <span className={`block truncate text-xs ${issue.severity === 'red' ? 'text-danger-text' : 'text-warn-text'}`}>
                      {issue.detail}</span>
                  </button>
                  {(kind === 'weak' || kind === 'reused') && issue.accountId && (
                    <button type="button" disabled={offline}
                      title={offline ? '离线只读，联网后可修改' : '定位账号并修改密码'}
                      className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-hover/70 px-3 text-[13px] font-medium text-primary transition duration-150 active:scale-[0.98] hover:bg-hover disabled:opacity-40 md:min-h-8 dark:bg-white/[0.08]"
                      onClick={() => editIssue(issue)}>
                      <Pencil size={12} strokeWidth={1.75} />修改</button>
                  )}
                </div>
              ))}
            </div>
          ))}
          </FeatureGate>
          )}
        </div>
        </div>
      </section>
      <section className="hidden min-w-0 flex-1 flex-col bg-canvas lg:flex">
        {detailNode ?? (
          <div className="flex flex-1 items-center justify-center text-sm text-sub">
            {auditFeature.enabled && issues.length ? '点击左侧建议定位到账号' : '点击左侧项目查看详情'}</div>
        )}
      </section>
      {drawerOpen && detail && (
        <AccountDrawer account={detail} onClose={() => setDrawerOpen(false)}
          onEdit={() => setEditing(detail)} onTrash={() => setConfirmTrash(detail.id)}
          onClone={() => { setDrawerOpen(false); setEditing({ clone: cloneAccountPayload(detail.payload) }); }} />
      )}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setEditing(null)} />
          <div ref={editOverlayRef} role="dialog" aria-modal="true" aria-label="编辑账号" className="fv-shadow-modal relative max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-[12px] bg-surface p-5">
            <DismissDepth>
            <AccountForm warnDuplicate={!!editing.clone} initial={editing.clone ?? editing.payload} onCancel={() => setEditing(null)}
              onSave={async (p) => { await saveAccount(editing.clone ? null : editing.id, p); setEditing(null); toast('已保存'); }} />
            </DismissDepth>
          </div>
        </div>
      )}
      <ConfirmModal open={!!confirmTrash} title="移入回收站" danger confirmLabel="移入回收站"
        text="该账号连同其账号资产将移入回收站，保留期内可还原。"
        onClose={() => setConfirmTrash(null)}
        onConfirm={async () => {
          await api('/trash/move', { method: 'POST', body: { accounts: [confirmTrash] } });
          setDetailId(null); setDrawerOpen(false); await sync(); toast('已移入回收站');
        }} />
    </div>
  );
}
