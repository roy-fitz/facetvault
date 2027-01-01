// Convenience presets for high-frequency form entry: quick custom-field
// capsules, frequent usernames, share copy text, expiry threshold.
export interface QuickField { key: string; sensitive: boolean }

/** One-tap custom fields. Secrets default to sensitive (masked + clipboard
 *  auto-clear); reference data does not. */
export const QUICK_FIELDS: QuickField[] = [
  { key: 'API Key', sensitive: true },
  { key: 'Secret', sensitive: true },
  { key: '卡号', sensitive: true },
  { key: 'CVV', sensitive: true },
  { key: 'PIN 码', sensitive: true },
  { key: '序列号', sensitive: true },
  { key: '注册邮箱', sensitive: false },
  { key: '续费周期', sensitive: false },
  { key: '金额', sensitive: false },
];

/** Append a quick field unless the key already exists (never overwrite). */
export function appendQuickField<T extends { key: string; sensitive: boolean }>(
  fields: T[], quick: QuickField, make: (q: QuickField) => T,
): T[] {
  if (fields.some((f) => f.key.trim() === quick.key)) return fields;
  const kept = fields.filter((f) => f.key.trim() || ('value' in f && String((f as any).value ?? '').trim()));
  return [...kept, make(quick)];
}

/** Top frequent login ids / emails from the local vault, most used first. */
export function topUsernames(
  values: Iterable<string | undefined | null>, limit = 4,
): string[] {
  const counts = new Map<string, { display: string; n: number; first: number }>();
  let i = 0;
  for (const raw of values) {
    const v = (raw ?? '').trim();
    if (!v) continue;
    const k = v.toLowerCase();
    const cur = counts.get(k);
    if (cur) cur.n += 1;
    else counts.set(k, { display: v, n: 1, first: i++ });
  }
  return [...counts.values()]
    .sort((a, b) => b.n - a.n || a.first - b.first)
    .slice(0, limit).map((x) => x.display);
}

/** Asset expiry warning threshold (days). Default 7; only 7/15/30 valid. */
export function normalizeExpiryWarnDays(v: unknown): 7 | 15 | 30 {
  return v === 15 || v === 30 ? v : 7;
}

/** Plain-text share script for chat apps. */
export function shareScriptText(opts: {
  service: string; link: string; hours: number; maxViews: number | null;
}): string {
  const expiry = opts.hours === 1 ? '1 小时' : opts.hours === 168 ? '7 天' : '24 小时';
  const views = opts.maxViews === 1 ? '只能查看 1 次，查看后立即销毁'
    : opts.maxViews ? `最多可查看 ${opts.maxViews} 次` : '有效期内可多次查看';
  return `你好，这是「${opts.service}」的登录凭据分享链接（${expiry}内有效，${views}）：\n${opts.link}\n打开后点击「查看凭据」即可，内容在浏览器本地解密。`;
}

/** Numeric PIN (default 6 digits, crypto-random, 0-9 all possible). */
export function generatePin(length = 6): string {
  const rand = crypto.getRandomValues(new Uint32Array(length));
  return Array.from(rand, (r) => String(r % 10)).join('');
}
