// Global user identity display: avatar (custom image / preset color /
// default initial) + username field with debounced availability check.
// Lightweight (no store) so Auth first screen can import it.
import { useEffect, useRef, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { validateUsername, AVATAR_PRESET_COLORS, RESERVED_USERNAMES, USERNAME_RE } from '@facetvault/shared';
import { api } from '../lib/api.js';
import { Field, inputCls } from './ui/primitives.js';
import { useFeatureEnabled } from '../modules/featureGate.js';

export { AVATAR_PRESET_COLORS };

export interface AvatarUser {
  email?: string | null; username?: string | null; avatar?: string | null;
}

/** Readable letter color on a preset background (light colors get dark text). */
function letterColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.35 ? '#1d1d1f' : '#ffffff';
}

export function UserAvatar({ user, size = 36 }: { user: AvatarUser; size?: number }) {
  // custom_avatar off: an uploaded image falls back to initial/preset
  // (the stored image is kept, just not shown).
  const avatarEnabled = useFeatureEnabled('custom_avatar');
  const name = user.username || user.email || '?';
  const initial = name.trim().slice(0, 1).toUpperCase() || '?';
  const avatar = avatarEnabled || !(user.avatar ?? '').startsWith('data:image/')
    ? (user.avatar ?? null) : null;
  const base = 'shrink-0 select-none overflow-hidden rounded-full ring-1 ring-black/[0.06] dark:ring-white/[0.1]';
  if (avatar && avatar.startsWith('data:image/')) {
    return <img src={avatar} alt="" width={size} height={size}
      className={`${base} object-cover`} style={{ width: size, height: size }} />;
  }
  const preset = avatar?.startsWith('preset:') ? avatar.slice(7) : null;
  return (
    <span aria-hidden className={`${base} flex items-center justify-center font-semibold`}
      style={{
        width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.42)),
        ...(preset
          ? { background: preset, color: letterColor(preset) }
          : { background: 'color-mix(in srgb, var(--primary) 12%, transparent)', color: 'var(--primary)' }),
      }}>{initial}</span>
  );
}

export type UsernameState = 'idle' | 'checking' | 'available' | 'taken' | 'invalid';

/** Username input with 400ms debounced server availability check.
 *  `current` = own existing ID (reads available, no conflict nag). */
export function UsernameField({ value, onChange, current, onState, autoFocus, allowReserved }: {
  value: string; onChange: (v: string) => void; current?: string | null;
  onState?: (s: UsernameState) => void; autoFocus?: boolean;
  /** Bootstrap admin may claim a reserved ID (empty DB, server-enforced). */
  allowReserved?: boolean;
}) {
  const [state, setState] = useState<UsernameState>('idle');
  const [reason, setReason] = useState('');
  const seq = useRef(0);
  const set = (s: UsernameState, r = '') => { setState(s); setReason(r); onState?.(s); };
  useEffect(() => {
    const v = value.trim();
    if (!v) { set('idle'); return; }
    if (current && v.toLowerCase() === current.toLowerCase()) { set('available'); return; }
    const local = validateUsername(v, true); // reserved decided by server (taken wins)
    if (!local.ok) { set('invalid', local.reason); return; }
    if (allowReserved && RESERVED_USERNAMES.includes(v.toLowerCase())
      && USERNAME_RE.test(v)) { set('available'); return; }
    set('checking');
    const my = ++seq.current;
    const t = setTimeout(() => {
      api(`/auth/check-username?username=${encodeURIComponent(v)}`)
        .then((d: any) => {
          if (seq.current !== my) return;
          if (d.available) set('available');
          else set('taken', d.reason ?? '该用户 ID 已被占用，请更换其他 ID');
        })
        .catch(() => { if (seq.current === my) set('idle'); });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, current]);
  return (
    <div>
      <Field label="用户 ID">
        <div className="relative">
          <input className={`${inputCls} mono pr-12 md:pr-10`} value={value} required
            autoFocus={autoFocus} autoComplete="off" autoCapitalize="off" spellCheck={false}
            placeholder="3–24 位字母、数字、下划线或连字符"
            aria-invalid={state === 'taken' || state === 'invalid' || undefined}
            onChange={(e) => onChange(e.target.value)} />
          <span className="absolute right-3 top-1/2 -translate-y-1/2" aria-hidden>
            {state === 'checking' && <Loader2 size={16} strokeWidth={1.75} className="animate-spin text-sub" />}
            {state === 'available' && <Check size={16} strokeWidth={2} className="text-ok-text" />}
          </span>
        </div>
      </Field>
      <p className="mt-1.5 min-h-[18px] text-xs" aria-live="polite">
        {state === 'available' && !(current && value.trim().toLowerCase() === current.toLowerCase())
          && <span className="text-ok-text">该用户 ID 可用</span>}
        {(state === 'taken' || state === 'invalid')
          && <span className="text-danger-text" role="alert">{reason}</span>}
        {state === 'idle' && <span className="text-sub">站内展示的唯一 ID，登录仍用邮箱，之后可修改</span>}
      </p>
    </div>
  );
}

/** Center-crop to 160x160 and compress to WebP/JPEG targeting <=32KB.
 *  Returns a data URL (server cap is 65536 chars). */
export async function compressAvatarImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法读取该图片，请换一张 JPG/PNG/WebP'));
      el.src = url;
    });
    const size = 160;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前浏览器不支持图片处理');
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2,
      side, side, 0, 0, size, size);
    for (const [type, quality] of [['image/webp', 0.82], ['image/webp', 0.65],
      ['image/jpeg', 0.8], ['image/jpeg', 0.6]] as const) {
      const out = canvas.toDataURL(type, quality);
      if (out.startsWith(`data:${type}`) && out.length <= 44000) return out;
      if (type === 'image/jpeg' && quality === 0.6) return out;
    }
    return canvas.toDataURL('image/jpeg', 0.6);
  } finally { URL.revokeObjectURL(url); }
}
