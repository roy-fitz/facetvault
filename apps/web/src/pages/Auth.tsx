import { Suspense, useEffect, useRef, useState } from 'react';
import { ShieldCheck, Sun, Moon, Check, MailCheck, ChevronDown } from 'lucide-react';
import { api, setAccessToken, ApiError } from '../lib/api.js';
import * as idb from '../db/idb.js';
import { deriveKeys, generateDek, wrapDek, unwrapDek, randomSaltB64 } from '../crypto/index.js';
import { useVault } from '../stores/vault.js';
import { loadTurnstile } from '../lib/turnstile.js';
import { LoginChallengeStep, AltResetEntry, AltResetForm,
  QuickUnlock } from '../lib/editionRegistry.js';
import { Field, inputCls, btnPrimary, AsyncButton, cardCls } from '../components/ui/primitives.js';
import { loadLastEmail, storeLastEmail } from '../lib/localPrefs.js';
import { normalizeDomains, domainBlocked, parseEmailPrefixInput } from '../lib/authForm.js';
import { UserAvatar, UsernameField, type UsernameState } from '../components/userAvatar.js';
import { useDismissableLayer } from '../components/dismiss.js';
import { PasswordInput, MasterStrength } from '../components/authBits.js';
import { maybeRecreatePersist, persistGranted } from '../lib/sessionPersist.js';

declare global { interface Window { turnstile?: any } }

export function Turnstile({ siteKey, onToken }: { siteKey: string | null; onToken: (t: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const tokenRef = useRef(onToken);
  tokenRef.current = onToken;
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [detail, setDetail] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    let widgetId: string | undefined;
    const fail = (d: string) => {
      console.error('[Turnstile]', d);
      if (!cancelled) { setDetail(d); setState('error'); }
    };
    setState('loading'); setDetail('');
    loadTurnstile({ retry: attempt > 0 }).then((ts) => {
      if (cancelled || !ref.current) return;
      try {
        widgetId = ts.render(ref.current, {
          sitekey: siteKey,
          // Turnstile 默认自动重试：error 后仍可能成功，成功必须清掉失败态，
          // 否则失败提示残留、看起来像一直加载失败。
          callback: (t: string) => { tokenRef.current(t); if (!cancelled) { setDetail(''); setState('ready'); } },
          'expired-callback': () => { tokenRef.current(''); try { ts.reset(widgetId); } catch {} },
          'error-callback': (code: unknown) => { tokenRef.current(''); fail(`代码 ${code ?? 'unknown'}`); },
          'timeout-callback': () => { tokenRef.current(''); fail('timeout-callback'); },
        });
        if (!cancelled) setState((s) => (s === 'error' ? s : 'ready'));
      } catch (e: any) { fail(`render: ${e?.message ?? String(e)}`); }
    }).catch((e: any) => fail(`load: ${e?.message ?? String(e)}`));
    return () => {
      cancelled = true;
      if (widgetId !== undefined) { try { window.turnstile?.remove(widgetId); } catch {} }
      tokenRef.current('');
    };
  }, [siteKey, attempt]);
  if (!siteKey) return null;
  return (
    <div className="relative flex min-h-[65px] flex-col items-center justify-center gap-1">
      <div ref={ref} />
      {state === 'loading' && <p className="absolute text-xs text-sub">人机验证加载中…</p>}
      {state === 'error' && (
        <p className="text-center text-xs leading-relaxed text-sub">人机验证加载失败，当前网络或代理节点可能被 Cloudflare 拦截，请切换节点或将 challenges.cloudflare.com 设为直连后重试
          <button type="button" className="fv-textbtn ml-1 inline-flex min-h-11 items-center px-1 font-medium text-primary transition duration-150 md:min-h-8" onClick={() => setAttempt((a) => a + 1)}>点此重试</button>
          {detail && <span className="mt-0.5 block text-xs text-sub">（{detail}）</span>}
        </p>
      )}
    </div>
  );
}

