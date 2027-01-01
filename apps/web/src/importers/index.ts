import Papa from 'papaparse';
import type {
  AccountPayload, AssetCustomField, AssetPayload, IdentityPayload, StatusOption,
} from '@facetvault/shared';
import { normalizeServiceKey, PRESET_STATUSES } from '@facetvault/shared';
import { totpUri } from '../crypto/totp.js';
import { emptyAccount } from '../lib/emptyAccount.js';
import { importDedupeKey } from '../lib/importStrategy.js';
export { emptyAccount };
export { importDedupeKey as dedupeKey } from '../lib/importStrategy.js';

export interface ImportedAccount extends AccountPayload { _assets?: AssetPayload[] }
function finalize(a: Partial<AccountPayload>): ImportedAccount {
  const base = { ...emptyAccount(), ...a };
  const n = normalizeServiceKey(base.service, base.url);
  base.service = n.service; base.serviceKey = n.serviceKey;
  if (!base.customFields?.length) delete base.customFields;
  return base;
}

// ---------------------------------------------------------------------------
// FacetVault appendix: extra account fields that foreign formats have no
// column for ride along in the notes field, so a round-trip through Apple /
// Chrome / standard CSV stays lossless for them.
// ---------------------------------------------------------------------------
const APPENDIX = '--- FacetVault ---';
export function parseAppendix(notes: string): { notes: string; extra: Partial<AccountPayload>; assets: AssetPayload[] } {
  const idx = notes.indexOf(APPENDIX);
  if (idx < 0) return { notes, extra: {}, assets: [] };
  const main = notes.slice(0, idx).replace(/\n+$/, '');
  const extra: Partial<AccountPayload> = {};
  const assets: AssetPayload[] = [];
  for (const line of notes.slice(idx + APPENDIX.length).split('\n')) {
    const m = line.match(/^(ID|用户名|状态|辅助邮箱|2FA恢复码|自定义字段|资产):\s?(.*)$/);
    if (!m) continue;
    const [, k, v] = m;
    if (k === 'ID') extra.platformId = v;
    else if (k === '用户名') extra.username = v;
    else if (k === '辅助邮箱') extra.recoveryEmail = v;
    else if (k === '2FA恢复码') extra.totpRecoveryCodes = v.replace(/\\n/g, '\n');
    else if (k === '状态') {
      const s = PRESET_STATUSES.find((x) => x.label === v || x.id === v);
      if (s) extra.statusId = s.id;
    } else if (k === '自定义字段') {
      try {
        const parsed = JSON.parse(v);
        if (Array.isArray(parsed)) {
          extra.customFields = parsed
            .filter((f) => f && typeof f.key === 'string' && typeof f.value === 'string')
            .map((f) => ({ key: f.key, value: f.value, sensitive: !!f.sensitive }));
        }
      } catch { /* ignore */ }
    } else if (k === '资产') {
      try { assets.push(JSON.parse(v)); } catch { /* ignore */ }
    }
  }
  return { notes: main, extra, assets };
}
export function buildAppendix(a: AccountPayload, statuses: StatusOption[], assets: AssetPayload[]): string {
  const lines: string[] = [];
  if (a.platformId) lines.push(`ID: ${a.platformId}`);
  if (a.username) lines.push(`用户名: ${a.username}`);
  const st = statuses.find((s) => s.id === a.statusId);
  if (st) lines.push(`状态: ${st.label}`);
  if (a.recoveryEmail) lines.push(`辅助邮箱: ${a.recoveryEmail}`);
  if (a.totpRecoveryCodes) lines.push(`2FA恢复码: ${a.totpRecoveryCodes.replace(/\n/g, '\\n')}`);
  if (a.customFields?.length) lines.push(`自定义字段: ${JSON.stringify(a.customFields)}`);
  for (const asset of assets) lines.push(`资产: ${JSON.stringify(asset)}`);
  if (!lines.length) return a.notes;
  return (a.notes ? a.notes + '\n\n' : '') + APPENDIX + '\n' + lines.join('\n');
}
/** Chrome-family CSV has no TOTP column: the standard/Chrome export appends
 *  an `OTPAuth:` line to the note; pull it back out on import. */
