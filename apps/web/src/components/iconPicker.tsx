// Shared icon picker (account form + service-group editor):
// 自动 / 内置品牌库 / 图标(Lucide) / 自定义(上传本地图标 · 抓取域名).
import { useRef, useState, useSyncExternalStore } from 'react';
import { ImagePlus } from 'lucide-react';
import type { IconOverride } from '@facetvault/shared';
import { SERVICE_PRESETS } from '../lib/services.js';
import { fileToIconDataUrl, normalizeIconDomain, dataUrlBytes } from '../lib/iconImage.js';
import { useVault } from '../stores/vault.js';
import { siteIconsEnabled } from '../lib/webPrefs.js';
import { subscribePrivacyMode, privacyModeSnapshot } from '../lib/privacy.js';
import {
  ServiceBadge, ACCOUNT_ICON_NAMES, ACCOUNT_ICON_COLORS, inputCls, btnGhost,
} from './ui/index.js';

type Tab = 'auto' | 'preset' | 'lucide' | 'custom';
const tabOf = (v?: IconOverride | null): Tab =>
  v?.kind === 'preset' ? 'preset'
    : v?.kind === 'lucide' ? 'lucide'
      : v?.kind === 'custom' || v?.kind === 'domain' ? 'custom' : 'auto';

export function iconOverrideLabel(v?: IconOverride | null): string {
  switch (v?.kind) {
    case 'preset': return `内置品牌 · ${v.preset}`;
    case 'lucide': return '图标';
    case 'custom': return '自定义上传图标';
    case 'domain': return `域名图标 · ${v.domain}`;
    default: return '自动匹配';
  }
}

