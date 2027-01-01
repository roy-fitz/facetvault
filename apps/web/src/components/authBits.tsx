// Shared auth/security form bits used by core pages and pro security
// components (kept core so pro chunks never import page modules).
import { useState } from 'react';
import { Eye, EyeOff, Check } from 'lucide-react';
import { inputCls } from './ui/primitives.js';
import { passwordStrength } from '../lib/password.js';

export function PasswordInput({ value, onChange, placeholder, autoComplete, autoFocus }: {
  value: string; onChange: (v: string) => void; placeholder?: string; autoComplete?: string; autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input className={`${inputCls} pr-12 md:pr-10`} type={show ? 'text' : 'password'} required value={value}
        placeholder={placeholder} autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} />
      <button type="button" onClick={() => setShow(!show)} aria-label="显隐密码"
        className="absolute right-1 top-1/2 grid min-h-11 min-w-11 -translate-y-1/2 place-items-center rounded-lg text-sub transition duration-150 hover:bg-muted hover:text-text md:min-h-8 md:min-w-8">
        {show ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}</button>
    </div>
  );
}
export function MasterStrength({ password }: { password: string }) {
  const st = passwordStrength(password);
  const filled = password ? st.score + 1 : 0;
  const colors = ['bg-danger', 'bg-warn', 'bg-ok', 'bg-ok'];
  const texts = ['text-danger-text', 'text-warn-text', 'text-ok-text', 'text-ok-text'];
  const missing = 10 - password.length;
  return (
    <div className="mt-2" aria-live="polite">
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-1" aria-label={password ? `主密码强度${st.label}` : '主密码强度'}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors duration-150 ${i < filled ? colors[st.score] : 'bg-muted dark:bg-white/[0.08]'}`} />
          ))}
        </div>
        {password && <span className={`text-xs font-medium ${texts[st.score]}`}>{st.label}</span>}
      </div>
      <p className="mt-1.5 flex items-center gap-1 text-xs tabular-nums text-sub">
        {missing > 0
          ? <>至少 10 位{password ? `，还差 ${missing} 位` : ''}</>
          : <><Check size={13} strokeWidth={2} className="text-ok-text" />长度已满足（{password.length} 位）</>}
      </p>
    </div>
  );
}

/** iOS/macOS-style toggle switch. */
export function ToggleSwitch({ checked, disabled, label, onChange }: {
  checked: boolean; disabled?: boolean; label: string; onChange: (v: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full transition duration-150 disabled:opacity-50 md:min-h-8 md:min-w-11">
      <span aria-hidden className={`relative block h-6 w-11 rounded-full transition-colors duration-150 ${checked ? 'bg-primary-solid' : 'bg-hover dark:bg-white/[0.16]'}`}>
        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-150 ${checked ? 'translate-x-5' : 'translate-x-0'}`} /></span>
    </button>
  );
}

