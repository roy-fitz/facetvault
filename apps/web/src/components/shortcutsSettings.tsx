// Shortcut management (个人设置 → 偏好 → 快捷键管理): global switch,
// per-item toggle + key capsule, click-to-record with conflict checks,
// single/all reset to defaults. Persists into encrypted prefs; the
// global key handlers read prefs on every press, so changes apply
// immediately without reload.
import { useEffect, useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { SHORTCUT_IDS, defaultShortcuts, type ShortcutId } from '@facetvault/shared';
import { useVault } from '../stores/vault.js';
import { Modal, btnGhost } from './ui/index.js';
import { toast } from '../lib/toast.js';
import { suspendDismissEscape } from './dismiss.js';
import { FeatureGate, useFeature } from '../modules/featureGate.js';
import {
  normalizeShortcuts, eventCombo, validateRecordedCombo,
  findShortcutConflict, formatShortcut, isMacPlatform, SHORTCUT_META,
  type ShortcutsPrefs,
} from '../lib/shortcuts.js';

function Toggle({ checked, disabled, label, onChange }: {
  checked: boolean; disabled?: boolean; label: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label}
      disabled={disabled} onClick={() => onChange(!checked)}
      className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full transition duration-150 disabled:opacity-50 md:min-h-8 md:min-w-11">
      <span aria-hidden className={`relative block h-6 w-11 rounded-full transition-colors duration-150 ${checked ? 'bg-primary-solid' : 'bg-hover dark:bg-white/[0.16]'}`}>
        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-150 ${checked ? 'translate-x-5' : 'translate-x-0'}`} />
      </span>
    </button>
  );
}

export function ShortcutsModal({ open, onClose }: {
  open: boolean; onClose: () => void;
}) {
  const prefs = useVault((s) => s.prefs);
  const savePrefs = useVault((s) => s.savePrefs);
  const offline = useVault((s) => s.offline);
  const shortcutsFeature = useFeature('command_shortcuts');
  const shortcuts = useMemo(
    () => normalizeShortcuts(prefs.shortcuts), [prefs.shortcuts]);
  const [busy, setBusy] = useState(false);
  const [recordingId, setRecordingId] = useState<ShortcutId | null>(null);
  const [recordError, setRecordError] = useState('');
  const isMac = isMacPlatform();
  const defaults = useMemo(() => defaultShortcuts(), []);

  const persist = async (next: ShortcutsPrefs) => {
    if (busy) return false;
    setBusy(true);
    try {
      await savePrefs({ ...useVault.getState().prefs, shortcuts: next });
      return true;
    } catch (e: any) {
      toast(e?.message ?? '保存失败');
      return false;
    } finally { setBusy(false); }
  };
  const patchItem = (id: ShortcutId, patch: Partial<{ enabled: boolean; key: string }>) =>
    persist({
      ...shortcuts,
      items: { ...shortcuts.items, [id]: { ...shortcuts.items[id], ...patch } },
    });

  // Recording capture: swallow every key (global handlers must not fire,
  // Escape cancels instead of closing the Modal), wait through pure
  // modifier presses, validate + conflict-check before saving.
  useEffect(() => {
    if (!recordingId) return;
    const release = suspendDismissEscape();
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      if (e.key === 'Escape') { setRecordingId(null); setRecordError(''); return; }
      const combo = eventCombo(e);
      if (!combo) return; // modifier only: keep waiting
      const invalid = validateRecordedCombo(combo);
      if (invalid) { setRecordError(invalid); return; }
      const conflict = findShortcutConflict(shortcuts, recordingId, combo);
      if (conflict) {
        setRecordError(
          `${formatShortcut(combo, isMac)} 已被「${SHORTCUT_META[conflict].name}」占用，请换一个组合`);
        return;
      }
      const id = recordingId;
      setRecordingId(null); setRecordError('');
      void patchItem(id, { key: combo }).then((ok) => {
        if (ok) toast(`「${SHORTCUT_META[id].name}」已改为 ${formatShortcut(combo, isMac)}`);
      });
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      release();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordingId, shortcuts, isMac]);

  const disabled = busy || offline;
  // Module gate: the settings entry is gated at its mount site; this
  // is the in-component backstop (hide = no modal, lock = locked row).
  if (!shortcutsFeature.enabled) {
    if (shortcutsFeature.display === 'hide' || !open) return null;
    return (
      <Modal open={open} onClose={onClose} title="快捷键管理">
        <div className="overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
          <FeatureGate feature="command_shortcuts" title="命令面板与快捷键"><></></FeatureGate>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open={open} onClose={() => { setRecordingId(null); setRecordError(''); onClose(); }}
      title="快捷键管理" wide>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4 rounded-[12px] bg-canvas px-4 py-3 dark:bg-white/[0.04]">
          <span className="min-w-0">
            <span className="block text-sm font-medium">启用快捷键</span>
            <span className="block text-xs text-sub">
              关闭后快捷键不生效。</span>
          </span>
          <Toggle checked={shortcuts.enabled} disabled={disabled} label="启用快捷键"
            onChange={(v) => void persist({ ...shortcuts, enabled: v })} />
        </div>
        {offline && (
          <p className="rounded-lg bg-warn/10 px-3 py-2 text-sm text-warn-text">
            离线只读模式：联网后可修改快捷键。</p>)}
        <div className="divide-y divide-hairline overflow-hidden rounded-[12px] bg-canvas dark:bg-white/[0.04]">
          {SHORTCUT_IDS.map((id) => {
            const item = shortcuts.items[id];
            const meta = SHORTCUT_META[id];
            const recording = recordingId === id;
            const isDefault = item.key === defaults.items[id].key && item.enabled;
            return (
              <div key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                <span className={`min-w-0 flex-1 basis-44 ${item.enabled && shortcuts.enabled ? '' : 'opacity-50'}`}>
                  <span className="block text-sm font-medium">{meta.name}</span>
                  <span className="block text-xs leading-relaxed text-sub">{meta.purpose}</span>
                </span>
                <button type="button" disabled={disabled}
                  aria-label={recording ? `正在录制${meta.name}快捷键，按 Esc 取消`
                    : `修改${meta.name}快捷键，当前 ${formatShortcut(item.key, isMac)}`}
                  aria-pressed={recording}
                  className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-3.5 text-sm tabular-nums transition duration-150 active:scale-[0.98] disabled:opacity-50 md:min-h-8 ${
                    recording
                      ? 'bg-primary/15 font-medium text-primary ring-1 ring-inset ring-primary/50'
                      : 'bg-muted text-text hover:bg-hover dark:bg-white/[0.08]'}`}
                  onClick={() => {
                    setRecordError('');
                    setRecordingId(recording ? null : id);
                  }}>
                  {recording ? '请按下新组合键（Esc 取消）'
                    : formatShortcut(item.key, isMac)}
                </button>
                <button type="button" disabled={disabled || isDefault}
                  aria-label={`恢复${meta.name}默认快捷键`}
                  title="恢复默认"
                  className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-sub transition duration-150 active:scale-[0.98] hover:bg-muted hover:text-text disabled:opacity-30 md:min-h-8 md:min-w-8"
                  onClick={() => void patchItem(id, { ...defaults.items[id] })}>
                  <RotateCcw size={15} strokeWidth={1.75} />
                </button>
                <Toggle checked={item.enabled} disabled={disabled}
                  label={`启用${meta.name}快捷键`}
                  onChange={(v) => void patchItem(id, { enabled: v })} />
              </div>
            );
          })}
        </div>
        {recordError && (
          <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger-text">
            {recordError}</p>)}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-sub">
            点胶囊后按新组合改键。</p>
          <button type="button" className={btnGhost} disabled={disabled}
            onClick={async () => {
              if (await persist(defaultShortcuts())) toast('已恢复全部默认快捷键');
            }}>
            <RotateCcw size={15} strokeWidth={1.75} />全部恢复默认</button>
        </div>
      </div>
    </Modal>
  );
}
