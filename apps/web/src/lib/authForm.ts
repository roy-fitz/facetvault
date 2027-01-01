/** Pure helpers for Auth form linkage (whitelist chips / validation). */

export function normalizeDomains(domains: unknown): string[] {
  if (!Array.isArray(domains)) return [];
  return [...new Set(domains.filter((d) => typeof d === 'string')
    .map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean))];
}

/** Complete-enough email to judge its domain against a whitelist. */
export function emailDomain(email: string): string | null {
  const m = email.trim().toLowerCase().match(/^[^@\s]+@([^@\s]+\.[^@\s]+)$/);
  return m ? m[1] : null;
}

export function domainAllowed(email: string, domains: string[]): boolean {
  if (!domains.length) return true;
  const d = emailDomain(email);
  return d === null ? true : domains.includes(d); // incomplete input: don't nag yet
}

export function domainBlocked(email: string, domains: string[]): boolean {
  if (!domains.length) return false;
  const d = emailDomain(email);
  return d !== null && !domains.includes(d);
}

/** Fill/replace the @domain part, keeping whatever local part was typed. */
export function applyEmailDomain(email: string, domain: string): string {
  const local = email.trim().split('@')[0] ?? '';
  return `${local}@${domain.replace(/^@/, '').toLowerCase()}`;
}

/** Split a typed/pasted value in the whitelist combo prefix box.
 *  Full email -> keep local part; whitelisted domain switches the
 *  suffix selector, foreign domain flags a hint. */
export function parseEmailPrefixInput(raw: string, domains: string[]):
  { local: string; domain: string | null; foreignDomain: boolean } {
  const v = raw.trim();
  const at = v.indexOf('@');
  if (at < 0) return { local: v, domain: null, foreignDomain: false };
  const local = v.slice(0, at);
  const dom = v.slice(at + 1).trim().toLowerCase();
  if (!dom) return { local, domain: null, foreignDomain: false };
  if (domains.includes(dom)) return { local, domain: dom, foreignDomain: false };
  return { local, domain: null, foreignDomain: true };
}
