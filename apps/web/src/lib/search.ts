/** Normalize a URL-ish string for search: drop scheme, www. and trailing slash. */
export function normalizeUrlForSearch(s: string): string {
  return (s || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');
}

/** True when query matches any field; URL fields match after normalization both sides. */
export function accountMatchesQuery(
  fields: (string | undefined | null)[], url: string | undefined | null, rawQuery: string,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (fields.join(' ').toLowerCase().includes(q)) return true;
  const nq = normalizeUrlForSearch(q);
  if (!nq) return false;
  const nu = normalizeUrlForSearch(url ?? '');
  return !!nu && (nu.includes(nq) || nq.includes(nu));
}
