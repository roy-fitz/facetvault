#!/usr/bin/env node
// Export the community (open-source, single-user) tree from this repo.
//
//   node scripts/export-community.mjs [outDir]     (default: dist-community/)
//
// Physical pro isolation — the exported tree contains NO pro code:
//   - deletes apps/api/src/pro/, apps/web/src/pro/,
//     apps/api/src/db/schema.pro.ts, apps/api/drizzle/migrations/pro/,
//     the top-level pro migration chain (apps/api/drizzle/*.sql + meta/),
//     apps/api/wrangler.pro.toml and ALL GitHub workflows
//     (.github/workflows/ — the sync PAT has contents:write only,
//     no workflow scope, so any workflow file in the export makes
//     GitHub refuse the sync push; the public repo needs no CI)
//   - deletes pro-only tests (api pro suites; web tests that import
//     src/pro modules or read pro page sources)
//   - overwrites the edition seams with empty shells:
//       apps/api/src/edition.ts        -> registerProRoutes() {}
//       apps/api/src/db/schema.ts      -> re-export schema.core only
//       apps/web/src/lib/editionRegistry.ts pro-pages block -> nulls
//   - renames apps/api/wrangler.community.toml -> apps/api/wrangler.toml
//     (personal naming; migrations_dir = drizzle/migrations/core)
//   - generates a community README.md + migrations README
//   - GATE: fails (exit 1) if any pro directory survives or any pro
//     keyword appears anywhere in the exported tree, and if the live
//     pro database_id leaks. The tree is left for inspection.
//
// Idempotent: running it inside an already-exported community tree
// re-exports cleanly.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(root, process.argv[2] ?? 'dist-community');
if (outDir === root || root.startsWith(outDir + sep)) {
  console.error(`[export] refusing to export into ${outDir} (would clobber the repo)`);
  process.exit(2);
}

// Directory names never exported (any depth).
const EXCLUDE_DIRS = new Set([
  '.git', 'node_modules', 'dist', '.wrangler', 'qa-screenshots',
  'backups', 'dist-community', 'coverage', '.turbo',
]);
// Repo-relative path prefixes never exported (pro code + pro surface).
const EXCLUDE_PREFIXES = [
  'apps/api/src/pro/',                  // pro API routes
  'apps/web/src/pro/',                  // pro web pages
  'docs/',                              // pro engineering docs (full API)
  'apps/api/drizzle/migrations/pro/',   // pro migration chain
  'apps/api/drizzle/meta/',             // pro chain journal
  '.github/workflows/',                 // sync PAT lacks workflow scope
];
// Repo-relative paths never exported.
const EXCLUDE_PATHS = new Set([
  'apps/api/src/db/schema.pro.ts',      // pro schema
  'apps/api/wrangler.pro.toml',         // pro deployment config
  'MUSE-AI-START-PROMPT.txt',          // internal working notes
  'README.md',                          // replaced by generated community README
  // Pro-only tests (kept: community-core.test.ts + core web tests).
  'apps/api/test/api.test.ts',
  'apps/api/test/phase2.test.ts',
  'apps/api/test/profile.test.ts',
  'apps/api/test/billing-tickets.test.ts',
  'apps/api/test/pro-security.test.ts',
  'apps/api/test/admin-roles.test.ts',
  'apps/api/test/byos.test.ts',
  'apps/api/test/feature-extras.test.ts',
  'apps/api/test/shared-vaults.test.ts',
  'apps/api/test/claim-rollback.test.ts',
  'apps/web/test/plans.test.ts',
  'apps/web/test/feature-gate.test.ts',
  'apps/web/test/share-import.test.ts',
  'apps/web/test/convenience.test.ts',
  'apps/web/test/local-prefs.test.ts',
  'apps/web/test/closeout5.test.ts',
  // Pro platform-security tests (import src/pro modules).
  'apps/web/test/' + 'bio' + 'metric.test.ts',
  'apps/web/test/phase2-polish.test.ts',
  'apps/web/test/demo-transport.test.ts',
  'apps/web/test/polish-frontend.test.ts',
]);
// File suffixes never exported (local state / secrets / data).
const EXCLUDE_SUFFIXES = ['.sqlite', '.sqlite-journal', '.db', '.log', '.dev.vars'];
const EXCLUDE_NAMES = new Set(['.env', '.DS_Store']);