function extractOtpAuthLine(note: string): { note: string; totpSecret: string } {
  const m = note.match(/^OTPAuth:[ \t]*(\S+)[ \t]*$/m);
  if (!m) return { note, totpSecret: '' };
  return {
    note: note.replace(m[0], '').replace(/\n{3,}/g, '\n\n').replace(/\n+$/, ''),
    totpSecret: m[1],
  };
}

// ---------------------------------------------------------------------------
// Format detection
// ---------------------------------------------------------------------------
export type ImportFormat = 'apple' | 'bitwarden-json' | 'bitwarden-csv' | 'chrome' | '1password' | 'keepass' | 'generic' | 'native';

export const IMPORT_FORMAT_LABELS: Record<ImportFormat, string> = {
  apple: 'Apple Passwords CSV',
  'bitwarden-json': 'Bitwarden JSON',
  'bitwarden-csv': 'Bitwarden CSV',
  chrome: 'Chrome / Edge / Brave CSV',
  '1password': '1Password CSV',
  keepass: 'KeePass CSV',
  generic: '通用 CSV',
  native: '.fvbackup 无损备份',
};
/** Human label for the "已识别为 …" preview line; KeePass splits CSV/XML. */
export function importFormatLabel(format: ImportFormat, filename = ''): string {
  if (format === 'keepass' && filename.toLowerCase().endsWith('.xml')) return 'KeePass XML';
  return IMPORT_FORMAT_LABELS[format];
}

const stripBom = (text: string) => text.replace(/^\uFEFF/, '');
export function isKeepassXml(text: string): boolean {
  const t = stripBom(text).trimStart();
  return t.startsWith('<?xml') || t.startsWith('<KeePassFile');
}
export function detectFormat(filename: string, text: string, headers: string[]): ImportFormat {
  const h = headers.map((x) => x.trim().toLowerCase());
  const has = (...keys: string[]) => keys.some((k) => h.includes(k));
  const body = stripBom(text).trimStart();
  if (body.startsWith('{')) {
    try {
      const j = JSON.parse(body);
      if (j.format === 'facetvault-native-v1') return 'native';
      if (Array.isArray(j.items) || j.encrypted === true) return 'bitwarden-json';
    } catch { /* fall through */ }
  }
  if (filename.toLowerCase().endsWith('.xml') || isKeepassXml(text)) return 'keepass';
  // Bitwarden CSV is unmistakable: login_* columns.
  if (has('login_uri', 'login_username', 'login_password', 'login_totp')) return 'bitwarden-csv';
  // 1Password markers first: its columns otherwise overlap Apple's.
  if (has('one-time password', 'one time password') || (has('title') && has('website', 'websites'))
      || (has('title', 'username', 'password') && has('archived', 'favorite', 'tags') && has('url', 'website')))
    return '1password';
  // Apple Passwords: Title,URL,Username,Password,Notes,OTPAuth (any order).
  if (['title', 'url', 'username', 'password', 'notes', 'otpauth'].every((k) => h.includes(k)))
    return 'apple';
  // KeePassXC CSV (Group,Title,Username,Password,URL,Notes,TOTP,…) and
  // KeePass 2 CSV (Account,Login Name,Password,Web Site,Comments).
  if (has('user name', 'login name', 'web site')
      || (has('group', 'groups') && has('title') && has('username', 'user name')))
    return 'keepass';
  // Chrome / Edge / Brave: name,url,username,password[,note].
  if (h[0] === 'name' && has('url') && has('username') && has('password')) return 'chrome';
  return 'generic';
}
export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const res = Papa.parse<Record<string, string>>(stripBom(text), { header: true, skipEmptyLines: true });
  return { headers: res.meta.fields ?? [], rows: res.data };
}
const get = (row: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) {
    const found = Object.keys(row).find((x) => x.trim().toLowerCase() === k.toLowerCase());
    if (found && row[found] != null) return String(row[found]);
  }
  return '';
};

