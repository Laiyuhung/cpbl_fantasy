# CPBL Fantasy

中華職棒（CPBL）Fantasy 聯盟網站：玩家建立或加入聯盟、選秀、排陣容、交易、Waiver 競標，系統依中職真實賽事數據自動計分與排名，打一整個球季。

## 技術架構

| 層 | 使用 |
|---|---|
| 前端／後端 | Next.js 15（App Router）、React 19、Tailwind CSS；API 都在 `src/app/api` |
| 資料庫 | Supabase（PostgreSQL）：資料表、檢視表、函式、RLS，排程用 `pg_cron`，選秀室用 Realtime |
| 資料來源 | 中職官網（經 Scrape.do 代抓，見 `src/lib/server/domains/adminCpbl/cpblLive.js`） |
| 部署 | Cloudflare Workers（OpenNext，`@opennextjs/cloudflare`）；CI 會跑 `opennextjs-cloudflare build` 驗證能打包 |

```mermaid
flowchart LR
  B[瀏覽器] -->|頁面 / fetch| N[Next.js<br/>頁面 + API routes]
  N -->|service role| S[(Supabase<br/>PostgreSQL)]
  B -.->|anon key，只讀選秀即時資料| S
  C[pg_cron 排程] -->|HTTP，帶密鑰| N
  C -->|SQL 函式<br/>waiver／交易／配對／計分| S
  N -->|Scrape.do| W[中職官網]
```

排程（資料庫內）負責：即時抓取比賽、Waiver／交易結算、對戰換週與計分、聯盟生命週期、推播。詳見 [supabase/FUNCTIONS.md](supabase/FUNCTIONS.md)。

## 目錄結構

```
src/
  app/            頁面（App Router）與 API（src/app/api，約 150 支）
    admin/        站內管理員後台頁面
    league/       聯盟頁面（首頁、球員、Roster、選秀、對戰…）
  components/     共用 React 元件
  hooks/          React hooks
  lib/
    server/       只能在伺服器使用（含資料庫連線、權限檢查；檔案有 server-only）
    client/       只在瀏覽器使用（bootstrap 快取、anon 連線…）
    shared/       前後端都能用的純函式與常數
supabase/
  migrations/     資料庫變更（SQL，依檔名日期順序；**不會自動執行**，需手動到 Supabase SQL Editor 執行）
  sim/            模擬賽季的產生與清除腳本
scripts/          維運與測試腳本
tests/            單元測試（node --test）
docs/             文件
```

## 本機開發

需要 Node.js 22.19 以上（`package.json` 的 `engines`）。`.nvmrc` 寫 `22`（CI 的 `setup-node` 會裝最新的 22.x，自動拿到安全更新；本機用 nvm／fnm 的話請確認裝的是 22.19 以上，`nvm install 22 && nvm use`）。

```bash
npm install
cp .env.example .env.local   # 依 .env.example 的說明填值（哪些必填、哪些只有腳本用）
npm run dev                  # http://localhost:3000
```

> ⚠️ 開發用的 Supabase 若是**正式資料庫**，請不要對它做批次寫入或刪除。建議用 Supabase CLI 的本機資料庫（`supabase start`）加上 schema 檔與 `supabase/sim/` 的模擬資料。

### 環境變數（只列名稱，值請向維護者索取）

