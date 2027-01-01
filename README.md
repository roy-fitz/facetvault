# FacetVault Community（棱镜库 · 个人版）

零知识多身份密码与资产管理平台的社区/个人版：单用户自托管，全部
数据在浏览器端信封加密（DEK/KEK、AES-256-GCM + AAD），服务端只存密文。
本仓库由主仓库经 `scripts/export-community.mjs` 导出：Pro 代码已在
导出时物理删除（路由、页面、表结构、迁移链均不在本仓库内），
`EDITION=community` 单用户运行。

## Editions & naming（三版命名）

| Edition | 用途 | Pages (web) | Worker (api) | D1 |
| --- | --- | --- | --- | --- |
| demo | 纯前端演示（无后端） | `facetvault-demo` | — | — |
| community | 单用户自托管（本仓库） | `facetvault-personal-web` | `facetvault-personal-api` | `facetvault-personal-db` |
| pro | 托管多用户版（不在本仓库） | `facetvault-pro-web` | `facetvault-pro-api` | `facetvault-pro-db` |

## 本地开发

```bash
pnpm install
pnpm --filter @facetvault/shared build
pnpm --filter @facetvault/core-crypto build
pnpm --filter @facetvault/features build
pnpm build:community:web     # 或 build:demo（纯前端演示）
pnpm --filter @facetvault/web dev
```

## 自托管部署（Cloudflare 免费额度）

1. 建 D1：`cd apps/api && wrangler d1 create facetvault-personal-db`，
   把返回的 `database_id` 填入 `apps/api/wrangler.toml`，并把
   `APP_BASE_URL` 改为你的 Pages 域名。
2. 迁移：`pnpm db:migrate:remote`（本地调试用 `pnpm db:migrate:local`；
   core 迁移链见 `apps/api/drizzle/migrations/README`）。
3. Worker Secrets：`JWT_SECRET` / `SERVER_ENCRYPTION_KEY`
   （可选 Turnstile 密钥）。
4. 部署 API：`cd apps/api && wrangler deploy`（即
   `facetvault-personal-api`）；或在 Cloudflare 控制台用 Workers Builds
   绑定本仓库，部署命令 `wrangler deploy -c apps/api/wrangler.toml`。
5. 部署前端：先把 `apps/web/public/_worker.js` 里的 `API_ORIGIN`
   改成你自己的 Worker 地址（同源代理，登录 Cookie 才是一方；
   不要用跨域 `VITE_API_BASE_URL`，CSP 只放行同源）。再让 Pages
   绑定本仓库，构建命令 `pnpm build:community:web`，输出目录
   `apps/web/dist`，项目名 `facetvault-personal-web`。
6. Demo（可选）：Pages 项目 `facetvault-demo`，构建命令
   `pnpm build:demo`，无需 API/数据库。

备份：`pnpm db:backup` 导出 D1 到 `backups/`（含生产数据，勿提交 git）。

## 架构

- `apps/web` React + Vite + Tailwind + PWA，浏览器端 Web Crypto 信封加密
- `apps/api` Hono + Drizzle，Cloudflare Workers + D1（`db.batch`）
- `packages/shared` 前后端共享类型与契约
- `packages/features` 功能模块注册表（社区版仅核心模块）
- `packages/core-crypto` DEK/KEK 信封、KDF、payload 迁移、.fvbackup 编解码
  （纯 TS + WebCrypto，含测试）

## 安全与离线

- 主密码是唯一根密钥，永不离开浏览器；服务端只保存密文。
- 离线应急包为零外部依赖单文件 HTML，断网双击输入主密码即可本地解密。
- 账号/身份/资产带递增 `version`，服务端原子 CAS；并发冲突保存为
  「冲突副本」，不静默覆盖。

## 第三方图标许可

内置服务品牌字形来自 [Simple Icons](https://simpleicons.org)（CC0 1.0）；
2FA 二维码本地识别使用 [jsQR](https://github.com/cozmo/jsQR)（Apache-2.0）。
品牌名称与商标归各自权利人所有。