// ---------------------------------------------------------------------------
// Shared field mapping for foreign custom fields (Bitwarden fields, KeePass
// extra strings, …): FacetVault's own keys restore to account fields, asset:
// entries restore to assets, everything else becomes a custom field.
// ---------------------------------------------------------------------------
interface MappedFields {
  extra: Partial<AccountPayload>;
  customFields: AssetCustomField[];
  assets: AssetPayload[];
}
function mapCustomFields(
  entries: { name: string; value: string; sensitive?: boolean }[],
): MappedFields {
  const extra: Partial<AccountPayload> = {};
  const customFields: AssetCustomField[] = [];
  const assets: AssetPayload[] = [];
  for (const { name, value, sensitive } of entries) {
    if (!name || value === '' || value == null) continue;
    const key = name.trim();
    const lower = key.toLowerCase();
    if (lower.startsWith('asset:')) {
      try { assets.push(JSON.parse(value)); continue; } catch { /* keep as field */ }
    }
    if (lower === 'platformid') extra.platformId = value;
    else if (lower === 'username') extra.username = value;
    else if (lower === 'recoveryemail') extra.recoveryEmail = value;
    else if (lower === 'totprecoverycodes') extra.totpRecoveryCodes = value;
    else if (lower === 'statusid') extra.statusId = value;
    else customFields.push({ key, value, sensitive: !!sensitive });
  }
  return { extra, customFields, assets };
}
/** Bitwarden CSV `fields` column: one `name: value` custom field per line. */
function parseBitwardenCsvFields(raw: string): { name: string; value: string }[] {
  if (!raw.trim()) return [];
  return raw.split('\n').map((line) => {
    const idx = line.indexOf(': ');
    if (idx < 0) return { name: line.trim(), value: '' };
    return { name: line.slice(0, idx).trim(), value: line.slice(idx + 2) };
  }).filter((f) => f.name && f.value !== '');
}
const splitUris = (raw: string): string[] =>
  raw.split(/,\s*(?=https?:\/\/)|[;\n]/).map((s) => s.trim()).filter(Boolean);
function extraUrisField(uris: string[]): AssetCustomField[] {
  return uris.length > 1
    ? [{ key: '其他网址', value: uris.slice(1).join('\n'), sensitive: false }] : [];
}

export interface ParsedImport {
  accounts: ImportedAccount[];
  /** Non-login / empty entries that were recognized but not imported. */
  skipped: number;
}

