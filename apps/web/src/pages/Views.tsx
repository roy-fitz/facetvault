import { useEffect, useState } from 'react';
import { Search, X, KeyRound } from 'lucide-react';
import { useVault } from '../stores/vault.js';
import { computeTotp } from '../crypto/totp.js';
import { navigate } from '../lib/router.js';
import { TotpRing, copyText } from '../components/shared.js';
import { Empty, inputCls, ServiceBadge, btnPrimaryCompact, h1Cls } from '../components/ui/index.js';
import { FeatureGate, useFeature } from '../modules/featureGate.js';
function TotpTile({ account, copyEnabled }: { account: any; copyEnabled: boolean }) {
  const [, setTick] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  const p = account.payload;
  const result = computeTotp(p.totpSecret, p.account, p.service);
  return (
    <button type="button" disabled={!result}
      className="rounded-[12px] border border-hairline bg-surface p-4 shadow-[0_1px_2px_rgba(0,0,0,.04)] dark:shadow-none text-left transition hover:border-primary/40 hover:shadow-[0_2px_8px_rgba(0,0,0,0.05)] disabled:opacity-60"
      onClick={async () => {
        if (!result || !copyEnabled) return;
        if (await copyText(result.code, '验证码')) setDone(true); setTimeout(() => setDone(false), 1500);
      }}>
      <span className="mb-3 flex items-center gap-2.5">
        <ServiceBadge service={p.service} serviceKey={p.serviceKey} size={32} url={p.url} override={p.iconOverride} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{p.service}</span>
          <span className="mono block truncate text-xs text-sub">{p.account || p.username}</span>
        </span>
        {result && <TotpRing remaining={result.remaining} period={result.period} />}
      </span>
      {result
        ? <span className="mono block text-[28px] font-semibold leading-none tracking-[0.12em] tabular-nums">
            {result.code.slice(0, 3)} {result.code.slice(3)}
            {copyEnabled && (
            <span className={`ml-2 align-middle text-xs font-normal tracking-normal ${done ? 'text-ok-text' : 'text-sub'}`}>
              {done ? '已复制' : '点击复制'}</span>)}
          </span>
        : <span className="text-sm text-danger-text">2FA 密钥无效</span>}
    </button>
  );
}

export function TotpPage() {
  const totpFeature = useFeature('vault_totp');
  const accounts = useVault((s) => s.accounts);
  const [query, setQuery] = useState('');
  const list = accounts.filter((a) => !a.deletedAt && a.payload.totpSecret)
    .filter((a) => `${a.payload.service} ${a.payload.account}`.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => Number(!!b.payload.pinned) - Number(!!a.payload.pinned)
      || a.payload.service.localeCompare(b.payload.service));
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-5 pb-24 pt-6 md:px-8 md:py-8">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h1 className={`${h1Cls} mr-auto`}>验证码 2FA
            <span className="ml-2 text-sm font-normal tabular-nums text-sub">{list.length} 个账号</span></h1>
          <div className="relative w-full sm:w-64">
            <Search strokeWidth={1.75} size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sub" />
            <input className={`${inputCls} pl-8 pr-12 md:pr-10`} placeholder="搜索服务、账号…"
              value={query} onChange={(e) => setQuery(e.target.value)} />
            {query && <button type="button" aria-label="清空搜索" onClick={() => setQuery('')}
              className="absolute right-1 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-sub transition duration-150 hover:bg-muted hover:text-text md:min-h-8 md:min-w-8"><X strokeWidth={1.75} size={14} /></button>}
          </div>
        </div>
        {!totpFeature.enabled && totpFeature.display === 'lock' && (
          <div className="mb-4 overflow-hidden rounded-[12px] bg-surface fv-shadow-card">
            <FeatureGate feature="vault_totp" title="保险库动态码"><></></FeatureGate>
          </div>
        )}
        {list.length === 0
          ? <Empty icon={KeyRound} title="还没有绑定 2FA 的账号"
              description={totpFeature.enabled ? '填入 2FA 密钥后显示验证码' : '当前套餐未开通保险库动态码'}
              action={<button type="button" className={btnPrimaryCompact} onClick={() => navigate('/accounts')}>去账号池</button>} />
          : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((a) => <TotpTile key={a.id} account={a} copyEnabled={totpFeature.enabled} />)}
            </div>}
      </div>
    </div>
  );
}