const outRel = relative(root, outDir);
function excluded(rel) {
  const posix = rel.split(sep).join('/');
  if (outRel && !outRel.startsWith('..') && (rel === outRel || rel.startsWith(outRel + sep))) return true;
  if (EXCLUDE_PATHS.has(posix)) return true;
  if (EXCLUDE_PREFIXES.some((p) => posix.startsWith(p) || p === posix + '/')) return true;
  // Top-level drizzle/*.sql is the live pro chain; community keeps
  // only drizzle/migrations/core/.
  if (/^apps\/api\/drizzle\/[^/]+\.sql$/.test(posix)) return true;
  const parts = rel.split(sep);
  if (parts.some((p) => EXCLUDE_DIRS.has(p))) return true;
  const base = parts[parts.length - 1];
  if (EXCLUDE_NAMES.has(base) || base.startsWith('.env.')) return true;
  return EXCLUDE_SUFFIXES.some((s) => base.endsWith(s));
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

let copied = 0;
(function copyTree(srcDir, destDir) {
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const src = join(srcDir, entry.name);
    const rel = relative(root, src);
    if (excluded(rel)) continue;
    const dest = join(destDir, entry.name);
    if (entry.isDirectory()) {
      mkdirSync(dest, { recursive: true });
      copyTree(src, dest);
    } else if (entry.isFile()) {
      copyFileSync(src, dest);
      copied++;
    }
    // symlinks/sockets are not exported
  }
})(root, outDir);

// ---- edition seams -> empty shells -------------------------------------
writeFileSync(join(outDir, 'apps/api/src/edition.ts'),
`// Edition seam (community): no pro routes exist in this tree.
// registerProRoutes is an empty shell; core flows run without the
// optional pro hooks (see core/context.ts ProHooks).
import type { App, ProContext } from './core/context.js';

export function registerProRoutes(_app: App, _ctx: ProContext) {}
`);
writeFileSync(join(outDir, 'apps/api/src/db/schema.ts'),
`// Community schema: core tables only (single-user subset).
export * from './schema.core.js';
`);
// Web registry: keep the feature/role interface, null the pro pages.
const registryPath = join(outDir, 'apps/web/src/lib/editionRegistry.ts');
const registry = readFileSync(registryPath, 'utf8');
const startMark = '// __FV_PRO_PAGES_START__';
const endMark = '// __FV_PRO_PAGES_END__';
if (registry.includes(startMark) && registry.includes(endMark)) {
  const shellBlock = `${startMark}
// Community export: pro pages do not exist in this tree.
import type { ComponentType } from 'react';
import type { AccountPayload } from '@facetvault/shared';

export const AdminPage: ComponentType | null = null;
export const BillingPage: ComponentType | null = null;
export const TicketsPage: ComponentType | null = null;
export const SharePage: ComponentType<{ theme: 'light' | 'dark'; onToggleTheme: () => void }> | null = null;
export const ShareModal: ComponentType<{
  account: AccountPayload; accountId?: string; open: boolean; onClose: () => void;
}> | null = null;
export const ShareEntryGate: ComponentType<{ children: ReactNode }> | null = null;
import type { ReactNode } from 'react';
export const LoginChallengeStep: ComponentType<{
  data: any; kek: CryptoKey;
  onDone: (data: any, kek: CryptoKey) => Promise<void>; onCancel: () => void;
}> | null = null;
export const AltResetEntry: ComponentType<{ onClick: () => void }> | null = null;
export const AltResetForm: ComponentType<{
  initialEmail: string; onDone: (message: string) => void; onCancel: () => void;
}> | null = null;
export const QuickUnlock: ComponentType<{
  user: { id: string; email: string }; onError: (message: string) => void;
  onAvailable?: (available: boolean) => void;
}> | null = null;
export const SecurityRowsTop: ComponentType | null = null;
export const SecurityRowAltReset: ComponentType | null = null;
export const VaultSecurityGate: ComponentType<{
  children: ReactNode; fallback: ReactNode;
}> | null = null;
export const proAuditLabels: Record<string, string> | null = null;
export interface ProSecurityCopy {
  onboardingStep: string;
  passwordChangedToast: string;
  auditIntro: string;
  recoveryCardWithCodes: string;
  recoveryCardCodeNote: string;
  recoveryCardExtraRowsHtml: string;
}
export const proSecurityCopy: ProSecurityCopy | null = null;
export const RecoveryCardExtraRow: ComponentType | null = null;
export const StorageCard: ComponentType | null = null;
export const StorageStatusBanner: ComponentType<{ replace?: boolean }> | null = null;
export const SharedVaultsNav: ComponentType<{ active: boolean }> | null = null;
export const SharedVaultsPage: ComponentType | null = null;
${endMark}`;
  writeFileSync(registryPath,
    registry.slice(0, registry.indexOf(startMark)) + shellBlock
    + registry.slice(registry.indexOf(endMark) + endMark.length));
} else if (!registry.includes('AdminPage: ComponentType | null = null')) {
  console.error('[export] editionRegistry.ts: pro-pages markers missing — cannot shell it');
  process.exit(1);
}

