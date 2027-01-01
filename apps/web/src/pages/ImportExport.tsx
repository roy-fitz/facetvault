import { useRef, useState } from 'react';
import { Upload, Download, FileUp, TriangleAlert, Eye, EyeOff, FileSpreadsheet, FileJson, LifeBuoy } from 'lucide-react';
import type { AccountPayload } from '@facetvault/shared';
import { normalizeServiceKey } from '@facetvault/shared';
import { useVault } from '../stores/vault.js';
import { api } from '../lib/api.js';
import { encryptEntity, encryptBackup, decryptBackup } from '../crypto/index.js';
import {
  detectFormat, parseCsv, rowsToAccountsDetailed, parseBitwardenJsonDetailed,
  parseKeepassXmlDetailed, isKeepassXml, importFormatLabel, importStats,
  autoImportIdentity, exportAppleCsv, exportChromeCsv, exportStandardCsv,
  exportGenericCsv, exportBitwardenJson, dedupeKey,
  emptyAccount, type ImportedAccount, type ParsedImport,
} from '../importers/index.js';
import { download, toast } from '../components/shared.js';
import { requestMasterVerify, requestMasterPassword, showUpgrade } from '../components/verify.js';
import { buildEmergencyHtml } from '../lib/emergency.js';
import { Field, inputCls, btnPrimary, btnGhost, cardCls, AsyncButton, Spinner, Modal, EntryRow, h1Cls } from '../components/ui/index.js';
import { AppleSelect } from '../components/appleControls.js';
import {
  buildNativeBackup, mergeBackupPrefs, planNativeImport, checkNativeQuota,
  fvbackupFileName, parseBackupEnvelope, isFvbackupFileName,
  type NativeBackupData, type NativeImportPlan,
} from '../lib/backup.js';
import { planImport, type ImportStrategy } from '../lib/importStrategy.js';
import { FeatureGate, useFeature } from '../modules/featureGate.js';
import { backupAgeLabel, backupStale } from '../lib/localPrefs.js';

