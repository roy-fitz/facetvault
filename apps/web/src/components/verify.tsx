import { useEffect, useState } from 'react';
import { ShieldCheck, Sparkles, Check } from 'lucide-react';
import { api, setAccessToken, isOfflineMode } from '../lib/api.js';
import * as idb from '../db/idb.js';
import { deriveKeys, unwrapDek } from '../crypto/index.js';
import { useVault } from '../stores/vault.js';
import { Modal, Field, inputCls, btnPrimary, btnGhost, AsyncButton, modalFooterCls } from './ui/index.js';
import { toast } from './shared.js';
import { navigate } from '../lib/router.js';
import { resolvePlan } from '@facetvault/shared';

/**
 * Local master-password re-verification for plaintext export.
 * Derives the KEK from the typed password and tries to unwrap the DEK
 * (AES-GCM auth tag check). The password and authHash never leave the browser.
 */
export async function verifyMasterPassword(password: string): Promise<boolean> {
  const { user } = useVault.getState();
  if (!user || !password) return false;
  let wrapped = useVault.getState().wrappedDek;
  if (!wrapped) {
    // Fallback (e.g. session restored before wrapped DEK was stashed):
    // refresh returns the wrapped DEK; rotate + keep the new access token.
    const data = await api('/auth/refresh', { method: 'POST', body: {} });
    setAccessToken(data.accessToken);
    wrapped = { encryptedDek: data.encryptedDek, dekIv: data.dekIv };
    useVault.setState({ wrappedDek: wrapped });
  }
  const meta = await idb.idbGetMeta(user.id).catch(() => null);
  const kp = meta?.kdfSalt
    ? { kdfSalt: meta.kdfSalt, kdfIterations: meta.kdfIterations ?? 600000 }
    : await api(`/auth/kdf-params?email=${encodeURIComponent(user.email)}`);
  const { kek } = await deriveKeys(user.email, password, kp.kdfSalt, kp.kdfIterations);
  try {
    await unwrapDek(wrapped.encryptedDek, wrapped.dekIv, kek);
    return true;
  } catch { return false; }
}

let verifyResolver: ((password: string | null) => void) | null = null;
let verifyLabelSetter: ((label: string | null) => void) | null = null;
/** Gate a plaintext export behind master-password re-entry. */
export function requestMasterVerify(label = '明文导出'): Promise<boolean> {
  return requestMasterPassword(label).then((pw) => pw !== null);
}
/** Same gate, but returns the verified master password (memory only) for
 *  flows that encrypt with it locally, e.g. the offline emergency HTML. */
export function requestMasterPassword(label = '明文导出'): Promise<string | null> {
  // Demo vault is sample data with no user-held master password:
  // plaintext export proceeds without re-verification.
  if (__FV_EDITION__ === 'demo') return Promise.resolve('facetvault-demo');
  if (isOfflineMode()) { toast('离线只读模式：明文导出需联网并记录审计'); return Promise.resolve(null); }
  return new Promise((resolve) => {
    verifyResolver = resolve;
    verifyLabelSetter?.(label);
  });
}
let upgradeSetter: ((reason: string | null) => void) | null = null;
export function showUpgrade(reason = '配额已达上限') { upgradeSetter?.(reason); }