// Community wrangler becomes THE wrangler.toml in the export. On a
// re-export from a community tree it already is.
const communityToml = join(outDir, 'apps/api/wrangler.community.toml');
const exportToml = join(outDir, 'apps/api/wrangler.toml');
if (existsSync(communityToml)) {
  writeFileSync(exportToml, readFileSync(communityToml, 'utf8'));
  rmSync(communityToml);
} else if (!existsSync(exportToml)
  || !readFileSync(exportToml, 'utf8').includes('facetvault-personal-api')) {
  console.error('[export] no community wrangler config found — cannot export');
  process.exit(1);
}

// Feature registry: strip the pro module block(s) so the exported
// registry contains only the core modules (community defaults).
// Idempotent: a re-exported tree has no markers left to strip.
const featureRegistryPath = join(outDir, 'packages/features/src/registry.ts');
if (existsSync(featureRegistryPath)) {
  const src = readFileSync(featureRegistryPath, 'utf8');
  const stripped = src.replace(
    /[^\n]*__FV_PRO_MODULES_START__[^\n]*\n[\s\S]*?[^\n]*__FV_PRO_MODULES_END__[^\n]*\n/g, '');
  if (stripped.includes('__FV_PRO_MODULES_START__')
      || stripped.includes('__FV_PRO_MODULES_END__')) {
    console.error('[export] feature registry: pro-module markers unbalanced');
    process.exit(1);
  }
  writeFileSync(featureRegistryPath, stripped);
}

// The Pages proxy must never ship pointing at the hosted pro API:
// community self-hosters edit this one line to their own Worker.
const proxyPath = join(outDir, 'apps/web/public/_worker.js');
if (existsSync(proxyPath)) {
  const proxy = readFileSync(proxyPath, 'utf8').replace(
    /const API_ORIGIN = '[^']*';/,
    "const API_ORIGIN = 'https://facetvault-personal-api.YOUR-SUBDOMAIN.workers.dev'; // <-- set to your own Worker URL",
  );
  writeFileSync(proxyPath, proxy);
}

writeFileSync(join(outDir, 'README.md'), communityReadme());
writeFileSync(join(outDir, 'apps/api/drizzle/migrations/README'),
  communityMigrationsReadme());