export function rowsToAccountsDetailed(format: ImportFormat, rows: Record<string, string>[]): ParsedImport {
  let skipped = 0;
  const accounts = rows.map((row): ImportedAccount | null => {
    let a: Partial<AccountPayload> = {};
    let assets: AssetPayload[] = [];
    if (format === 'apple') {
      const parsed = parseAppendix(get(row, 'Notes'));
      assets = parsed.assets;
      const username = get(row, 'Username');
      a = { service: get(row, 'Title'), url: get(row, 'URL'), account: username,
            username: username.includes('@') ? '' : username, password: get(row, 'Password'),
            notes: parsed.notes, totpSecret: get(row, 'OTPAuth'), ...parsed.extra };
      if (parsed.extra.username) a.username = parsed.extra.username;
    } else if (format === 'chrome') {
      const { note, totpSecret } = extractOtpAuthLine(get(row, 'note', 'notes'));
      const parsed = parseAppendix(note);
      assets = parsed.assets;
      a = { service: get(row, 'name'), url: get(row, 'url'), account: get(row, 'username'),
            password: get(row, 'password'), notes: parsed.notes, totpSecret, ...parsed.extra };
    } else if (format === 'bitwarden-csv') {
      const type = get(row, 'type').trim().toLowerCase();
      if (type && type !== 'login') { skipped++; return null; }
      const mapped = mapCustomFields(parseBitwardenCsvFields(get(row, 'fields')));
      assets = mapped.assets;
      const uris = splitUris(get(row, 'login_uri'));
      const folder = get(row, 'folder').trim();
      a = { service: get(row, 'name'), url: uris[0] ?? '', account: get(row, 'login_username'),
            password: get(row, 'login_password'), totpSecret: get(row, 'login_totp'),
            notes: get(row, 'notes'), ...mapped.extra,
            customFields: [...mapped.customFields, ...extraUrisField(uris),
              ...(folder ? [{ key: '文件夹', value: folder, sensitive: false }] : [])] };
    } else if (format === '1password') {
      const uris = splitUris(get(row, 'Website', 'Websites', 'URL', 'Url'));
      const tags = get(row, 'Tags').trim();
      a = { service: get(row, 'Title'), url: uris[0] ?? '', account: get(row, 'Username'),
            password: get(row, 'Password'),
            totpSecret: get(row, 'One-Time Password', 'One Time Password', 'OTPAuth', 'TOTP'),
            notes: get(row, 'Notes'),
            customFields: [...extraUrisField(uris),
              ...(tags ? [{ key: '标签', value: tags, sensitive: false }] : [])] };
    } else if (format === 'keepass') {
      const group = get(row, 'Group', 'Groups').trim();
      a = { service: get(row, 'Title', 'Account'), url: get(row, 'URL', 'Web Site'),
            account: get(row, 'User Name', 'Username', 'Login Name'), password: get(row, 'Password'),
            notes: get(row, 'Notes', 'Comments'),
            totpSecret: get(row, 'TOTP', 'otp', 'OTPAuth', 'TOTP Seed'),
            customFields: group ? [{ key: '分组', value: group, sensitive: false }] : [] };
    } else {
      // Generic best-effort aliases (incl. FacetVault's own generic CSV);
      // the page still offers manual column mapping for unknown layouts.
      a = { service: get(row, 'service', 'title', 'name', 'site'), url: get(row, 'url', 'website'),
            account: get(row, 'account', 'username', 'login', 'email'),
            password: get(row, 'password'), platformId: get(row, 'platformId'),
            // With a dedicated account column, `username` is the display
            // username field; without one it already served as the account.
            username: Object.keys(row).some((k) => k.trim().toLowerCase() === 'account')
              ? get(row, 'username') : '', totpSecret: get(row, 'totpSecret', 'totp', 'otpauth'),
            totpRecoveryCodes: get(row, 'totpRecoveryCodes'), recoveryEmail: get(row, 'recoveryEmail'),
            notes: get(row, 'notes', 'note') };
      const status = get(row, 'status', 'statusId');
      const preset = PRESET_STATUSES.find((s) => s.label === status || s.id === status);
      if (preset) a.statusId = preset.id;
    }
    // Check before finalize: it fills an empty service with 未分类, which
    // would let blank rows through as phantom accounts.
    if (!a.service?.trim() && !a.account?.trim() && !a.password) { skipped++; return null; }
    const out = finalize(a);
    if (assets.length) out._assets = assets;
    return out;
  }).filter((a): a is ImportedAccount => !!a);
  return { accounts, skipped };
}
export function rowsToAccounts(format: ImportFormat, rows: Record<string, string>[]): ImportedAccount[] {
  return rowsToAccountsDetailed(format, rows).accounts;
}