export function IconPicker({ value, onChange, service, serviceKey, url, autoHint }: {
  value?: IconOverride | null;
  onChange: (v: IconOverride) => void;
  service: string; serviceKey?: string; url?: string;
  autoHint?: string;
}) {
  const prefs = useVault((s) => s.prefs);
  const privacyOn = useSyncExternalStore(subscribePrivacyMode, privacyModeSnapshot);
  const iconsOn = siteIconsEnabled(prefs, privacyOn);
  const [tab, setTab] = useState<Tab>(() => tabOf(value));
  const [presetQuery, setPresetQuery] = useState('');
  const [domainInput, setDomainInput] = useState(value?.kind === 'domain' ? value.domain ?? '' : '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const domain = normalizeIconDomain(domainInput);

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setBusy(true); setMsg('正在本地处理图标…');
    try {
      const dataUrl = await fileToIconDataUrl(file);
      onChange({ kind: 'custom', dataUrl });
      setMsg(`已生成 ${(dataUrlBytes(dataUrl) / 1024).toFixed(1)}KB 图标，加密同步、无需外链`);
    } catch (e: any) {
      setMsg(e.message ?? '图标处理失败');
    } finally { setBusy(false); }
  };

  return (
    <div className="rounded-[12px] bg-canvas p-3 dark:bg-white/[0.04]">
      <div className="flex gap-1 rounded-full bg-hover/70 p-0.5 dark:bg-white/[0.06]" role="tablist" aria-label="图标来源">
        {([['auto', '自动'], ['preset', '内置品牌库'], ['lucide', '图标'], ['custom', '自定义']] as const)
          .map(([t, label]) => (
            <button type="button" key={t} role="tab" aria-selected={tab === t}
              className={`min-h-11 flex-1 rounded-full px-2 text-sm transition duration-150 active:scale-[0.98] md:min-h-8 ${tab === t ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]' : 'text-sub hover:text-text'}`}
              onClick={() => {
                setTab(t);
                if (t === 'auto') onChange({ kind: 'auto' });
              }}>{label}</button>
          ))}
      </div>
      {tab === 'auto' && (
        <p className="px-1 pb-1 pt-2.5 text-xs leading-relaxed text-sub">
          {autoHint ?? '自动匹配图标，失败用首字母。'}</p>
      )}
      {tab === 'preset' && (
        <div className="pt-2.5">
          <input className={inputCls} value={presetQuery} autoComplete="off"
            placeholder="搜索品牌…" aria-label="搜索内置品牌"
            onChange={(e) => setPresetQuery(e.target.value)} />
          <div className="mt-2 grid max-h-56 grid-cols-5 gap-1 overflow-y-auto sm:grid-cols-7">
            {SERVICE_PRESETS
              .filter((pr) => !presetQuery.trim()
                || `${pr.name} ${pr.aliases.join(' ')}`.toLowerCase()
                  .includes(presetQuery.trim().toLowerCase()))
              .map((pr) => {
                const active = value?.kind === 'preset' && value.preset === pr.name;
                return (
                  <button type="button" key={pr.name} title={pr.name} aria-pressed={active}
                    className={`flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 transition duration-150 active:scale-[0.98] hover:bg-muted ${active ? 'bg-primary/10 ring-1 ring-inset ring-primary/50' : ''}`}
                    onClick={() => onChange({ kind: 'preset', preset: pr.name })}>
                    <ServiceBadge service={pr.name} size={32} url={pr.url} inheritGroup={false} />
                    <span className="w-full truncate text-center text-xs leading-tight text-sub">{pr.name}</span>
                  </button>
                );
              })}
          </div>
        </div>
      )}
      {tab === 'lucide' && (
        <div className="pt-2.5">
          <div className="grid grid-cols-6 gap-1 sm:grid-cols-10">
            {ACCOUNT_ICON_NAMES.map((name) => {
              const active = value?.kind === 'lucide' && value.icon === name;
              return (
                <button type="button" key={name} title={name} aria-label={`图标 ${name}`}
                  aria-pressed={active}
                  className={`flex min-h-11 min-w-11 items-center justify-center rounded-lg transition duration-150 active:scale-[0.98] hover:bg-muted ${active ? 'bg-primary/10 ring-1 ring-inset ring-primary/50' : ''}`}
                  onClick={() => onChange({
                    kind: 'lucide', icon: name,
                    color: value?.kind === 'lucide'
                      ? value.color ?? ACCOUNT_ICON_COLORS[0] : ACCOUNT_ICON_COLORS[0],
                  })}>
                  <ServiceBadge service={service || '?'} size={32} inheritGroup={false}
                    override={{
                      kind: 'lucide', icon: name,
                      color: value?.kind === 'lucide' ? value.color : ACCOUNT_ICON_COLORS[0],
                    }} />
                </button>
              );
            })}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-1 px-0.5">
            <span className="text-xs text-sub">底色</span>
            {ACCOUNT_ICON_COLORS.map((c) => {
              const active = value?.kind === 'lucide'
                && (value.color ?? ACCOUNT_ICON_COLORS[0]) === c;
              return (
                <button type="button" key={c} aria-label={`底色 ${c}`} aria-pressed={active}
                  className="grid min-h-11 min-w-11 place-items-center rounded-full transition duration-150 active:scale-[0.98] md:min-h-8 md:min-w-8"
                  onClick={() => onChange({
                    kind: 'lucide',
                    icon: value?.kind === 'lucide'
                      ? value.icon ?? ACCOUNT_ICON_NAMES[0] : ACCOUNT_ICON_NAMES[0],
                    color: c,
                  })}>
                  <span aria-hidden className={`h-6 w-6 rounded-full transition ${active ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''}`}
                    style={{ background: c }} /></button>
              );
            })}
          </div>
        </div>
      )}
      {tab === 'custom' && (
        <div className="space-y-3 pt-2.5">
          <div className="flex items-center gap-3">
            <ServiceBadge service={service || '?'} serviceKey={serviceKey} size={44}
              url={url} override={value} inheritGroup={false} />
            <div className="min-w-0 flex-1">
              <button type="button" className={btnGhost} disabled={busy}
                onClick={() => fileRef.current?.click()}>
                <ImagePlus size={15} strokeWidth={1.75} />上传本地图标
              </button>
              <p className="mt-1 text-xs leading-relaxed text-sub">
                支持常见图片格式，自动缩放保存。</p>
              <input ref={fileRef} type="file" className="hidden" aria-hidden tabIndex={-1}
                accept=".png,.jpg,.jpeg,.webp,.svg,.ico,image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon"
                onChange={(e) => { void handleFile(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-sub mb-1" htmlFor="fv-icon-domain">
              或按域名抓取图标</label>
            <div className="flex items-center gap-2">
              <input id="fv-icon-domain" className={`${inputCls} mono min-w-0 flex-1`}
                value={domainInput} autoComplete="off" placeholder="example.com"
                onChange={(e) => setDomainInput(e.target.value)} />
              {domain && (
                <ServiceBadge service={service || '?'} size={36} inheritGroup={false}
                  override={{ kind: 'domain', domain }} />
              )}
              <button type="button" className={btnGhost} disabled={!domain}
                onClick={() => { onChange({ kind: 'domain', domain }); setMsg(`将按当前图标源抓取 ${domain} 的图标`); }}>
                使用此域名
              </button>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-sub">
              适合别名 / 内网服务指定官网图标。
              {!iconsOn
                ? (privacyOn
                  ? '防窥模式开启时不加载网站图标，将用首字母。'
                  : '未开启加载网站图标，将用首字母。')
                : '自动获取，失败用首字母。'}</p>
          </div>
          {msg && <p className="text-xs text-sub" role="status">{msg}</p>}
        </div>
      )}
    </div>
  );
}