// Scrub pro build scripts from the exported root package.json so the
// community tree never advertises a pro build it cannot run.
const pkgPath = join(outDir, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
delete pkg.scripts['build:pro:web'];
delete pkg.scripts['build:pro:api'];
pkg.scripts.build = 'pnpm build:community:web';
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

// ------------------------------------------------------------ verification
const failures = [];
const mustNotExist = [
  'apps/api/src/pro',
  'apps/web/src/pro',
  'apps/api/src/db/schema.pro.ts',
  'apps/api/drizzle/migrations/pro',
  'apps/api/wrangler.pro.toml',
  'apps/api/wrangler.community.toml',
  '.github/workflows',
  'docs',
  'apps/web/src/lib/' + 'bio' + 'metric.ts',
  'apps/web/src/lib/' + 'recovery' + 'Key.ts',
];
for (const p of mustNotExist) {
  if (existsSync(join(outDir, p))) failures.push(`pro path present in export: ${p}`);
}
const mustExist = [
  'apps/api/wrangler.toml',
  'apps/api/src/edition.ts', 'apps/api/src/db/schema.core.ts',
  'apps/api/drizzle/migrations/core/0000_init.sql',
  'packages/core-crypto/src/index.ts', 'packages/features/src/registry.ts',
  'scripts/export-community.mjs', 'README.md',
];
for (const p of mustExist) {
  if (!existsSync(join(outDir, p))) failures.push(`expected file missing in export: ${p}`);
}
const toml = existsSync(exportToml) ? readFileSync(exportToml, 'utf8') : '';
if (!toml.includes('name = "facetvault-personal-api"')) failures.push('export wrangler.toml is not personal-named');
if (!toml.includes('EDITION = "community"')) failures.push('export wrangler.toml lacks EDITION=community');
if (!toml.includes('migrations_dir = "drizzle/migrations/core"'))
  failures.push('export wrangler.toml migrations_dir is not the core chain');

// GATE: no pro keyword anywhere in the exported tree. Keywords are
// assembled dynamically so this script itself stays clean.
const GATE_KEYWORDS = [
  ['admin', 'roles'].join('_'),
  ['user', 'admin', 'roles'].join('_'),
  ['require', 'Permission'].join(''),
  ['redemption', 'codes'].join('_'),
  ['approve', 'upgrade'].join('-'),
  ['billing', 'config'].join('_'),
  ['plan', 'billing', 'tiers'].join('_'),
  // Feature-module gating surface (assembled dynamically below).
  ['plan', 'features'].join('_'),
  ['enabled', 'features', 'json'].join('_'),
  ['require', 'Feature'].join(''),
  ['FEATURE', 'LOCKED'].join('_'),
  ['locked', 'Feature', 'Display'].join(''),
  ['tiers', 'json'].join('_'),
  ['upgrade', 'Page', 'Enabled'].join(''),
  ['byos', 'Active'].join(''),
  ['byos', 'Ready'].join(''),
  ['byos', 'Grace', 'Days'].join(''),
  ['byos', 'Status'].join(''),
  ['byos', 'Provider'].join(''),
  ['exit', 'only'].join('_'),
  ['expired', 'at'].join('_'),
  ['default', 'Tier', 'Id'].join(''),
  ['user', 'feature', 'overrides'].join('_'),
  ['shared', 'vaults'].join('_'),
  ['shared', 'vault', 'members'].join('_'),
  ['shared', 'vault', 'items'].join('_'),
  ['wrapped', 'svk'].join('_'),
  ['max', 'shared', 'vaults'].join('_'),
  ['shared', 'Vault'].join(''),
  ['rotation', 'pending'].join('_'),
  ['rotation', 'Pending'].join(''),
  ['SHARED', 'ROTATION', 'PENDING'].join('_'),
  '共享' + '保险库',
  ['user', 'expiry', 'reminders'].join('_'),
  ['feature', 'Overrides'].join(''),
  ['expiry', 'sync'].join('/'),
  ['admin', 'audit', 'logs'].join('_'),
  [['web', 'authn'].join(''), 'credentials'].join('_'),
  // Platform security (second factor / recovery key / device unlock).
  // Precise identifiers only: account-level TOTP token storage in the
  // encrypted payload (totpSecret etc.) is core and must not trip.
  ['web', 'authn'].join(''), ['Web', 'Authn'].join(''),
  ['bio', 'metric'].join(''), ['Bio', 'metric'].join(''),
  ['recovery', 'wrapped', 'dek'].join('_'),
  ['recovery', 'Wrapped', 'Dek'].join(''),
  ['recovery', 'Verifier'].join(''),
  '/auth/' + '2fa', ['verify', '2fa'].join('-'),
  '/auth/' + ['recovery', 'key'].join('-'),
  ['mfa', 'Token'].join(''), ['requires', '2fa'].join(''),
  ['totp', 'secret', 'enc'].join('_'),
  ['totp', 'recovery', 'hashes'].join('_'),
  ['totp', 'enabled'].join('_'), ['force', '2fa'].join('_'),
  ['totp', 'Enabled'].join(''), ['has', 'Recovery', 'Key'].join(''),
  ['force', '2fa'].join(''), ['platform', '2fa'].join(''),
  ['recovery', 'Key'].join(''),
  ['user', 'security', 'pro'].join('_'),
  ['mfa', 'verify'].join('_'), ['mfa', 'enable'].join('_'),
  ['mfa', 'disable'].join('_'),
  ['recovery', 'key', 'set'].join('_'),
  ['recovery', 'key', 'remove'].join('_'),
  ['recovery', 'reset'].join('_'),
  // Chinese pro-security copy (account-TOTP wording stays core).
  '生物' + '识别', '恢复' + '密钥', '平台' + '两步', '快速' + '解锁',
  [['facetvault','pro','api'].join('-'), ['royfitz','798'].join('')].join('.'), ['royfitz', '798'].join(''),
];
for (const kw of GATE_KEYWORDS) {
  const hits = findInTree(outDir, kw);
  for (const hit of hits)
    failures.push(`gate keyword "${kw}" found in export: ${relative(outDir, hit)}`);
}

// The live pro database id must never ship in the community tree.
// (Skipped on re-export, where the source wrangler.toml is already
// the personal config with a placeholder id.)
const rootTomlPath = join(root, 'apps/api/wrangler.toml');
if (existsSync(rootTomlPath)) {
  const rootToml = readFileSync(rootTomlPath, 'utf8');
  const liveDbId = rootToml.match(/database_id\s*=\s*"([0-9a-f-]{36})"/)?.[1];
  if (liveDbId && !/^0+$/.test(liveDbId.replace(/-/g, ''))
    && !rootToml.includes('facetvault-personal-api')) {
    for (const hit of findInTree(outDir, liveDbId))
      failures.push(`live pro database_id found in export: ${relative(outDir, hit)}`);
  }
}

if (failures.length) {
  console.error('[export] verification FAILED:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`[export] community tree ready: ${outDir} (${copied} files copied, gate passed)`);

function findInTree(dir, needle) {
  const hits = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDE_DIRS.has(entry.name)) continue;
      hits.push(...findInTree(p, needle));
    } else if (entry.isFile() && statSync(p).size < 2_000_000) {
      try {
        if (readFileSync(p, 'utf8').includes(needle)) hits.push(p);
      } catch { /* binary */ }
    }
  }
  return hits;
}