export function parseBitwardenJsonDetailed(text: string): ParsedImport {
  let j: any;
  try { j = JSON.parse(stripBom(text)); } catch { throw new Error('JSON 解析失败'); }
  if (j?.encrypted === true)
    throw new Error('这是 Bitwarden 加密导出，无法导入；请在 Bitwarden 中导出未加密 JSON');
  if (!Array.isArray(j?.items))
    throw new Error('未识别的 JSON：仅支持 Bitwarden 未加密导出与 .fvbackup 备份');
  const folderName = new Map<string, string>(
    (Array.isArray(j.folders) ? j.folders : []).map((f: any) => [f.id, f.name]));
  let skipped = 0;
  const accounts: ImportedAccount[] = [];
  for (const i of j.items) {
    if (i?.type !== 1) { skipped++; continue; } // login items only
    // fields: type 0 text / 1 hidden / 2 boolean / 3 linked (linked values
    // are field references, not data — drop them).
    const mapped = mapCustomFields((Array.isArray(i.fields) ? i.fields : [])
      .filter((f: any) => f && f.type !== 3 && f.name)
      .map((f: any) => ({ name: String(f.name), value: String(f.value ?? ''), sensitive: f.type === 1 })));
    const uris = (Array.isArray(i.login?.uris) ? i.login.uris : [])
      .map((u: any) => String(u?.uri ?? '').trim()).filter(Boolean);
    if (!i.name?.trim() && !i.login?.username?.trim() && !i.login?.password) { skipped++; continue; }
    const folder = i.folderId ? folderName.get(i.folderId) : undefined;
    const out = finalize({
      service: i.name ?? '', url: uris[0] ?? '', account: i.login?.username ?? '',
      password: i.login?.password ?? '', totpSecret: i.login?.totp ?? '', notes: i.notes ?? '',
      statusId: 'active', ...mapped.extra,
      customFields: [...mapped.customFields, ...extraUrisField(uris),
        ...(folder ? [{ key: '文件夹', value: folder, sensitive: false }] : [])],
    });
    if (mapped.assets.length) out._assets = mapped.assets;
    accounts.push(out);
  }
  return { accounts, skipped };
}
export function parseBitwardenJson(text: string): ImportedAccount[] {
  return parseBitwardenJsonDetailed(text).accounts;
}

// KeePass XML (KeePassXC / KeePass 2 export): Entry > String > Key/Value.
// DOMParser in the browser; a small regex fallback keeps the parser usable
// (and testable) outside it.
const KEEPASS_STANDARD_KEYS = new Set(['title', 'url', 'user name', 'password', 'notes',
  'otp', 'totp', 'totp seed', 'totp settings']);
function keepassEntryToAccount(
  kv: Record<string, string>, protectedKeys: Set<string>, group: string,
): ImportedAccount | null {
  const extraEntries = Object.entries(kv)
    .filter(([k]) => !KEEPASS_STANDARD_KEYS.has(k.trim().toLowerCase()) && !k.startsWith('_'))
    .map(([name, value]) => ({ name, value, sensitive: protectedKeys.has(name) }));
  if (!kv.Title?.trim() && !kv['User Name']?.trim() && !kv.Password) return null;
  const mapped = mapCustomFields(extraEntries);
  const out = finalize({
    service: kv.Title ?? '', url: kv.URL ?? '', account: kv['User Name'] ?? '',
    password: kv.Password ?? '', notes: kv.Notes ?? '',
    totpSecret: kv.otp ?? kv.TOTP ?? kv['TOTP Seed'] ?? '',
    ...mapped.extra,
    customFields: [...mapped.customFields,
      ...(group ? [{ key: '分组', value: group, sensitive: false }] : [])],
  });
  if (mapped.assets.length) out._assets = mapped.assets;
  return out;
}
const decodeXml = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
  .replace(/&amp;/g, '&');
