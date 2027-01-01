// Pages advanced-mode worker: proxy /api/* to the API Worker so the
// refresh cookie is first-party on the Pages domain. Cross-site cookies
// (pages.dev -> workers.dev) are blocked by Safari/iOS ITP, which broke
// F5 session restore. Same-origin proxy keeps login state on refresh.
const API_ORIGIN = 'https://facetvault-personal-api.YOUR-SUBDOMAIN.workers.dev'; // <-- set to your own Worker URL
// Keep in sync with public/_headers (Pages _headers may not apply to
// advanced-mode worker responses, so set them here too).
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://icons.duckduckgo.com https://www.google.com https://*.gstatic.com https://unavatar.io; font-src 'self' data:; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};
function withSecurityHeaders(res) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      const asset = await env.ASSETS.fetch(request);
      // SPA fallback: frontend routes (/accounts, /identities/:id, ...) have
      // no static file; serve index.html so deep links / refresh don't 404.
      if (asset.status === 404 && (request.headers.get('accept') || '').includes('text/html')) {
        return withSecurityHeaders(await env.ASSETS.fetch(new Request(new URL('/index.html', url), request)));
      }
      return withSecurityHeaders(asset);
    }
    const target = API_ORIGIN + url.pathname + url.search;
    const init = {
      method: request.method,
      headers: request.headers,
      redirect: 'manual',
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = request.body;
      init.duplex = 'half';
    }
    const res = await fetch(target, init);
    const headers = new Headers(res.headers);
    const setCookie = headers.get('set-cookie');
    if (setCookie) {
      // Now first-party: tighten SameSite=None (cross-site era) to Strict.
      headers.set('set-cookie', setCookie.replace(/SameSite=None/gi, 'SameSite=Strict'));
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  },
};