function communityMigrationsReadme() {
  return `# FacetVault migrations (community)

The core migration chain lives in \`apps/api/drizzle/migrations/core/\`
(\`0000\`–\`0009\`, applied in filename order; \`migrations_dir\` in
\`apps/api/wrangler.toml\` points there). It creates only the
single-user core tables: system_settings, users, sessions,
vault_accounts, vault_identities, identity_accounts, vault_assets,
sync_tombstones, rate_limits, audit_logs.

Filenames match the upstream chain so histories stay aligned;
migrations that only touched multi-user tables are no-op comment
files here.

Rules: additive only (\`ADD COLUMN\` with defaults, new
tables/indexes, in-place \`UPDATE\` renames); never drop/rebuild a
table holding user data. D1 has no interactive transactions; app
code uses \`db.batch\`.
`;
}

function communityReadme() {
  return `# FacetVault Community（棱镜库 · 个人版）

零知识多身份密码与资产管理平台的社区/个人版：单用户自托管，全部
数据在浏览器端信封加密（DEK/KEK、AES-256-GCM + AAD），服务端只存密文。
本仓库由主仓库经 \`scripts/export-community.mjs\` 导出：Pro 代码已在
导出时物理删除（路由、页面、表结构、迁移链均不在本仓库内），
\`EDITION=community\` 单用户运行。

## Editions & naming（三版命名）

| Edition | 用途 | Pages (web) | Worker (api) | D1 |
| --- | --- | --- | --- | --- |
| demo | 纯前端演示（无后端） | \`facetvault-demo\` | — | — |
| community | 单用户自托管（本仓库） | \`facetvault-personal-web\` | \`facetvault-personal-api\` | \`facetvault-personal-db\` |
| pro | 托管多用户版（不在本仓库） | \`facetvault-pro-web\` | \`facetvault-pro-api\` | \`facetvault-pro-db\` |

## 本地开发

\`\`\`bash
pnpm install
pnpm --filter @facetvault/shared build
pnpm --filter @facetvault/core-crypto build
pnpm --filter @facetvault/features build
pnpm build:community:web     # 或 build:demo（纯前端演示）
pnpm --filter @facetvault/web dev
\`\`\`

## 自托管部署（Cloudflare 免费额度）

1. 建 D1：\`cd apps/api && wrangler d1 create facetvault-personal-db\`，
   把返回的 \`database_id\` 填入 \`apps/api/wrangler.toml\`，并把
   \`APP_BASE_URL\` 改为你的 Pages 域名。
2. 迁移：\`pnpm db:migrate:remote\`（本地调试用 \`pnpm db:migrate:local\`；
   core 迁移链见 \`apps/api/drizzle/migrations/README\`）。
3. Worker Secrets：\`JWT_SECRET\` / \`SERVER_ENCRYPTION_KEY\`
   （可选 Turnstile 密钥）。
4. 部署 API：\`cd apps/api && wrangler deploy\`（即
   \`facetvault-personal-api\`）；或在 Cloudflare 控制台用 Workers Builds
   绑定本仓库，部署命令 \`wrangler deploy -c apps/api/wrangler.toml\`。
5. 部署前端：先把 \`apps/web/public/_worker.js\` 里的 \`API_ORIGIN\`
   改成你自己的 Worker 地址（同源代理，登录 Cookie 才是一方；
   不要用跨域 \`VITE_API_BASE_URL\`，CSP 只放行同源）。再让 Pages
   绑定本仓库，构建命令 \`pnpm build:community:web\`，输出目录
   \`apps/web/dist\`，项目名 \`facetvault-personal-web\`。
6. Demo（可选）：Pages 项目 \`facetvault-demo\`，构建命令
   \`pnpm build:demo\`，无需 API/数据库。

备份：\`pnpm db:backup\` 导出 D1 到 \`backups/\`（含生产数据，勿提交 git）。

## 架构

- \`apps/web\` React + Vite + Tailwind + PWA，浏览器端 Web Crypto 信封加密
- \`apps/api\` Hono + Drizzle，Cloudflare Workers + D1（\`db.batch\`）
- \`packages/shared\` 前后端共享类型与契约
- \`packages/features\` 功能模块注册表（社区版仅核心模块）\n- \`packages/core-crypto\` DEK/KEK 信封、KDF、payload 迁移、.fvbackup 编解码
  （纯 TS + WebCrypto，含测试）

## 安全与离线

- 主密码是唯一根密钥，永不离开浏览器；服务端只保存密文。
- 离线应急包为零外部依赖单文件 HTML，断网双击输入主密码即可本地解密。
- 账号/身份/资产带递增 \`version\`，服务端原子 CAS；并发冲突保存为
  「冲突副本」，不静默覆盖。

## 第三方图标许可

内置服务品牌字形来自 [Simple Icons](https://simpleicons.org)（CC0 1.0）；
2FA 二维码本地识别使用 [jsQR](https://github.com/cozmo/jsQR)（Apache-2.0）。
品牌名称与商标归各自权利人所有。
`;
}
