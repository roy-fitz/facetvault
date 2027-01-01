// Personal profile editor: avatar (upload-crop-compress / preset color /
// default) + username change with live availability check.
import { useEffect, useRef, useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { useVault } from '../stores/vault.js';
import { api } from '../lib/api.js';
import { toast } from '../lib/toast.js';
import { Modal, btnPrimary, btnGhost, AsyncButton } from './ui/index.js';
import {
  UserAvatar, UsernameField, compressAvatarImage,
  AVATAR_PRESET_COLORS, type UsernameState,
} from './userAvatar.js';
import { GatedButton } from './shared.js';

export function ProfileModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const user = useVault((s) => s.user);
  const [username, setUsername] = useState('');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [nameState, setNameState] = useState<UsernameState>('idle');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open && user) {
      setUsername(user.username ?? '');
      setAvatar(user.avatar ?? null);
      setError('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!user) return null;
  const dirty = username.trim() !== (user.username ?? '') || avatar !== (user.avatar ?? null);
  const save = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const data = await api('/auth/profile', { method: 'PATCH',
        body: { ...(username.trim() ? { username: username.trim() } : {}), avatar } });
      useVault.setState({ user: { ...useVault.getState().user, ...data.user } });
      toast('个人资料已更新');
      onClose();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const canSave = dirty && nameState !== 'taken' && nameState !== 'invalid' && nameState !== 'checking';
  return (
    <Modal open={open} onClose={onClose} title="个人资料" dirty={dirty}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (canSave) void save(); }}>
        <div className="flex flex-col items-center gap-3">
          <UserAvatar user={{ email: user.email, username: username || user.username, avatar }} size={72} />
          <div className="flex flex-wrap justify-center gap-2">
            <GatedButton feature="custom_avatar" label="上传图片" className={btnGhost}>
              <button type="button" className={btnGhost} onClick={() => fileRef.current?.click()}>
                <ImagePlus size={15} strokeWidth={1.75} />上传图片</button>
            </GatedButton>
            <button type="button" className={btnGhost} disabled={avatar === null}
              onClick={() => setAvatar(null)}>恢复默认</button>
          </div>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
            aria-label="上传头像图片"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try { setAvatar(await compressAvatarImage(file)); setError(''); }
              catch (err: any) { setError(err.message); }
            }} />
          <div>
            <span className="mb-1.5 block text-center text-xs font-medium text-sub">预设底色</span>
            <div className="flex flex-wrap justify-center gap-1">
              {AVATAR_PRESET_COLORS.map((c) => (
                <button type="button" key={c} aria-label={`预设色 ${c}`}
                  aria-pressed={avatar === `preset:${c}`}
                  className="grid min-h-11 min-w-11 place-items-center rounded-full transition duration-150 active:scale-[0.98] md:min-h-8 md:min-w-8"
                  onClick={() => setAvatar(`preset:${c}`)}>
                  <span aria-hidden
                    className={`h-6 w-6 rounded-full ${avatar === `preset:${c}` ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : ''}`}
                    style={{ background: c }} /></button>
              ))}
            </div>
          </div>
        </div>
        <UsernameField value={username} onChange={setUsername}
          current={user.username} onState={setNameState} />
        <p className="text-xs text-sub">登录邮箱：<span className="mono">{user.email}</span>（不可修改）</p>
        {error && <p className="text-sm text-danger-text" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={onClose}>取消</button>
          <AsyncButton type="submit" className={btnPrimary} busy={busy} busyLabel="保存中…"
            disabled={!canSave}>保存</AsyncButton>
        </div>
      </form>
    </Modal>
  );
}