export function ThemeToggle({ theme, onToggleTheme }: { theme?: string; onToggleTheme?: () => void }) {
  if (!onToggleTheme) return null;
  return <button type="button" onClick={onToggleTheme} aria-label="切换主题" title="切换主题"
    className="absolute right-4 top-[calc(1rem+env(safe-area-inset-top))] grid min-h-11 min-w-11 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text md:min-h-8 md:min-w-8">
    {theme === 'dark' ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}</button>;
}
export function BrandBadge({ size = 48 }: { size?: number }) {
  return <div className="mx-auto flex items-center justify-center overflow-hidden"
    style={{ width: size, height: size, borderRadius: '28%' }}><img src="/icon.svg" alt="" style={{ width: size, height: size }} /></div>;
}
async function finishLogin(data: any, kek: CryptoKey) {
  // Remember only the email for prefill next time — never any password.
  if (data.user?.email) storeLastEmail(data.user.email);
  setAccessToken(data.accessToken);
  const dek = await unwrapDek(data.encryptedDek, data.dekIv, kek);
  await maybeRecreatePersist({ userId: data.user.id, kek,
    wrappedDek: { encryptedDek: data.encryptedDek, dekIv: data.dekIv },
    granted: persistGranted(data.user) });
  await useVault.getState().setSession(data.user, dek, { encryptedDek: data.encryptedDek, dekIv: data.dekIv });
}

function AuthSegmented({ mode, onChange }: { mode: 'login' | 'register'; onChange: (m: 'login' | 'register') => void }) {
  return (
    <div className="flex gap-1 rounded-full bg-muted p-0.5 dark:bg-white/[0.04]" role="radiogroup" aria-label="登录或注册">
      {([['login', '登录'], ['register', '注册']] as const).map(([v, label]) => (
        <button type="button" key={v} role="radio" aria-checked={mode === v} onClick={() => onChange(v)}
          className={`min-h-11 flex-1 rounded-full px-3 text-sm transition duration-150 active:scale-[0.98] md:min-h-9 ${
            mode === v ? 'bg-surface font-medium shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-white/[0.1]' : 'text-sub hover:text-text'}`}>{label}</button>
      ))}
    </div>
  );
}

/** Whitelist email combo: prefix input + @ + Apple suffix dropdown in
 *  one rounded control sharing a focus ring. Single domain = static. */
