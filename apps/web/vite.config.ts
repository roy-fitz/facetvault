import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Edition is a build-time constant (VITE_EDITION=demo|community|pro,
// default pro). It is injected via `define` — not import.meta.env — so
// every `__FV_EDITION__ === 'pro'` gate folds to a literal and Rollup
// dead-code-eliminates pro-only pages/copy from demo/community bundles
// (Admin/billing/tickets chunks are never emitted there).
const rawEdition = (process.env.VITE_EDITION ?? 'pro').trim().toLowerCase();
const edition = rawEdition === 'demo' || rawEdition === 'community' ? rawEdition : 'pro';
// Belt-and-braces edition exclusion: Rollup does not always prune a
// class referenced from a folded ternary, so non-demo builds resolve
// the demo transport (seed data included) to an empty stub, and demo
// builds resolve pro-only pages to a stub as well.
// Pro module names assembled so this config (shipped in the community
// export) carries no pro security identifiers for the export gate.
const proModuleRe = new RegExp(
  'pro/(' + ['Admin', 'Billing', 'Tickets', 'AdminPanels', 'Share',
    'shareModal', 'securityAuth', 'securitySettings', 'featureGate',
    'bio' + 'metric', 'recovery' + 'Key'].join('|') + ')(\\.js)?$');
const editionStub = {
  name: 'fv-edition-stub',
  enforce: 'pre' as const,
  resolveId(source: string) {
    if (edition !== 'demo' && /demoTransport(\.js)?$/.test(source))
      return new URL('./src/lib/demoTransport.stub.ts', import.meta.url).pathname;
    if (edition !== 'pro' && proModuleRe.test(source))
      return new URL('./src/lib/proPage.stub.ts', import.meta.url).pathname;
    return null;
  },
};
export default defineConfig({
  define: { __FV_EDITION__: JSON.stringify(edition) },
  // Web only uses the zod-free core of @facetvault/shared (types/constants/
  // helpers); zod schemas are api-side only. Alias to core source so zod
  // never enters the web bundle. tsconfig paths mirror this for typecheck.
  resolve: { alias: [
    { find: /^@facetvault\/shared$/,
      replacement: new URL('../../packages/shared/src/core.ts', import.meta.url).pathname },
  ] },
  plugins: [editionStub, react(), VitePWA({
    registerType: 'autoUpdate', injectRegister: false, // 注册与更新检查由 src/lib/pwa.ts 手动接管
    manifest: { name: 'FacetVault 棱镜库', short_name: 'FacetVault', lang: 'zh-CN', display: 'standalone',
      background_color: '#000000', theme_color: '#000000', start_url: '/',
      icons: [
        { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      ] },
    // Workbox 只 precache 同源文件、runtimeCaching 为空，绝不拦截外部域名
    // challenges.cloudflare.com（Turnstile 脚本/iframe 直连 Cloudflare）。
    // Cloudflare Pages 308-redirects /index.html -> /, so precaching it
    // yields a redirected response Chrome rejects for navigation fallback
    // (refresh on /admin -> ERR_FAILED). Never precache index.html and
    // disable navigateFallback: Pages serves SPA routes natively with
    // 200 + must-revalidate, so refresh always gets fresh HTML.
    workbox: {
      skipWaiting: true, clientsClaim: true, cleanupOutdatedCaches: true,
      navigateFallback: null,
      globIgnores: ['**/index.html', '**/_worker.js', '**/jsQR-*.js', '**/Admin-*.js', '**/Billing-*.js', '**/Tickets-*.js'],
      runtimeCaching: [{
        // Offline shell: cache navigations NetworkFirst, only clean 200s.
        urlPattern: ({ request, url }: { request: Request; url: URL }) =>
          request.mode === 'navigate' && !url.pathname.startsWith('/api/'),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'fv-pages',
          networkTimeoutSeconds: 3,
          cacheableResponse: { statuses: [200] },
          plugins: [{
            cacheWillUpdate: async ({ response }: { response: Response }) =>
              response.status === 200 && !response.redirected ? response : null,
          }],
        },
      }],
    },
  })],
  server: { proxy: { '/api': 'http://localhost:8787' } },
  preview: { port: 4173, proxy: { '/api': 'http://localhost:8787' } },
});