| 名稱 | 說明 | 公開？ |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase 連線（anon，前端用） | 是 |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role（只在伺服器端，會略過 RLS） | **機密** |
| `SESSION_SECRET` | 登入 session 簽章密鑰，**正式環境必設、至少 32 字元**（未設定時登入會失敗；只有本機開發／測試才會退回 service role key） | **機密** |
| `NEXT_PUBLIC_BASE_URL` | 網站網址 | 是 |
| `EMAIL_USER`、`EMAIL_PASS` | 寄信（nodemailer）帳號 | **機密** |
| `CPBL_INGEST_SECRET` | 排程呼叫 `/api/cron/*` 的密鑰 | **機密** |
| `SCRAPE_DO_TOKEN`、`CPBL_FETCH_VIA` | 代抓中職官網的服務與模式 | 前者**機密** |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`、`VAPID_PUBLIC_KEY`、`VAPID_SUBJECT` | 網頁推播（公開部分） | 是 |
| `VAPID_PRIVATE_KEY` | 網頁推播私鑰 | **機密** |
| 選用：`MAINTENANCE_BYPASS`、`ENABLE_SIM_DATES`、`SCRAPE_DO_TOKEN_TTL_MS` | 維護模式略過、模擬賽季日期、token 快取毫秒數（預設 2700000＝45 分鐘） | — |

`.env.local` 與 `.dev.vars`（Cloudflare 本機預覽 `npm run preview` 才需要，自己建立，沒有範例檔）不可提交（已在 `.gitignore`）。

### 常用指令

| 指令 | 說明 |
|---|---|
| `npm run dev` | 開發伺服器（Turbopack） |
| `npm run build` / `npm start` | 正式建置與啟動 |
| `npm run lint` | ESLint（目前 0 錯誤、有警告） |
| `npm test` | 單元測試（`tests/`） |
| `npm run test:contracts` | API 契約測試（隔離的假資料庫，不連真實服務） |
| `npm run test:atomicity` / `npm run test:push-instant` | 加退人、Waiver 等流程的原子性測試／即時推播測試（腳本在 `scripts/atomicity-382/`、`scripts/push-instant-387/`） |
| `npm run api:sweep -- snapshot <檔案>` / `compare <檔案>` | API 契約掃描：重構前存基準、重構後比對（需設定 `SWEEP_MANAGER_NAME`，只打 GET） |
| `node --no-warnings --conditions=react-server scripts/test-live-sync.mjs` | 即時同步測試（記憶體假資料庫，不碰正式資料庫） |
| `npm run cpbl:ingest -- --dry-run` | 列出會抓哪些比賽（不打官網） |
| `npm run rating:preseason` | 玩家積分開啟前的唯讀檢查（#498；需要 `.env.local` 的 `SUPABASE_DB_URL`，寫到檔案用 `npm run --silent rating:preseason -- --out report.md`，`--silent` 讓 npm 不回顯指令） |
| `node scripts/gen-api-list.mjs` | 重新產生 [docs/api-routes.md](docs/api-routes.md) |
| `node scripts/gen-route-map.mjs` | 重新產生 [docs/architecture/route-map.md](docs/architecture/route-map.md)（API route 與領域的對照，有測試檢查是否過期） |
| `npm run preview` / `npm run deploy` | Cloudflare 本機預覽／部署（需要 Cloudflare 帳號；Windows 上 OpenNext 不完全相容，建議用 WSL 或交給 Cloudflare Workers Builds 在 Linux 上建置） |

> 載入了 `server-only` 模組的 Node 腳本需要 `--conditions=react-server`。

## 部署

- **正式站**：Cloudflare Workers，使用 `@opennextjs/cloudflare`（`wrangler.jsonc`、`open-next.config.ts`；網址見 `wrangler.jsonc` 的 `NEXT_PUBLIC_BASE_URL`）。repo 內已沒有 `vercel.json`，早期的 Vercel 部署與相關設定已不使用。
  - 公開變數寫在 `wrangler.jsonc` 的 `vars`（`keep_vars: true`），**機密變數用 Secret 設定**，不要寫進檔案。
  - 部署會清掉儀表板上「Variable」類型的變數，只有 Secret 會保留。
- 資料庫變更：`supabase/migrations/*.sql` 要手動執行；執行前請先備份並先在測試環境驗證。
- **部署後 smoke test（使用教學）**：正式站沒有設 incremental cache，建置時預先產生的動態路由頁在 Worker 上讀不到（曾讓 `/guide/<章節>` 全部 404，#479）。部署後請逐章確認：
  ```bash
  node scripts/guide-smoke.mjs https://<正式站網址>
  ```
  會檢查 `/guide` 與每個章節都回 200、不存在的章節回 404（只打 GET，不需要登入）。全部符合預期時結束代碼為 0。`tests/guide-deploy-safe.test.mjs` 也會擋掉 `dynamicParams = false` 與沒說明理由的 `generateStaticParams`。

## 文件

| 文件 | 內容 |
|---|---|
| [CHECKLIST.md](CHECKLIST.md) | 開發紀錄與待辦（每次改動都會記錄） |
| [docs/api-routes.md](docs/api-routes.md) | 所有 API 一覽（自動產生） |
| [docs/api-naming.md](docs/api-naming.md) | API 命名規則與不可改名清單 |
| [docs/ADMIN_CONTROLS.md](docs/ADMIN_CONTROLS.md) | 後台管理開關說明 |
| [docs/MAINTENANCE_MODE.md](docs/MAINTENANCE_MODE.md) | 維護模式 |
| [docs/NOTIFICATIONS.md](docs/NOTIFICATIONS.md) | 站內通知與推播 |
| [supabase/FUNCTIONS.md](supabase/FUNCTIONS.md) | 資料庫函式與排程 |
| [supabase/PLAYOFF_DESIGN.md](supabase/PLAYOFF_DESIGN.md) | 季後賽設計 |

## 貢獻

重構工作依 GitHub Issues（#3–#15）分批進行；每個 PR 請附前後對照的測試結果，並遵守 [API 命名規則](docs/api-naming.md)。