export function VerifyHost() {
  const [label, setLabel] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { verifyLabelSetter = setLabel; return () => { verifyLabelSetter = null; }; }, []);
  const close = (password: string | null) => {
    setLabel(null); setPassword(''); setError('');
    verifyResolver?.(password); verifyResolver = null;
  };
  return (
    <Modal open={label !== null} onClose={() => close(null)} title="验证主密码">
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault(); if (busy) return;
        setBusy(true); setError('');
        try {
          if (await verifyMasterPassword(password)) {
            // Audit the verified plaintext export (fact only, no content).
            api('/auth/audit-logs', { method: 'POST', body: { action: 'export_plaintext' } }).catch(() => {});
            close(password);
          }
          else setError('主密码不正确');
        } catch (err: any) { setError(err.message || '验证失败，请重试'); }
        finally { setBusy(false); }
      }}>
        <p className="flex items-start gap-2 text-sm text-sub">
          <ShieldCheck size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-primary" />
          「{label}」将生成包含明文密码的文件。请输入主密码确认是你本人操作——验证只在本机完成，主密码不会发送到服务器。
        </p>
        <Field label="主密码">
          <input className={inputCls} type="password" autoFocus autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger-text">{error}</p>}
        <div className={modalFooterCls}>
          <button type="button" className={btnGhost} disabled={busy} onClick={() => close(null)}>取消</button>
          <AsyncButton type="submit" className={btnPrimary} busy={busy} busyLabel="验证中…"
            disabled={!password}>验证并导出</AsyncButton>
        </div>
      </form>
    </Modal>
  );
}

export function UpgradeHost() {
  const [reason, setReason] = useState<string | null>(null);
  const user = useVault((s) => s.user);
  const notice = useVault((s) => s.upgradeNotice);
  const plans = useVault((s) => s.plans);
  useEffect(() => { upgradeSetter = setReason; return () => { upgradeSetter = null; }; }, []);
  if (__FV_EDITION__ !== 'pro' || !user) return null;
  const currentPlan = resolvePlan(plans, user.plan);
  const nextPlan = plans[plans.findIndex((x) => x.id === user.plan) + 1];
  const rows: [string, string, string][] = [
    ['账号配额', (user.effectiveMaxAccounts ?? user.maxAccounts) === -1 ? '不限' : String(user.effectiveMaxAccounts ?? user.maxAccounts), '更高 / 不限'],
    ['身份配额', (user.effectiveMaxIdentities ?? user.maxIdentities) === -1 ? '不限' : String(user.effectiveMaxIdentities ?? user.maxIdentities), '更高 / 不限'],
    ['资产配额', (user.effectiveMaxAssets ?? user.maxAssets ?? -1) === -1 ? '不限' : String(user.effectiveMaxAssets ?? user.maxAssets), '更高 / 不限'],
    ['零知识加密 · 2FA · 导入导出', '包含', '包含'],
    ['回收站保留', `${user.trashRetentionDays} 天`, '更长保留'],
  ];
  return (
    <Modal open={reason !== null} onClose={() => setReason(null)} title={nextPlan ? `升级到${nextPlan.name}` : '提升配额'}>
      <div className="space-y-4">
        <p className="flex items-start gap-2 text-sm text-sub">
          <Sparkles size={16} strokeWidth={1.75} className="mt-0.5 shrink-0 text-primary" />
          {reason}。当前为{currentPlan.name}{nextPlan ? `，升级${nextPlan.name}可获得更高配额` : '，可在套餐与升级页查看更高配额'}。
        </p>
        <div className="overflow-hidden rounded-[12px] bg-canvas text-sm dark:bg-white/[0.04]">
          <div className="grid grid-cols-3 bg-muted px-4 py-2 font-medium dark:bg-white/[0.04]">
            <span>权益</span><span>当前套餐</span><span className="text-primary">{nextPlan?.name ?? '更高配额'}</span>
          </div>
          {rows.map(([k, cur, pro]) => (
            <div key={k} className="grid grid-cols-3 items-center border-t border-hairline px-4 py-2.5">
              <span>{k}</span><span className="text-sub">{cur}</span>
              <span className="flex items-center gap-1"><Check strokeWidth={1.75} size={14} className="text-ok-text" />{pro}</span>
            </div>
          ))}
        </div>
        {notice?.text && <p className="text-sm">{notice.text}</p>}
        <div className={modalFooterCls}>
          <button type="button" className={btnGhost} onClick={() => setReason(null)}>稍后再说</button>
          {(user as any).upgradeEntryEnabled !== false && (
          <button type="button" className={btnPrimary}
            onClick={() => { setReason(null); navigate('/billing'); }}>前往套餐与升级</button>)}
        </div>
      </div>
    </Modal>
  );
}
