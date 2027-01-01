// User-entered URLs (account/asset links, admin upgrade notice) are
// untrusted: an imported or shared vault entry could carry a
// `javascript:` / `data:` payload that would execute in the app origin
// when clicked. Every href / window.open must go through safeHttpUrl,
// which only ever returns an absolute http(s) URL, or '' when the input
// is not a safe web link (callers then render plain text / hide the
// button instead of a clickable link).

const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):([\s\S]*)$/;

/** Hostname looks like a real web host (domain, localhost, or IP). */
function isWebHost(hostname: string): boolean {
  if (!hostname) return false;
  if (hostname === 'localhost') return true;
  if (hostname.startsWith('[')) return true; // IPv6 literal, URL parser validated it
  return hostname.includes('.');
}

function parseHttp(candidate: string): string {
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (!isWebHost(parsed.hostname)) return '';
  return parsed.href;
}

/**
 * Normalize a user-entered link to a safe absolute http(s) URL.
 * - `https://…` / `http://…` pass through (canonicalized by URL parser)
 * - bare domains (`example.com/path`, `example.com:8080`, `localhost:3000`)
 *   and protocol-relative `//example.com` get `https://` prepended
 * - any other scheme (`javascript:`, `data:`, `vbscript:`, `file:`,
 *   `blob:`, `mailto:`, …), whitespace/control-obfuscated variants, and
 *   non-domain text return ''
 */
export function safeHttpUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  // Browsers strip leading C0 controls/space and remove tab/LF/CR anywhere
  // before scheme detection; mirror that so `java\tscript:` or a leading
  // control character cannot smuggle a scheme past the check below.
  const s = raw.replace(/[\t\r\n]/g, '').replace(/^[\u0000-\u0020]+/, '').trim();
  if (!s || /\s/.test(s)) return '';

  if (s.startsWith('//')) return parseHttp(`https:${s}`);

  const m = SCHEME_RE.exec(s);
  if (m) {
    const scheme = m[1].toLowerCase();
    if (scheme === 'http' || scheme === 'https') return parseHttp(s);
    // `example.com:8080/path` / `localhost:3000` — the "scheme" is really a
    // host (contains a dot, or is followed by a numeric port).
    const hostPort = m[1].includes('.') || /^\d+(?:[/?#]|$)/.test(m[2]);
    if (!hostPort) return '';
    return parseHttp(`https://${s}`);
  }

  // No scheme: only treat domain-like text as a link.
  return parseHttp(`https://${s}`);
}

/**
 * Normalize a URL form field on blur/save: trim, prepend https:// to bare
 * domains. Returns '' for empty input, the normalized URL, or null when
 * the input is not a safe http(s) link (dangerous scheme / malformed) so
 * callers can reject it instead of silently storing it.
 */
export function normalizeUrlInput(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const safe = safeHttpUrl(s);
  return safe || null;
}