export function parseKeepassXmlDetailed(text: string): ParsedImport {
  const accounts: ImportedAccount[] = [];
  let skipped = 0;
  const push = (a: ImportedAccount | null) => { if (a) accounts.push(a); else skipped++; };
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    if (doc.querySelector('parsererror')) throw new Error('KeePass XML 解析失败');
    doc.querySelectorAll('Entry').forEach((entry) => {
      if (entry.closest('History')) return; // old versions, not live entries
      const kv: Record<string, string> = {};
      const protectedKeys = new Set<string>();
      entry.querySelectorAll(':scope > String').forEach((s) => {
        const k = s.querySelector('Key')?.textContent ?? '';
        const valueEl = s.querySelector('Value');
        if (!k) return;
        kv[k] = valueEl?.textContent ?? '';
        if (valueEl?.getAttribute('Protected') === 'True') protectedKeys.add(k);
      });
      const group = entry.parentElement?.tagName === 'Group'
        ? entry.parentElement.querySelector(':scope > Name')?.textContent?.trim() ?? '' : '';
      push(keepassEntryToAccount(kv, protectedKeys, group));
    });
  } else {
    const live = text.replace(/<History>[\s\S]*?<\/History>/g, '');
    for (const entryMatch of live.matchAll(/<Entry>([\s\S]*?)<\/Entry>/g)) {
      const kv: Record<string, string> = {};
      const protectedKeys = new Set<string>();
      for (const s of entryMatch[1].matchAll(
        /<String>\s*<Key>([\s\S]*?)<\/Key>\s*<Value([^>]*)>([\s\S]*?)<\/Value>\s*<\/String>/g)) {
        const k = decodeXml(s[1]);
        kv[k] = decodeXml(s[3]);
        if (/Protected="True"/.test(s[2])) protectedKeys.add(k);
      }
      for (const s of entryMatch[1].matchAll(
        /<String>\s*<Key>([\s\S]*?)<\/Key>\s*<Value[^>]*\/>\s*<\/String>/g))
        kv[decodeXml(s[1])] ??= '';
      push(keepassEntryToAccount(kv, protectedKeys, ''));
    }
  }
  if (!accounts.length && !skipped) throw new Error('未在 XML 中找到 KeePass 条目');
  return { accounts, skipped };
}
export function parseKeepassXml(text: string): ImportedAccount[] {
  return parseKeepassXmlDetailed(text).accounts;
}

export interface NativeBackup {
  format: 'facetvault-native-v1'; exportedAt: string; encrypted: boolean;
  data?: { accounts: (AccountPayload & { id: string })[]; identities: (IdentityPayload & { id: string })[];
           links: { identityId: string; accountId: string }[];
           assets: (AssetPayload & { id: string; ownerType: string; ownerId: string })[];
           statuses?: StatusOption[] };
}

// ---------------------------------------------------------------------------
// Preview statistics + auto import identity
// ---------------------------------------------------------------------------
/** Compare TOTP by secret, so an otpauth:// URI matches its bare base32. */
function totpCompareKey(raw: string): string {
  const s = (raw || '').trim();
  const m = s.match(/[?&]secret=([^&]+)/i);
  const secret = m ? decodeURIComponent(m[1]) : s;
  return secret.replace(/[\s-]+/g, '').replace(/=+$/, '').toUpperCase();
}
export interface ImportStats { total: number; withTotp: number; exactDuplicates: number }
/** exactDuplicates: entries identical to an existing account or an earlier
 *  entry in the same file on service + login + password + TOTP. */
export function importStats(pending: AccountPayload[], existing: AccountPayload[]): ImportStats {
  const exactKey = (a: AccountPayload) =>
    `${importDedupeKey(a)}|${a.password}|${totpCompareKey(a.totpSecret)}`;
  const seen = new Set(existing.map(exactKey));
  let exactDuplicates = 0;
  for (const a of pending) {
    const k = exactKey(a);
    if (seen.has(k)) exactDuplicates++;
    else seen.add(k);
  }
  return {
    total: pending.length,
    withTotp: pending.filter((a) => a.totpSecret?.trim()).length,
    exactDuplicates,
  };
}
const IDENTITY_COLORS = ['#0071e3', '#34c759', '#ff9f0a', '#ff3b30', '#af52de', '#5ac8fa', '#ff2d55', '#86868b'];
/** Payload for the auto-created "导入 · <来源> · <日期>" identity group. */
export function autoImportIdentity(
  label: string, existing: { name: string; color: string }[], date = new Date(),
): IdentityPayload {
  const stamp = date.toISOString().slice(0, 10);
  const base = `导入 · ${label} · ${stamp}`;
  let name = base;
  for (let n = 2; existing.some((i) => i.name === name); n++) name = `${base} (${n})`;
  const color = IDENTITY_COLORS.find((c) => !existing.some((i) => i.color === c))
    ?? IDENTITY_COLORS[existing.length % IDENTITY_COLORS.length];
  return { schemaVersion: 1, name, color, icon: 'Users', tags: ['导入'], notes: '' };
}

