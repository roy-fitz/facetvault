import { useState } from 'react';
import { Trash2, RotateCcw } from 'lucide-react';
import { useVault } from '../stores/vault.js';
import { api } from '../lib/api.js';
import { ConfirmModal, toast } from '../components/shared.js';
import { Empty, Modal, Field, btnPrimary, btnGhost, AsyncButton, modalFooterCls, Checkbox, cardCls, btnText, btnTextDanger, h1Cls, pageNarrowCls } from '../components/ui/index.js';
import { AppleSelect } from '../components/appleControls.js';

function daysLeft(purgeAt: number | null) {
  if (!purgeAt) return '';
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(purgeAt); b.setHours(0, 0, 0, 0);
  const d = Math.round((b.getTime() - a.getTime()) / 86400000);
  return d <= 0 ? '即将自动清理' : `还剩 ${d} 天自动清理`;
}
export function TrashPage() {
  const { accounts, identities, assets, user } = useVault();
  const sync = useVault((s) => s.sync);
  const [tab, setTab] = useState<'accounts' | 'identities' | 'assets'>('accounts');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<any>(null);
  const [orphan, setOrphan] = useState<any>(null);
  const trashedAccounts = accounts.filter((a) => a.deletedAt);
  const trashedIdentities = identities.filter((i) => i.deletedAt);
  const trashedAssets = assets.filter((a) => a.deletedAt);
  const lists = { accounts: trashedAccounts, identities: trashedIdentities, assets: trashedAssets };
  const current: any[] = lists[tab];
  const label = (item: any) => tab === 'accounts'
    ? `${item.payload.service} · ${item.payload.account || item.payload.username}`
    : tab === 'identities' ? item.payload.name
    : `${item.payload.name}（${item.payload.category}）`;

  async function restore(ids: string[], extra?: any) {
    try {
      const body: any = extra ?? { [tab]: tab === 'assets' ? ids.map((id) => ({ id })) : ids };
      await api('/trash/restore', { method: 'POST', body });
      setSelected(new Set()); await sync(); toast('已还原');
    } catch (e: any) {
      if (e.code === 'ORPHAN_ASSET_NEEDS_OWNER' && tab === 'assets') setOrphan(ids[0]);
      else toast(e.message);
    }
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto"><div className={pageNarrowCls}>
      <div className="flex items-center gap-2 mb-4">
        <h1 className={`${h1Cls} mr-auto`}>回收站</h1>
        {(trashedAccounts.length + trashedIdentities.length + trashedAssets.length) > 0 && (
          <button type="button" className={`${btnGhost} text-sub transition hover:bg-danger/10 hover:text-danger-text`} onClick={() => setConfirm({ kind: 'empty' })}>清空回收站</button>)}
      </div>
      <div className="mb-4 flex w-fit gap-1 rounded-full bg-muted p-0.5 dark:bg-white/[0.04]">
        {([['accounts', `账号 ${trashedAccounts.length}`], ['identities', `身份 ${trashedIdentities.length}`],
           ['assets', `资产 ${trashedAssets.length}`]] as const).map(([k, text]) => (
          <button type="button" key={k} className={`min-h-11 rounded-full px-3.5 text-sm tabular-nums transition duration-150 active:scale-[0.98] md:min-h-8 ${tab === k ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]' : 'text-sub hover:text-text'}`}
            onClick={() => { setTab(k); setSelected(new Set()); }}>{text}</button>
        ))}
      </div>
      {current.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button type="button" className="inline-flex min-h-11 items-center rounded-full bg-muted px-3 text-[13px] font-medium text-sub transition duration-150 active:scale-[0.98] hover:text-text md:min-h-8 dark:bg-white/[0.06]"
            aria-pressed={selected.size === current.length}
            onClick={() => setSelected(selected.size === current.length
              ? new Set() : new Set(current.map((i: any) => i.id)))}>
            {selected.size === current.length ? '取消全选' : '全选'}</button>
          <span className="text-xs tabular-nums text-sub">已选 {selected.size} / {current.length} 项</span>
          <AsyncButton className="inline-flex min-h-11 items-center rounded-full bg-primary/15 px-3 text-[13px] font-medium text-primary transition duration-150 active:scale-[0.98] disabled:opacity-40 md:min-h-8"
            disabled={selected.size === 0} onClick={() => restore([...selected])}>批量恢复</AsyncButton>
          <button type="button" className="inline-flex min-h-11 items-center rounded-full bg-danger/10 px-3 text-[13px] font-medium text-danger-text transition duration-150 active:scale-[0.98] md:min-h-8"
            onClick={() => setConfirm({ kind: 'empty' })}>清空回收站</button>
        </div>
      )}
      {current.length === 0
        ? <Empty icon={Trash2} title="回收站是空的"
            description={<>删除的记录保留 <span className="tabular-nums">{user?.trashRetentionDays ?? 30}</span> 天后自动清理</>} />
        : <div className={`${cardCls} overflow-hidden`}>
            {current.map((item) => (
              <div key={item.id} className="flex min-h-12 items-center gap-3 px-4 py-2 border-b border-hairline last:border-0">
                <Checkbox checked={selected.has(item.id)} ariaLabel="选择" onChange={() => {
                  const n = new Set(selected); n.has(item.id) ? n.delete(item.id) : n.add(item.id); setSelected(n);
                }} />
                <div className="flex-1 min-w-0">
                  <div className="truncate font-medium leading-snug" title={label(item)}>{label(item)}</div>
                  <div className="text-xs tabular-nums text-sub">{daysLeft(item.purgeAt)}
                    {tab === 'assets' && item.deletedWithOwner ? ' · 随所属对象删除' : ''}</div>
                </div>
                <AsyncButton className={btnText} onClick={() => restore([item.id])}><RotateCcw strokeWidth={1.75} size={14} />还原</AsyncButton>
                <button type="button" className={btnTextDanger}
                  onClick={() => setConfirm({ kind: 'purge', ids: [item.id] })}>彻底删除</button>
              </div>
            ))}
          </div>}
      {selected.size > 0 && (
        <div className="fv-glass fv-shadow-modal fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full border border-hairline px-4 py-2 text-sm">
          <span className="font-medium tabular-nums">已选 {selected.size} 项</span>
          <AsyncButton className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition duration-150 active:scale-[0.98] hover:bg-muted disabled:opacity-50 md:min-h-8" onClick={() => restore([...selected])}>批量还原</AsyncButton>
          <button type="button" className={btnTextDanger}
            onClick={() => setConfirm({ kind: 'purge', ids: [...selected] })}>批量彻底删除</button>
        </div>
      )}
      <ConfirmModal open={!!confirm} danger
        title={confirm?.kind === 'empty' ? '清空回收站' : '彻底删除'}
        text="物理删除后无法恢复（多端同步墓碑将通知其他设备清理）。"
        confirmLabel={confirm?.kind === 'empty' ? '清空' : '彻底删除'}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          if (confirm.kind === 'empty') await api('/trash/empty', { method: 'DELETE' });
          else await api('/trash/purge', { method: 'POST', body: { [tab]: confirm.ids } });
          setSelected(new Set()); await sync(); toast('已彻底删除');
        }} />
      <OrphanModal assetId={orphan} onClose={() => setOrphan(null)} onDone={async () => { setOrphan(null); await sync(); }} />
    </div></div>
  );
}
function OrphanModal({ assetId, onClose, onDone }: any) {
  const { accounts, identities } = useVault();
  const [owner, setOwner] = useState('');
  if (!assetId) return null;
  const options = [
    ...accounts.filter((a) => !a.deletedAt).map((a) => ({ v: `account:${a.id}`, label: `账号 · ${a.payload.service} ${a.payload.account}` })),
    ...identities.filter((i) => !i.deletedAt).map((i) => ({ v: `identity:${i.id}`, label: `身份 · ${i.payload.name}` })),
  ];
  return (
    <Modal open onClose={onClose} title="重新选择归属">
      <p className="text-sm text-sub mb-3">原归属已删除，请选新归属后还原。</p>
      <Field label="新归属"><AppleSelect value={owner} onChange={setOwner} ariaLabel="新归属"
        options={[{ value: '', label: '请选择' }, ...options.map((o) => ({ value: o.v, label: o.label }))]} /></Field>
      <div className={`${modalFooterCls} mt-4`}>
        <button type="button" className={btnGhost} onClick={onClose}>取消</button>
        <AsyncButton className={btnPrimary} disabled={!owner} onClick={async () => {
          const [newOwnerType, newOwnerId] = owner.split(':');
          await api('/trash/restore', { method: 'POST',
            body: { assets: [{ id: assetId, newOwnerType, newOwnerId }] } });
          toast('已还原到新归属'); await onDone();
        }}>还原</AsyncButton>
      </div>
    </Modal>
  );
}