export function ImportExportPage({ embedded }: { embedded?: boolean } = {}) {
  const { accounts, identities, assets, links, prefs, user } = useVault();
  const bulkFeature = useFeature('bulk_import_export');
  const sync = useVault((s) => s.sync);
  const saveAsset = useVault((s) => s.saveAsset);
  const savePrefs = useVault((s) => s.savePrefs);
  const [pendingNative, setPendingNative] = useState<{ data: NativeBackupData; plan: NativeImportPlan; name: string } | null>(null);
  const [pending, setPending] = useState<ImportedAccount[] | null>(null);
  const [pendingInfo, setPendingInfo] = useState<{ label: string; name: string; skipped: number } | null>(null);
  const [strategy, setStrategy] = useState<ImportStrategy>('skip');
  // '' = no grouping, 'auto' = create an import identity group, else identity id.
  const [targetIdentity, setTargetIdentity] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [generic, setGeneric] = useState<{ headers: string[]; rows: Record<string, string>[]; name: string } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [backupPassword, setBackupPassword] = useState('');
  const [showBackupPw, setShowBackupPw] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState<number>(() =>
    Number(localStorage.getItem('fv-last-backup-at') ?? 0));
  const [parsing, setParsing] = useState(false);
  const [exportModal, setExportModal] = useState<'generic' | 'native' | 'emergency' | null>(null);
  const [pendingEncrypted, setPendingEncrypted] = useState<{ text: string; name: string } | null>(null);
  const [importPw, setImportPw] = useState('');
  const [showImportPw, setShowImportPw] = useState(false);
  const [importPwError, setImportPwError] = useState('');
  const [decrypting, setDecrypting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const active = accounts.filter((a) => !a.deletedAt);
  const effMax = user?.effectiveMaxAccounts ?? user?.maxAccounts ?? -1;
  const remaining = user && effMax !== -1 ? effMax - active.length : Infinity;
  const effMaxIdn = user?.effectiveMaxIdentities ?? user?.maxIdentities ?? -1;
  const remainingIdentities = user && effMaxIdn !== -1
    ? effMaxIdn - identities.filter((i) => !i.deletedAt).length : Infinity;

  async function handleFile(file: File) {
    if (parsing || busy) return;
    setError(''); setFileName(file.name); setParsing(true);
    try {
    const text = await file.text();
      // bulk_import_export off: only .fvbackup restore stays (own
      // backup is never trapped); third-party formats are locked.
      const bulkBlocked = () => setError(
        '批量导入未开通：当前仅可恢复 .fvbackup 无损备份');
      if (file.name.toLowerCase().endsWith('.xml') || isKeepassXml(text)) {
        if (!bulkFeature.enabled) { bulkBlocked(); return; }
        showPending(parseKeepassXmlDetailed(text), 'KeePass XML', file.name);
        return;
      }
      if (isFvbackupFileName(file.name) || text.trim().startsWith('{')) {
        // .fvbackup and legacy native .json backups share one envelope.
        const envelope = parseBackupEnvelope(text);
        if (envelope.kind === 'encrypted') {
          setImportPw(''); setShowImportPw(false); setImportPwError('');
          setPendingEncrypted({ text, name: file.name });
          return;
        }
        if (envelope.kind === 'plain-native') {
          previewNative({ data: envelope.data }, file.name);
          return;
        }
        if (isFvbackupFileName(file.name))
          throw new Error('备份文件格式不正确');
        if (!bulkFeature.enabled) { bulkBlocked(); return; }
        showPending(parseBitwardenJsonDetailed(text), 'Bitwarden JSON', file.name);
        return;
      }
      if (!bulkFeature.enabled) { bulkBlocked(); return; }
      const { headers, rows } = parseCsv(text);
      const format = detectFormat(file.name, text, headers);
      if (format === 'generic') {
        setGeneric({ headers, rows, name: file.name });
        const hasAccountCol = headers.some((h) => h.trim().toLowerCase() === 'account');
        const guess: Record<string, string> = {};
        for (const h of headers) {
          const k = h.trim().toLowerCase();
          if (k === 'platformid') guess[h] = 'platformId';
          else if (k === 'recoveryemail') guess[h] = 'recoveryEmail';
          else if (k === 'totprecoverycodes') guess[h] = 'totpRecoveryCodes';
          else if (k === 'username' && hasAccountCol) guess[h] = 'username';
          else if (/service|title|name|site/.test(k)) guess[h] = 'service';
          else if (/user|account|login|email/.test(k)) guess[h] = 'account';
          else if (/pass/.test(k)) guess[h] = 'password';
          else if (/url|website/.test(k)) guess[h] = 'url';
          else if (/otp|totp|2fa/.test(k)) guess[h] = 'totpSecret';
          else if (/note/.test(k)) guess[h] = 'notes';
          else guess[h] = '';
        }
        setMapping(guess);
      } else {
        showPending(rowsToAccountsDetailed(format, rows),
          importFormatLabel(format, file.name), file.name);
      }
    } catch (e: any) { setError(`解析失败：${e.message}`); }
    finally { setParsing(false); }
  }
  function showPending(parsed: ParsedImport, label: string, name: string) {
    if (!parsed.accounts.length)
      throw new Error(`已识别为 ${label}，但未解析到可导入的登录条目`);
    setStrategy('skip'); setTargetIdentity('');
    setPending(parsed.accounts);
    setPendingInfo({ label, name, skipped: parsed.skipped });
  }
  function previewNative(j: any, name: string) {
    const data = j?.data as NativeBackupData | undefined;
    if (!data) throw new Error('备份文件格式不正确');
    const plan = planNativeImport(data, {
      accounts: active, identities: identities.filter((i) => !i.deletedAt),
      assets: assets.filter((a) => !a.deletedAt), links,
    });
    setPendingNative({ data, plan, name });
  }
  function closeEncrypted() {
    if (decrypting) return;
    setPendingEncrypted(null); setImportPw(''); setShowImportPw(false); setImportPwError('');
  }
  async function submitEncrypted() {
    if (!pendingEncrypted || !importPw || decrypting) return;
    setDecrypting(true); setImportPwError('');
    let plain: string;
    try { plain = await decryptBackup(pendingEncrypted.text, importPw); }
    catch {
      // Keep the modal and the selected file: only the password is wrong,
      // the user can fix it and retry without re-picking the file.
      setImportPwError('备份密码错误'); setDecrypting(false); return;
    }
    try {
      previewNative(JSON.parse(plain), pendingEncrypted.name);
      setPendingEncrypted(null); setImportPw(''); setShowImportPw(false);
    } catch (e: any) {
      setPendingEncrypted(null); setImportPw(''); setShowImportPw(false);
      setError(`解析失败：${e.message}`);
    } finally { setDecrypting(false); }
  }
  async function importNative() {
    if (!pendingNative) return;
    const { data, plan } = pendingNative;
    const quotaError = checkNativeQuota(plan, remaining, remainingIdentities);
    if (quotaError) { setError(quotaError); return; }
    setBusy(true); setError('');
    const done = { identities: 0, accounts: 0, assets: 0, links: 0, prefs: false };
    const nativeTotal = Math.max(1, plan.identitiesToCreate.length + plan.accountsToCreate.length
      + plan.linksToCreate.length + plan.assetsToCreate.length);
    const reportNative = (label: string) => setProgress({
      done: done.identities + done.accounts + done.links + done.assets,
      total: nativeTotal, label });
    try {
      const { user: u, dek, prefs: currentPrefs } = useVault.getState();
      if (!u || !dek) throw new Error('未解锁');
      // Prefs first: merging is idempotent, so a retry after a later
      // failure simply re-applies the same merged prefs.
      const mergedPrefs = mergeBackupPrefs(currentPrefs, data);
      if (mergedPrefs) { await savePrefs(mergedPrefs); done.prefs = true; }
      const idMap = new Map(plan.identityMatches);
      for (const idn of plan.identitiesToCreate) {
        const newId = crypto.randomUUID(); idMap.set(idn.id, newId);
        const { id, ...payload } = idn;
        const enc = await encryptEntity(dek, u.id, 'identity', newId, payload);
        await api('/vault/identities', { method: 'POST', body: { id: newId, ...enc } });
        done.identities++; reportNative('恢复身份');
      }
      const accMap = new Map(plan.accountMatches);
      const items = [];
      for (const acc of plan.accountsToCreate) {
        const newId = crypto.randomUUID(); accMap.set(acc.id, newId);
        const { id, ...payload } = acc;
        items.push({ id: newId, ...(await encryptEntity(dek, u.id, 'account', newId, payload)) });
      }
      for (let i = 0; i < items.length; i += 50) {
        await api('/vault/accounts/batch', { method: 'POST', body: { action: 'create', items: items.slice(i, i + 50) } });
        done.accounts += Math.min(50, items.length - i);
        reportNative('恢复账号');
      }
      for (const link of plan.linksToCreate) {
        const identityId = idMap.get(link.identityId); const accountId = accMap.get(link.accountId);
        if (identityId && accountId) {
          await api(`/vault/identities/${identityId}/links`, { method: 'POST', body: { addAccountIds: [accountId] } });
          done.links++; reportNative('恢复身份关联');
        }
      }
      for (const asset of plan.assetsToCreate) {
        const ownerId = asset.ownerType === 'account' ? accMap.get(asset.ownerId) : idMap.get(asset.ownerId);
        if (!ownerId) continue;
        const { id, ownerType, ownerId: _o, ...payload } = asset;
        await saveAsset(null, ownerType, ownerId, payload);
        done.assets++; reportNative('恢复资产');
      }
      await sync();
      toast(`无损备份导入完成：新增账号 ${done.accounts}、身份 ${done.identities}、资产 ${done.assets}` +
        `，跳过已存在 ${plan.skipped.accounts + plan.skipped.identities + plan.skipped.assets} 条` +
        (done.prefs ? '，偏好已恢复' : ''));
      setPendingNative(null);
    } catch (e: any) {
      // Partial import: exact-content dedupe makes retry safe — already
      // imported records are matched and skipped on the next attempt.
      await sync().catch(() => {});
      setError(`导入中断（已导入账号 ${done.accounts}、身份 ${done.identities}、资产 ${done.assets}）：${e.message}。` +
        '重新选择同一备份文件重试即可，已导入的不会重复。');
      setPendingNative(null);
    } finally { setBusy(false); setProgress(null); }
  }
  async function doImport() {
    if (!pending) return;
    setBusy(true); setError('');
    let done = 0; let total = 0;
    try {
      const { user: u, dek } = useVault.getState();
      if (!u || !dek) throw new Error('未解锁');
      const plan = planImport(pending, active.map((a) => a.payload), strategy);
      const creates = plan.creates.map((account) => ({ id: crypto.randomUUID(), account }));
      const updates = plan.updates.map((upd) => ({
        id: active[upd.existingIndex].id, account: upd.source,
        payload: upd.payload, expectedVersion: active[upd.existingIndex].version,
      }));
      if (creates.length > remaining)
        throw new Error(`配额不足：需新增 ${creates.length} 条，剩余配额 ${remaining}`);
      if (targetIdentity === 'auto' && remainingIdentities < 1)
        throw new Error('身份配额不足：无法自动新建导入身份分组，请选择已有身份或不分组');
      // Accounts that end up representing this file: new + overwritten +
      // (when skipping) the existing duplicates — all get linked to the
      // chosen identity group.
      const existingByKey = new Map<string, string>();
      for (const a of active) {
        const k = dedupeKey(a.payload);
        if (!existingByKey.has(k)) existingByKey.set(k, a.id);
      }
      const skippedExistingIds = strategy === 'skip'
        ? pending.map((a) => existingByKey.get(dedupeKey(a))).filter((x): x is string => !!x)
        : [];
      const linkIds = targetIdentity
        ? [...new Set([...creates.map((c) => c.id), ...updates.map((x) => x.id),
            ...skippedExistingIds])]
        : [];
      const assetCount = [...creates, ...updates]
        .reduce((n, x) => n + (x.account._assets?.length ?? 0), 0);
      total = creates.length + updates.length + linkIds.length + assetCount;
      const report = (label: string) =>
        setProgress({ done, total: Math.max(total, 1), label });
      report('准备导入');

      // Resolve the target identity first so batch-create can carry
      // identityIds atomically (supported by the batch API and the BYOS
      // interceptor alike).
      let identityId: string | null =
        targetIdentity && targetIdentity !== 'auto' ? targetIdentity : null;
      let identityName = identityId
        ? identities.find((i) => i.id === identityId)?.payload.name ?? '' : '';
      if (targetIdentity === 'auto') {
        report('新建导入身份分组');
        const payload = autoImportIdentity(pendingInfo?.label ?? '通用 CSV',
          identities.filter((i) => !i.deletedAt).map((i) => i.payload));
        identityId = crypto.randomUUID(); identityName = payload.name;
        const enc = await encryptEntity(dek, u.id, 'identity', identityId, payload);
        await api('/vault/identities', { method: 'POST', body: { id: identityId, ...enc } });
      }

      for (let i = 0; i < creates.length; i += 50) {
        const chunk = creates.slice(i, i + 50);
        const items = [];
        for (const c of chunk) {
          const { _assets, ...payload } = c.account;
          items.push({ id: c.id, ...(await encryptEntity(dek, u.id, 'account', c.id, payload)),
            ...(identityId ? { identityIds: [identityId] } : {}) });
        }
        await api('/vault/accounts/batch', { method: 'POST', body: { action: 'create', items } });
        done += chunk.length; report('导入账号');
      }
      for (let i = 0; i < updates.length; i += 50) {
        const chunk = updates.slice(i, i + 50);
        const items = [];
        for (const x of chunk)
          items.push({ id: x.id, expectedVersion: x.expectedVersion,
            ...(await encryptEntity(dek, u.id, 'account', x.id, x.payload)) });
        await api('/vault/accounts/batch', { method: 'POST', body: { action: 'update', items } });
        done += chunk.length; report('覆盖更新账号');
      }
      // Link everything (creates already carry identityIds; this idempotent
      // pass also covers overwritten / skipped-existing accounts).
      if (identityId) {
        for (let i = 0; i < linkIds.length; i += 200) {
          const chunk = linkIds.slice(i, i + 200);
          await api(`/vault/identities/${identityId}/links`,
            { method: 'POST', body: { addAccountIds: chunk } });
          done += chunk.length; report('链接身份分组');
        }
      }
      // assets embedded in appendix / custom fields
      for (const { id, account } of [...creates, ...updates])
        for (const asset of account._assets ?? []) {
          await saveAsset(null, 'account', id, asset);
          done++; report('保存资产');
        }
      report('同步中');
      await sync();
      toast(`导入完成：新增 ${creates.length}，覆盖更新 ${updates.length}，跳过重复 ${plan.skipped}` +
        (identityName ? `，已链接到身份「${identityName}」` : ''));
      setPending(null); setPendingInfo(null); setTargetIdentity('');
    } catch (e: any) {
      if (done > 0) {
        await sync().catch(() => {});
        setError(`导入中断（已完成 ${done}/${total}）：${e.message}。` +
          '已导入条目保留，重新导入同一文件时重复项默认跳过。');
      } else setError(e.message);
    } finally { setBusy(false); setProgress(null); }
  }
  function markBackedUp() {
    const now = Date.now();
    localStorage.setItem('fv-last-backup-at', String(now));
    setLastBackupAt(now);
  }
  async function exportAll(format: string) {
    if (!bulkFeature.enabled) return;
    if (user?.canExport === false) { toast(__FV_EDITION__ === 'pro' ? '管理员已禁用导出' : '导出已被禁用'); return; }
    if (!(await requestMasterVerify('明文导出全部账号'))) return;
    const items = active.map((a) => ({ account: a.payload,
      assets: assets.filter((x) => x.ownerType === 'account' && x.ownerId === a.id && !x.deletedAt).map((x) => x.payload) }));
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'apple') download(`facetvault-apple-${stamp}.csv`, exportAppleCsv(items, prefs.statuses), 'text/csv');
    else if (format === 'chrome') download(`facetvault-chrome-${stamp}.csv`, exportChromeCsv(items, prefs.statuses), 'text/csv');
    else if (format === 'standard') download(`facetvault-standard-${stamp}.csv`, exportStandardCsv(items, prefs.statuses), 'text/csv');
    else if (format === 'bitwarden') download(`facetvault-bitwarden-${stamp}.json`, exportBitwardenJson(items), 'application/json');
    else download(`facetvault-generic-${stamp}.csv`, exportGenericCsv(items.map((i) => i.account), prefs.statuses), 'text/csv');
  }
  async function exportNative(encrypted: boolean) {
    if (user?.canExport === false) { toast(__FV_EDITION__ === 'pro' ? '管理员已禁用导出' : '导出已被禁用'); return; }
    const backup = buildNativeBackup({
      accounts: active.map((a) => ({ id: a.id, ...a.payload })),
      identities: identities.filter((i) => !i.deletedAt).map((i) => ({ id: i.id, ...i.payload })),
      links: links.map((l) => ({ identityId: l.identityId, accountId: l.accountId })),
      assets: assets.filter((a) => !a.deletedAt).map((a) => ({ id: a.id, ownerType: a.ownerType, ownerId: a.ownerId, ...a.payload })),
      prefs,
    });
    if (encrypted) {
      // Encrypted backup needs no master-password re-verification: the file
      // itself is AES-256-GCM encrypted with the independent backup password.
      if (backupPassword.length < 8) { setError('备份密码至少 8 位'); return; }
      download(fvbackupFileName(true),
        await encryptBackup(JSON.stringify(backup), backupPassword), 'application/json');
      markBackedUp();
    } else {
      if (!(await requestMasterVerify('明文 .fvbackup 无损备份'))) return;
      download(fvbackupFileName(false), JSON.stringify(backup, null, 2), 'application/json');
      markBackedUp();
    }
  }

  async function exportEmergency() {
    if (!bulkFeature.enabled) return;
    if (user?.canExport === false) { toast(__FV_EDITION__ === 'pro' ? '管理员已禁用导出' : '导出已被禁用'); return; }
    // Re-verify master password; the verified password itself encrypts the
    // single-file package locally (never sent anywhere).
    const masterPassword = await requestMasterPassword('离线应急包');
    if (!masterPassword) return;
    const backup = buildNativeBackup({
      accounts: active.map((a) => ({ id: a.id, ...a.payload })),
      identities: identities.filter((i) => !i.deletedAt).map((i) => ({ id: i.id, ...i.payload })),
      links: links.map((l) => ({ identityId: l.identityId, accountId: l.accountId })),
      assets: assets.filter((a) => !a.deletedAt).map((a) => ({ id: a.id, ownerType: a.ownerType, ownerId: a.ownerId, ...a.payload })),
      prefs,
    });
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    download(`FacetVault-Emergency-${stamp}.html`,
      await buildEmergencyHtml(JSON.stringify(backup), masterPassword), 'text/html;charset=utf-8');
    markBackedUp();
    toast('离线应急包已生成');
  }

  const dupCount = pending
    ? planImport(pending, active.map((a) => a.payload), 'skip').dupCount : 0;
  const stats = pending ? importStats(pending, active.map((a) => a.payload)) : null;
  const activeIdentities = identities.filter((i) => !i.deletedAt);
  const progressEl = progress && (
    <div className="space-y-1.5" role="status" aria-live="polite">
      <div className="h-1 overflow-hidden rounded-full bg-hairline" role="progressbar"
        aria-label={progress.label} aria-valuemin={0} aria-valuemax={progress.total}
        aria-valuenow={progress.done}>
        <div className="h-full rounded-full bg-primary transition-[width] duration-200"
          style={{ width: `${Math.min(100, Math.round(progress.done / progress.total * 100))}%` }} />
      </div>
      <p className="text-xs tabular-nums text-sub">{progress.label} {progress.done} / {progress.total}</p>
    </div>
  );
  return (
    <div className={embedded ? "space-y-4" : "p-4 md:p-6 max-w-4xl mx-auto space-y-4"}>
      {!embedded && <h1 className={h1Cls}>导入与导出</h1>}
      <p className="text-sm text-sub">本地解析，明文不上传。</p>
      {(lastBackupAt > 0 || active.length > 0) && (
        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs tabular-nums ${backupStale(lastBackupAt)
          ? 'bg-warn/10 text-warn-text' : 'bg-muted text-sub dark:bg-white/[0.04]'}`} role="status">
          <TriangleAlert size={14} strokeWidth={1.75} className="shrink-0" />
          <span>{lastBackupAt
            ? `${backupAgeLabel(lastBackupAt)}（${new Date(lastBackupAt).toLocaleDateString()}）${backupStale(lastBackupAt) ? '，建议导出加密备份' : ''}`
            : '尚未备份，建议导出加密备份。'}</span>
        </div>
      )}
      {error && <p className="text-sm text-danger-text">{error}
        {__FV_EDITION__ === 'pro' && /配额/.test(error) && <button type="button" className="fv-textbtn ml-2 inline-flex min-h-11 items-center px-1 font-medium text-primary transition duration-150 md:min-h-8" onClick={() => showUpgrade('导入将超出账号配额')}>升级配额</button>}</p>}
      <div className={`${cardCls} p-5`}>
        <h2 className="mb-2 flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em]"><Upload strokeWidth={1.75} size={18} />导入</h2>
        <p className="text-sm text-sub mb-3">{bulkFeature.enabled
          ? '支持主流密码管理器与本平台备份。'
          : '恢复 .fvbackup 无损备份。'}</p>
        {!bulkFeature.enabled && bulkFeature.display === 'lock' && (
          <div className="mb-3 overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
            <FeatureGate feature="bulk_import_export" title="批量导入（CSV / JSON / XML）"><></></FeatureGate>
          </div>
        )}
        <div role="button" tabIndex={0} aria-label="选择或拖拽导入文件" aria-busy={parsing}
          className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[12px] border border-dashed px-4 py-8 text-center transition-colors focus:outline-none focus:ring-2 focus:ring-primary/40 ${dragging ? 'border-primary bg-primary/5' : 'border-hairline bg-muted/40 hover:border-primary/60 hover:bg-muted'} ${parsing || busy ? 'pointer-events-none opacity-60' : ''}`}
          onClick={() => fileRef.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false);
            const f = e.dataTransfer.files?.[0]; if (f) handleFile(f); }}>
          {parsing ? <Spinner size={22} /> : <FileUp size={22} strokeWidth={1.75} className="text-sub" />}
          <p className="text-sm font-medium">{parsing ? '解析中…' : dragging ? '松开以导入' : '拖拽文件到此处，或点击选择'}</p>
          <p className="text-xs text-sub">{fileName ? <span className="mono">{fileName}</span>
            : bulkFeature.enabled ? '支持 .fvbackup / .csv / .json / .xml / .txt' : '支持 .fvbackup'}</p>
          <input ref={fileRef} type="file" className="hidden"
            accept={bulkFeature.enabled ? '.fvbackup,.csv,.json,.xml,.txt' : '.fvbackup,.json'}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleFile(f); }} />
        </div>
        {pendingNative && (
          <div className="mt-4 rounded-lg bg-muted p-4 space-y-3">
            <p className="text-sm"><span className="font-medium">{pendingNative.name}</span>：无损备份预览 —
              新增账号 {pendingNative.plan.accountsToCreate.length}、身份 {pendingNative.plan.identitiesToCreate.length}、
              资产 {pendingNative.plan.assetsToCreate.length}、关联 {pendingNative.plan.linksToCreate.length}；
              跳过已存在 {pendingNative.plan.skipped.accounts + pendingNative.plan.skipped.identities + pendingNative.plan.skipped.assets} 条
              {pendingNative.plan.hasPrefs ? '；含偏好，合并恢复' : '；旧备份无偏好数据'}
              ；剩余配额 账号 {remaining === Infinity ? '不限' : remaining} / 身份 {remainingIdentities === Infinity ? '不限' : remainingIdentities}</p>
            {checkNativeQuota(pendingNative.plan, remaining, remainingIdentities) &&
              <p className="text-sm text-danger-text">{checkNativeQuota(pendingNative.plan, remaining, remainingIdentities)}</p>}
            {progressEl}
            <div className="flex gap-2">
              <AsyncButton className={btnPrimary} busy={busy} busyLabel="加密导入中…" onClick={importNative}>确认导入</AsyncButton>
              <button type="button" className={btnGhost} disabled={busy} onClick={() => setPendingNative(null)}>取消</button>
            </div>
          </div>
        )}
        {generic && (
          <div className="mt-4 space-y-2">
            <p className="text-sm font-medium">通用 CSV 列映射</p>
            {generic.headers.map((h) => (
              <div key={h} className="flex items-center gap-2 text-sm">
                <span className="mono w-40 truncate">{h}</span><span>→</span>
                <span className="block w-44"><AppleSelect value={mapping[h] ?? ''} ariaLabel={`字段 ${h} 的映射`}
                  onChange={(v) => setMapping({ ...mapping, [h]: v })}
                  options={[{ value: '', label: '跳过' },
                    ...['service', 'url', 'account', 'password', 'platformId', 'username', 'totpSecret',
                      'totpRecoveryCodes', 'recoveryEmail', 'notes'].map((f) => ({ value: f, label: f }))]} /></span>
              </div>
            ))}
            <button type="button" className={btnPrimary} onClick={() => {
              const rows = generic.rows.map((row) => {
                const a = emptyAccount();
                for (const h of generic.headers) if (mapping[h]) (a as any)[mapping[h]] = row[h] ?? '';
                const n = normalizeServiceKey(a.service, a.url);
                a.service = n.service; a.serviceKey = n.serviceKey;
                return a;
              }).filter((a) => a.service || a.account);
              try {
                showPending({ accounts: rows, skipped: generic.rows.length - rows.length },
                  '通用 CSV', generic.name);
                setGeneric(null); setError('');
              } catch (e: any) { setError(e.message); }
            }}>预览 {generic.rows.length} 行</button>
          </div>
        )}
        {pending && (
          <div className="mt-4 rounded-lg bg-muted p-4 space-y-3">
            <p className="text-sm">已识别为 <span className="font-medium">{pendingInfo?.label}</span>，
              共 <span className="tabular-nums">{pending.length}</span> 条
              {pendingInfo?.name && <span className="mono text-sub">（{pendingInfo.name}）</span>}</p>
            {stats && (
              <p className="text-sm tabular-nums text-sub">
                总条数 {stats.total} · 含动态码 {stats.withTotp} ·{' '}
                <span title="服务、账号、密码与动态码均与已有条目或文件内前一条完全相同">
                  完全重复 {stats.exactDuplicates}</span>
                {' '}· 重复账号 {dupCount}
                {pendingInfo && pendingInfo.skipped > 0 &&
                  <> · 已忽略非登录/空条目 {pendingInfo.skipped}</>}
                {' '}· 剩余配额 {remaining === Infinity ? '不限' : remaining}
              </p>
            )}
            {dupCount > 0 && (
              <div className="flex items-center gap-2 rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn-text" role="alert">
                <TriangleAlert size={15} strokeWidth={1.75} className="shrink-0" />
                检测到 <span className="font-semibold tabular-nums">{dupCount}</span> 条重复账号，请选择处理方式：
              </div>
            )}
            <div className="flex flex-wrap gap-1.5 text-sm" role="radiogroup" aria-label="重复项处理策略">
              {([['skip', '跳过重复（默认）'], ['overwrite', '覆盖更新'], ['all', '保留全部']] as const).map(([v, label]) => (
                <button key={v} type="button" disabled={busy} aria-pressed={strategy === v} onClick={() => setStrategy(v)}
                  className={`inline-flex min-h-11 items-center rounded-full border px-3.5 text-[13px] font-medium transition duration-150 active:scale-[0.98] md:min-h-8 ${strategy === v ? 'border-primary/40 bg-primary/10 text-primary' : 'border-hairline bg-surface text-sub hover:text-text'}`}>{label}</button>
              ))}
            </div>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-hairline bg-surface">
              {pending.slice(0, 50).map((a, i) => (
                <div key={i} className="flex gap-3 px-3 py-1.5 text-sm border-b border-hairline last:border-0">
                  <span className="font-medium">{a.service}</span>
                  <span className="mono text-sub truncate">{a.account || a.username}</span>
                  {active.some((x) => dedupeKey(x.payload) === dedupeKey(a))
                    && <span className="shrink-0 rounded-full bg-warn/10 px-2 py-0.5 text-xs font-medium text-warn-text">重复</span>}
                  {a.totpSecret && <span className="text-xs text-sub">含 2FA</span>}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-sub">目标身份分组</span>
              <span className="block w-64 max-w-full">
                <AppleSelect value={targetIdentity} disabled={busy} ariaLabel="目标身份分组"
                  onChange={setTargetIdentity}
                  options={[
                    { value: '', label: '不指定分组' },
                    { value: 'auto', disabled: remainingIdentities < 1,
                      label: remainingIdentities < 1
                        ? '自动新建导入身份分组（身份配额已满）' : '自动新建导入身份分组' },
                    ...activeIdentities.map((i) => ({ value: i.id, label: i.payload.name })),
                  ]} />
              </span>
              {targetIdentity === 'auto' && (
                <span className="text-xs text-sub">将新建「{autoImportIdentity(
                  pendingInfo?.label ?? '通用 CSV',
                  activeIdentities.map((i) => i.payload)).name}」并链接本次导入账号</span>
              )}
            </div>
            {progressEl}
            <div className="flex gap-2">
              <AsyncButton className={btnPrimary} busy={busy} busyLabel="加密导入中…" onClick={doImport}>确认导入</AsyncButton>
              <button type="button" className={btnGhost} disabled={busy}
                onClick={() => { setPending(null); setPendingInfo(null); setTargetIdentity(''); }}>取消</button>
            </div>
          </div>
        )}
      </div>
      <div className={`${cardCls} overflow-hidden`}>
        <div className="flex items-center gap-2 px-4 pb-1 pt-4">
          <Download size={16} strokeWidth={1.75} className="text-sub" />
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">导出（<span className="tabular-nums">{active.length}</span> 个账号）</h2>
        </div>
        {user?.canExport === false && <p className="px-4 pb-2 text-sm text-danger-text">{__FV_EDITION__ === 'pro' ? '管理员已禁用你的导出权限' : '导出权限已被禁用'}</p>}
        <div className="divide-y divide-hairline">
        <FeatureGate feature="bulk_import_export" title="通用格式导出">
          <EntryRow icon={FileSpreadsheet} title="通用格式导出" summary="Apple / Bitwarden / Chrome / 通用标准 CSV"
            onClick={() => setExportModal('generic')} />
        </FeatureGate>
        <EntryRow icon={FileJson} title="无损备份 .fvbackup" summary="含身份、资产与偏好"
          onClick={() => setExportModal('native')} />
        <FeatureGate feature="bulk_import_export" title="离线应急解密 HTML">
          <EntryRow icon={LifeBuoy} title="离线应急解密 HTML" summary="单文件 · 断网可用"
            onClick={() => setExportModal('emergency')} />
        </FeatureGate>
        </div>
      </div>
      <Modal open={!!pendingEncrypted} onClose={closeEncrypted} title="输入备份密码">
        <form onSubmit={(e) => { e.preventDefault(); void submitEncrypted(); }}>
          <p className="mb-3 text-sm text-sub">
            <span className="mono">{pendingEncrypted?.name}</span> 是加密备份，输入备份密码预览。</p>
          <Field label="备份密码"><div className="relative">
            <input className={`${inputCls} pr-12 md:pr-10`} type={showImportPw ? 'text' : 'password'}
              value={importPw} onChange={(e) => { setImportPw(e.target.value); setImportPwError(''); }}
              autoComplete="off" aria-label="备份密码" aria-invalid={!!importPwError} />
            <button type="button" aria-label="显隐备份密码" onClick={() => setShowImportPw(!showImportPw)}
              className="absolute right-1 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-sub transition duration-150 hover:bg-muted hover:text-text md:min-h-8 md:min-w-8">
              {showImportPw ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}</button>
          </div></Field>
          {importPwError && <p className="mt-2 text-sm text-danger-text" role="alert">{importPwError}</p>}
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" className={btnGhost} disabled={decrypting} onClick={closeEncrypted}>取消</button>
            <AsyncButton type="submit" className={btnPrimary} busy={decrypting} busyLabel="解密中…"
              disabled={!importPw}>解密并预览</AsyncButton>
          </div>
        </form>
      </Modal>
      <Modal open={exportModal === 'generic' && bulkFeature.enabled} onClose={() => setExportModal(null)} title="通用格式导出">
        <p className="mb-3 text-sm text-sub">明文含全部密码，用后删除。</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {([['apple', 'Apple Passwords CSV'], ['bitwarden', 'Bitwarden JSON'],
             ['chrome', 'Chrome / Edge / Brave CSV'],
             ['standard', '通用标准 CSV（Chrome 字段）'],
             ['generic', 'FacetVault 通用 CSV（全字段）']] as const).map(([fmt, label]) => (
            <button key={fmt} type="button" className={`${btnGhost} justify-start`}
              onClick={async () => { setExportModal(null); await exportAll(fmt); }}>{label}</button>
          ))}
        </div>
      </Modal>
      <Modal open={exportModal === 'native'} onClose={() => setExportModal(null)} title="无损备份 .fvbackup">
        <p className="mb-3 text-sm text-sub">
          可完整恢复全部数据。</p>
        <Field label="独立备份密码（加密 .fvbackup 用，至少 8 位）"><div className="relative">
          <input className={`${inputCls} pr-12 md:pr-10`} type={showBackupPw ? 'text' : 'password'} value={backupPassword}
            onChange={(e) => setBackupPassword(e.target.value)} autoComplete="new-password" />
          <button type="button" aria-label="显隐备份密码" onClick={() => setShowBackupPw(!showBackupPw)}
            className="absolute right-1 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-sub transition duration-150 hover:bg-muted hover:text-text md:min-h-8 md:min-w-8">
            {showBackupPw ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}</button>
        </div></Field>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <AsyncButton className={btnGhost} onClick={async () => { setExportModal(null); await exportNative(false); }}>明文 .fvbackup</AsyncButton>
          <AsyncButton className={btnPrimary} disabled={backupPassword.length < 8}
            onClick={async () => { await exportNative(true); setExportModal(null); }}>加密 .fvbackup</AsyncButton>
        </div>
        <div className="mt-3 flex items-center gap-2 rounded-lg bg-warn/10 px-3 py-2 text-xs tabular-nums text-warn-text">
          <TriangleAlert size={14} strokeWidth={1.75} className="shrink-0" />
          明文含全部密码，用后删除。</div>
      </Modal>
      <Modal open={exportModal === 'emergency' && bulkFeature.enabled} onClose={() => setExportModal(null)} title="离线应急解密 HTML">
        <p className="mb-3 text-sm text-sub">
          断网双击打开即可解密。</p>
        <div className="flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={() => setExportModal(null)}>取消</button>
          <AsyncButton className={btnPrimary}
            onClick={async () => { setExportModal(null); await exportEmergency(); }}>验证主密码并生成</AsyncButton>
        </div>
      </Modal>
    </div>
  );
}