function EmailDomainCombo({ local, domain, domains, onLocal, onDomain }: {
  local: string; domain: string; domains: string[];
  onLocal: (v: string) => void; onDomain: (d: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useDismissableLayer(open, () => setOpen(false), [rootRef]);
  return (
    <div ref={rootRef}
      className="relative flex min-h-11 items-stretch rounded-[10px] bg-hover/60 transition duration-150 focus-within:ring-2 focus-within:ring-primary/50 md:min-h-9 dark:bg-white/[0.06]">
      <input className="fv-bare-input min-w-0 flex-1 border-0 bg-transparent px-3 text-base text-text shadow-none outline-none placeholder:text-faint focus:outline-none focus:shadow-none sm:text-sm"
        value={local} required autoComplete="off" autoCapitalize="off" spellCheck={false}
        placeholder="邮箱前缀" aria-label="邮箱前缀"
        onChange={(e) => onLocal(e.target.value)} />
      <span aria-hidden className="flex items-center text-sub">@</span>
      {domains.length === 1 ? (
        <span className="flex items-center px-3 text-base text-sub sm:text-sm">{domains[0]}</span>
      ) : (
        <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label="邮箱后缀"
          className="flex min-h-11 shrink-0 items-center gap-1 rounded-r-[10px] px-3 text-base text-text transition duration-150 hover:bg-hover active:scale-[0.98] md:min-h-9 sm:text-sm dark:hover:bg-white/[0.08]"
          onClick={() => setOpen(!open)}>
          {domain}
          <ChevronDown size={15} strokeWidth={1.75} aria-hidden
            className={`text-sub transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      )}
      {open && domains.length > 1 && (
        <div role="listbox" aria-label="邮箱后缀"
          className="fv-pop fv-shadow-modal absolute right-0 top-[calc(100%+6px)] z-30 min-w-[180px] rounded-[14px] border border-hairline bg-surface p-1.5">
          {domains.map((d) => (
            <button type="button" key={d} role="option" aria-selected={d === domain}
              className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition duration-150 md:min-h-8 ${d === domain ? 'bg-muted dark:bg-white/[0.08]' : 'hover:bg-muted/60'}`}
              onClick={() => { onDomain(d); setOpen(false); }}>
              <span className="min-w-0 flex-1 truncate">@{d}</span>
              {d === domain && <Check size={15} strokeWidth={1.75} className="shrink-0 text-primary" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AuthPage({ theme, onToggleTheme }: { theme?: string; onToggleTheme?: () => void } = {}) {
  const params = new URLSearchParams(location.search);
  // Invite/activation flows exist only in pro; folding these to empty in
  // other editions also drops their copy from those bundles.
  const inviteToken = __FV_EDITION__ === 'pro' ? params.get('token') ?? '' : '';
  const inviteCodeParam = __FV_EDITION__ === 'pro'
    ? params.get('inviteCode') ?? params.get('code') ?? '' : '';
  const isActivate = __FV_EDITION__ === 'pro' && location.pathname.includes('activate');
  const [config, setConfig] = useState<any>(null);
  const [mode, setMode] = useState<'login' | 'register' | 'activate' | 'bootstrap' | 'setup'>(
    isActivate ? 'activate' : inviteToken ? 'register' : 'login');
  const [rememberedEmail] = useState(() => loadLastEmail());
  const [email, setEmail] = useState(() => loadLastEmail());
  const [inviteInfo, setInviteInfo] = useState<any>(null);
  const [inviteInvalid, setInviteInvalid] = useState(false);
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [inviteCode, setInviteCode] = useState(inviteCodeParam);
  const [username, setUsername] = useState('');
  const [usernameState, setUsernameState] = useState<UsernameState>('idle');
  const [emailDomainSel, setEmailDomainSel] = useState('');
  const [foreignDomain, setForeignDomain] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Pro-only login challenge / alternate reset (editionRegistry; both
  // stay null/false in demo/community where the components are null).
  const [challenge, setChallenge] = useState<{ data: any; kek: CryptoKey } | null>(null);
  const [altReset, setAltReset] = useState(false);

  useEffect(() => {
    api('/auth/config').then((c) => {
      setConfig(c);
      const doms = normalizeDomains(c.allowedEmailDomains);
      if (doms.length) setEmailDomainSel((prev) => prev || doms[0]);
      if (c.needsBootstrap) setMode(__FV_EDITION__ === 'community' ? 'setup' : 'bootstrap');
      else if (inviteCodeParam && !inviteToken && !isActivate && c.registrationMode === 'invite_code') {
        setMode('register');
        if (!inviteInfo?.targetEmail) setEmail('');
      }
    }).catch((e) => setError(`无法连接服务器：${e.message}`));
    if (__FV_EDITION__ === 'pro' && inviteToken) {
      api(`/auth/invite-info?token=${encodeURIComponent(inviteToken)}`).then((info) => {
        if (!info.valid) setInviteInvalid(true);
        else {
          setInviteInfo(info);
          if (info.targetEmail) setEmail(info.targetEmail);
        }
      }).catch((e) => setError(`无法验证邀请链接：${e.message}`));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const allowedDomains = normalizeDomains(config?.allowedEmailDomains);
  const emailDomainBlocked = mode === 'register' && domainBlocked(email, allowedDomains);
  const lockedEmail = !!inviteInfo?.targetEmail;
  const useCombo = (mode === 'register' || mode === 'bootstrap' || mode === 'setup')
    && allowedDomains.length > 0 && !lockedEmail;
  const comboDomain = allowedDomains.includes(emailDomainSel)
    ? emailDomainSel : allowedDomains[0] ?? '';
  const comboLocal = email.includes('@') ? email.slice(0, email.indexOf('@')) : email;
  const onComboLocal = (raw: string) => {
    const parsed = parseEmailPrefixInput(raw, allowedDomains);
    setForeignDomain(parsed.foreignDomain);
    const dom = parsed.domain ?? comboDomain;
    if (parsed.domain) setEmailDomainSel(parsed.domain);
    setEmail(parsed.local ? `${parsed.local}@${dom}` : '');
  };
  const onComboDomain = (d: string) => {
    setEmailDomainSel(d); setForeignDomain(false);
    setEmail(comboLocal ? `${comboLocal}@${d}` : '');
  };

  function switchMode(next: 'login' | 'register') {
    if (next === mode) return;
    setError(''); setPassword(''); setPassword2('');
    if (next === 'register') { if (!lockedEmail) setEmail(''); }
    else if (!lockedEmail) setEmail(rememberedEmail);
    setMode(next);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (emailDomainBlocked) { setError('该邮箱后缀不在允许注册的范围内'); return; }
    if (mode !== 'login' && usernameState === 'taken') {
      setError('该用户 ID 已被占用，请更换其他 ID'); return; }
    setError(''); setBusy(true);
    try {
      if (mode === 'login') {
        const kp = await api(`/auth/kdf-params?email=${encodeURIComponent(email)}`);
        const { kek, authHash } = await deriveKeys(email, password, kp.kdfSalt, kp.kdfIterations);
        const data = await api('/auth/login', { method: 'POST', body: { email, authHash, ...(config?.turnstileEnabled ? { turnstileToken } : {}) } });
        if (data.loginChallenge && LoginChallengeStep) setChallenge({ data, kek });
        else await finishLogin(data, kek);
      } else {
        if (password.length < 10) throw new Error('主密码至少 10 位，建议使用长口令短语');
        if (password !== password2) throw new Error('两次输入的主密码不一致');
        const kdfSalt = randomSaltB64();
        const { kek, authHash } = await deriveKeys(email, password, kdfSalt, 600000);
        const dek = await generateDek();
        const { encryptedDek, dekIv } = await wrapDek(dek, kek);
        const base = { username: username.trim(), authHash, kdfSalt, kdfIterations: 600000, encryptedDek, dekIv };
        let data: any;
        if (mode === 'setup')
          data = await api('/auth/setup', { method: 'POST',
            body: { email, ...base, ...(config?.turnstileEnabled ? { turnstileToken } : {}) } });
        else if (mode === 'bootstrap')
          data = await api('/auth/bootstrap', { method: 'POST', body: { email, ...base } });
        else if (mode === 'activate')
          data = await api('/auth/activate', { method: 'POST', body: { token: inviteToken, ...base, ...(config?.turnstileEnabled ? { turnstileToken } : {}) } });
        else
          data = await api('/auth/register', { method: 'POST',
            body: { email, ...base, ...(config?.turnstileEnabled ? { turnstileToken } : {}), inviteCode: inviteCode || undefined, inviteToken: inviteToken || undefined } });
        if (data.user?.email) storeLastEmail(data.user.email);
        setAccessToken(data.accessToken);
        await useVault.getState().setSession(data.user, dek, { encryptedDek, dekIv });
        history.replaceState(null, '', '/');
      }
    } catch (err: any) { setError(err.message); }
    finally { setBusy(false); }
  }
  const titles: Record<string, string> = {
    login: '登录 FacetVault',
    register: __FV_EDITION__ === 'pro' ? '注册账号' : '登录 FacetVault',
    activate: __FV_EDITION__ === 'pro' ? '激活账号并设定主密码' : '登录 FacetVault',
    bootstrap: __FV_EDITION__ === 'pro' ? '初始化超级管理员' : '初始化 FacetVault',
    setup: '初始化你的 FacetVault',
  };
  const showSegmented = __FV_EDITION__ === 'pro' && !!config && !config.needsBootstrap && !inviteToken && !isActivate
    && (config.registrationMode === 'open' || config.registrationMode === 'invite_code')
    && (mode === 'login' || mode === 'register');
  const backToLogin = () => {
    setInviteInvalid(false); setInviteInfo(null); setError('');
    setPassword(''); setPassword2(''); setEmail(rememberedEmail); setMode('login');
    history.replaceState(null, '', '/');
  };
  return (
    <div className="relative min-h-screen flex items-center justify-center p-4">
      <ThemeToggle theme={theme} onToggleTheme={onToggleTheme} />
      <div className="w-full max-w-md">
        <div className="text-center mb-6">
          <BrandBadge size={56} />
          <h1 className="mt-3 font-display text-[22px] font-semibold leading-[1.15] tracking-[-0.022em]">FacetVault <span className="text-sub font-medium">棱镜库</span></h1>
          <p className="text-sm text-sub mt-1 flex items-center justify-center gap-1">
            <ShieldCheck strokeWidth={1.75} size={14} />零知识加密</p>
        </div>
        <div className={`${cardCls} p-6`}>
          {__FV_EDITION__ === 'pro' && inviteInvalid ? (
            <div className="space-y-4 text-center">
              <MailCheck size={28} strokeWidth={1.75} className="mx-auto text-sub" />
              <div>
                <h2 className="text-[15px] font-semibold tracking-[-0.01em]">链接已失效或已被使用</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-sub">链接可能已过期，请联系管理员。</p>
              </div>
              <button type="button" className={`${btnPrimary} w-full`} onClick={backToLogin}>返回登录</button>
            </div>
          ) : altReset && AltResetForm ? (
            <Suspense fallback={null}>
              <AltResetForm initialEmail={email}
                onDone={(msg) => { setAltReset(false); setPassword(''); setPassword2('');
                  setMode('login'); setError(msg); }}
                onCancel={() => { setAltReset(false); setError('');
                  setPassword(''); setPassword2(''); }} />
            </Suspense>
          ) : challenge && LoginChallengeStep ? (
            <Suspense fallback={null}>
              <LoginChallengeStep data={challenge.data} kek={challenge.kek}
                onDone={finishLogin}
                onCancel={() => { setChallenge(null); setPassword(''); setError(''); }} />
            </Suspense>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              {showSegmented && <AuthSegmented mode={mode as 'login' | 'register'} onChange={switchMode} />}
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{titles[mode]}</h2>
              {__FV_EDITION__ === 'pro' && inviteInfo?.valid && (
                <div className="flex items-start gap-2.5 rounded-[12px] bg-primary/[0.08] px-3.5 py-3 text-sm leading-relaxed dark:bg-primary/[0.12]" role="status">
                  <MailCheck size={17} strokeWidth={1.75} className="mt-0.5 shrink-0 text-primary" />
                  <span>
                    {inviteInfo.type === 'admin_activation' ? '欢迎激活账号' : '受邀注册，欢迎加入'}
                    {inviteInfo.grantPlanName && <> · 注册即享 <span className="font-medium">{inviteInfo.grantPlanName}</span> 套餐 {inviteInfo.grantDays ? `${inviteInfo.grantDays} 天` : '永久'}</>}
                  </span>
                </div>
              )}
              {__FV_EDITION__ === 'pro' && mode === 'bootstrap' && <p className="text-sm text-sub">设定管理员邮箱与主密码。</p>}
              {mode === 'setup' && <p className="text-sm text-sub">设定邮箱与主密码，创建本地账号。</p>}
              <div>
                {useCombo ? (
                  <>
                    <span className="mb-1.5 block text-xs font-medium text-sub">邮箱</span>
                    <EmailDomainCombo local={comboLocal} domain={comboDomain}
                      domains={allowedDomains} onLocal={onComboLocal} onDomain={onComboDomain} />
                    {foreignDomain && (
                      <p className="mt-1.5 text-xs text-danger-text" role="alert">
                        该邮箱后缀不在允许列表中，请从右侧选择</p>
                    )}
                  </>
                ) : (
                  <Field label="邮箱"><input className={inputCls} type="email" required autoFocus={!email} value={email}
                    onChange={(e) => setEmail(e.target.value)} disabled={lockedEmail || (mode === 'activate' && !!email)}
                    autoComplete="email" /></Field>
                )}
                {lockedEmail && <p className="mt-1.5 flex items-center gap-1 text-xs text-sub"><Check size={13} strokeWidth={2} className="text-ok-text" />已绑定受邀邮箱</p>}
              </div>
              {mode !== 'login' && (
                <UsernameField value={username} onChange={setUsername} onState={setUsernameState}
                  allowReserved={mode === 'bootstrap' || mode === 'setup'} />
              )}
              <div>
                <Field label="主密码"><PasswordInput value={password} onChange={setPassword} placeholder="输入主密码"
                  autoFocus={mode === 'login' && !!email}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></Field>
                {mode !== 'login' && <MasterStrength password={password} />}
              </div>
              {mode !== 'login' && (
                <>
                  <div>
                    <Field label="确认主密码"><PasswordInput value={password2} onChange={setPassword2} placeholder="再次输入主密码" autoComplete="new-password" /></Field>
                    {password2 && (password2 === password
                      ? <p className="mt-1.5 flex items-center justify-end gap-1 text-xs text-ok-text"><Check size={13} strokeWidth={2} />两次输入一致</p>
                      : <p className="mt-1.5 text-right text-xs text-danger-text" role="alert">两次输入的主密码不一致</p>)}
                  </div>
                  <p className="text-xs text-warn-text">
                    忘记主密码将无法找回数据，请保管好备份。</p>
                </>
              )}
              {__FV_EDITION__ === 'pro' && mode === 'register' && !inviteToken && config?.registrationMode === 'invite_code' && (
                <div>
                  <Field label="邀请码"><input className={inputCls} value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} autoComplete="off" /></Field>
                  {inviteCodeParam && inviteCode === inviteCodeParam && (
                    <p className="mt-1.5 flex items-center gap-1 text-xs text-ok-text"><Check size={13} strokeWidth={2} />已自动填入邀请码</p>
                  )}
                </div>
              )}
              {config?.turnstileEnabled && <Turnstile siteKey={config?.turnstileSiteKey} onToken={setTurnstileToken} />}
              {error && <p className="text-sm text-danger-text">{error}</p>}
              <AsyncButton type="submit" className={`${btnPrimary} w-full`} busy={busy} disabled={emailDomainBlocked || (mode !== 'login' && (usernameState === 'taken' || usernameState === 'invalid' || !username.trim()))} busyLabel="派生密钥中（约 1 秒）…">
                {titles[mode]}</AsyncButton>
              {mode === 'login' && AltResetEntry && (
                <Suspense fallback={null}>
                  <AltResetEntry onClick={() => { setAltReset(true);
                    setError(''); setPassword(''); setPassword2(''); }} />
                </Suspense>
              )}
              {config && !config.needsBootstrap && mode !== 'activate' && !showSegmented && (
                <div className="text-center text-sm text-sub">
                  {__FV_EDITION__ === 'community'
                    ? '社区版为单用户部署，请使用初始化时设定的账号登录'
                    : __FV_EDITION__ === 'pro' && config.registrationMode === 'invite_link' && !inviteToken
                    ? '本站仅限受邀注册，请通过邀请链接加入'
                    : __FV_EDITION__ === 'pro' && config.registrationMode === 'closed'
                      ? '注册已关闭，请联系管理员开通'
                      : mode === 'register' && inviteToken
                        ? <button type="button" className="fv-textbtn inline-flex min-h-11 items-center px-2 font-medium text-primary transition duration-150 md:min-h-8" onClick={backToLogin}>已有账号？登录</button>
                        : null}
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function LockPage({ theme, onToggleTheme }: { theme?: string; onToggleTheme?: () => void } = {}) {
  const user = useVault((s) => s.user);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Device quick-unlock enrolled + granted: it takes the primary slot and the
  // password form collapses behind a switch link.
  const [bioAvailable, setBioAvailable] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  if (!user) return null;
  return (
    <div className="relative min-h-screen flex items-center justify-center p-4">
      <ThemeToggle theme={theme} onToggleTheme={onToggleTheme} />
      <div className="w-full max-w-sm">
      <div className={`${cardCls} p-6`}>
        <div className="text-center mb-5">
          <div className="flex justify-center"><UserAvatar user={user} size={64} /></div>
          <h1 className="mt-3 font-display text-[22px] font-semibold leading-[1.15] tracking-[-0.022em]">密码库已锁定</h1>
          <p className="mt-1 text-sm font-medium">{user.username || user.email}</p>
          {user.username && <p className="mt-0.5 text-xs text-sub">{user.email}</p>}
        </div>
        {QuickUnlock && (
          <Suspense fallback={null}>
            <QuickUnlock user={user} onError={setError}
              onAvailable={setBioAvailable} />
          </Suspense>
        )}
        {bioAvailable && !showPassword ? (
          <button type="button"
            className="fv-textbtn min-h-11 w-full text-sm font-medium text-primary transition duration-150 md:min-h-8"
            onClick={() => setShowPassword(true)}>使用主密码解锁</button>
        ) : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setError('');
          try {
            const kp = await api(`/auth/kdf-params?email=${encodeURIComponent(user.email)}`);
            const { kek } = await deriveKeys(user.email, password, kp.kdfSalt, kp.kdfIterations);
            const data = await api('/auth/refresh', { method: 'POST', body: {} });
            setAccessToken(data.accessToken);
            const dek = await unwrapDek(data.encryptedDek, data.dekIv, kek);
            storeLastEmail(user.email);
            await maybeRecreatePersist({ userId: data.user.id, kek,
              wrappedDek: { encryptedDek: data.encryptedDek, dekIv: data.dekIv },
              granted: persistGranted(data.user) });
            await idb.idbPutMeta(user.id, { kdfSalt: kp.kdfSalt, kdfIterations: kp.kdfIterations }).catch(() => {});
            await useVault.getState().setSession(data.user, dek, { encryptedDek: data.encryptedDek, dekIv: data.dekIv });
          } catch (err: any) {
            // Offline unlock: derive KEK locally from cached KDF params and
            // unwrap the cached wrapped DEK (AES-GCM tag = password check).
            // A 401 from the server means the session was revoked: no fallback.
            if (err instanceof ApiError) { setError('主密码不正确或会话已过期，请重新登录'); }
            else {
              try {
                const meta = await idb.idbGetMeta(user.id);
                if (!meta?.wrappedDek || !meta.kdfSalt) throw new Error('no-cache');
                const { kek } = await deriveKeys(user.email, password, meta.kdfSalt, meta.kdfIterations ?? 600000);
                const dek = await unwrapDek(meta.wrappedDek.encryptedDek, meta.wrappedDek.dekIv, kek);
                await useVault.getState().loadFromCache(meta.user ?? user, dek);
              } catch { setError('主密码不正确，或本机暂无离线缓存'); }
            }
          }
          finally { setBusy(false); }
        }}>
          <Field label="主密码"><PasswordInput value={password} onChange={setPassword} placeholder="输入主密码解锁" autoFocus autoComplete="current-password" /></Field>
          {error && <p className="text-sm text-danger-text">{error}</p>}
          <AsyncButton type="submit" className={`${btnPrimary} w-full`} busy={busy} busyLabel="解锁中…">解锁</AsyncButton>
        </form>
        )}
      </div>
      <div className="mt-4 text-center">
        <AsyncButton className="fv-textbtn inline-flex min-h-11 items-center px-3 text-sm font-medium text-sub transition duration-150 hover:text-text disabled:opacity-50 md:min-h-8" disabled={busy}
          onClick={() => useVault.getState().logout()}>退出登录</AsyncButton>
      </div>
      </div>
    </div>
  );
}