// ---------------------------------------------------------------------------
// Exporters
// ---------------------------------------------------------------------------
export function exportAppleCsv(items: { account: AccountPayload; assets: AssetPayload[] }[], statuses: StatusOption[]): string {
  const rows = items.map(({ account: a, assets }) => ({
    Title: a.service, URL: a.url, Username: a.account || a.username, Password: a.password,
    Notes: buildAppendix(a, statuses, assets),
    OTPAuth: a.totpSecret ? totpUri(a.totpSecret, a.account || a.username || a.service, a.service) : '',
  }));
  return Papa.unparse(rows, { columns: ['Title', 'URL', 'Username', 'Password', 'Notes', 'OTPAuth'] });
}
/** Universal standard CSV on the Chrome field layout
 *  (name,url,username,password,note): imports cleanly into Chrome / Edge /
 *  Brave and most other managers; the note carries the FacetVault appendix
 *  plus an OTPAuth line, so re-importing it here restores TOTP + extras. */
export function exportStandardCsv(items: { account: AccountPayload; assets: AssetPayload[] }[], statuses: StatusOption[]): string {
  const rows = items.map(({ account: a, assets }) => {
    const note = buildAppendix(a, statuses, assets);
    const otp = a.totpSecret
      ? `OTPAuth: ${totpUri(a.totpSecret, a.account || a.username || a.service, a.service) || a.totpSecret}` : '';
    return {
      name: a.service, url: a.url, username: a.account || a.username, password: a.password,
      note: [note, otp].filter(Boolean).join('\n'),
    };
  });
  return Papa.unparse(rows, { columns: ['name', 'url', 'username', 'password', 'note'] });
}
export function exportChromeCsv(items: { account: AccountPayload; assets: AssetPayload[] }[], statuses: StatusOption[]): string {
  return exportStandardCsv(items, statuses);
}
export function exportGenericCsv(accounts: AccountPayload[], statuses: StatusOption[]): string {
  const rows = accounts.map((a) => ({
    service: a.service, url: a.url, account: a.account, password: a.password, platformId: a.platformId,
    username: a.username, totpSecret: a.totpSecret, totpRecoveryCodes: a.totpRecoveryCodes,
    recoveryEmail: a.recoveryEmail, status: statuses.find((s) => s.id === a.statusId)?.label ?? a.statusId,
    notes: a.notes,
  }));
  return Papa.unparse(rows);
}
export function exportBitwardenJson(items: { account: AccountPayload; assets: AssetPayload[] }[]): string {
  return JSON.stringify({
    encrypted: false,
    items: items.map(({ account: a, assets }) => ({
      type: 1, name: a.service, notes: a.notes,
      login: { uris: a.url ? [{ uri: a.url }] : [], username: a.account || a.username,
               password: a.password, totp: a.totpSecret ? totpUri(a.totpSecret, a.account, a.service) : null },
      fields: [
        { name: 'platformId', value: a.platformId, type: 0 },
        { name: 'username', value: a.username, type: 0 },
        { name: 'recoveryEmail', value: a.recoveryEmail, type: 0 },
        { name: 'statusId', value: a.statusId, type: 0 },
        { name: 'totpRecoveryCodes', value: a.totpRecoveryCodes, type: 1 },
        ...(a.customFields ?? []).map((f) => ({ name: f.key, value: f.value, type: f.sensitive ? 1 : 0 })),
        ...assets.map((x) => ({ name: `asset:${x.name}`, value: JSON.stringify(x), type: 0 })),
      ].filter((f) => f.value),
    })),
  }, null, 2);
}
