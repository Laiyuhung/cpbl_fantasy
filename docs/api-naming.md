# API 與路徑命名規則

## 新的 API 一律遵守
1. **網址用 kebab-case**：`/api/league-settings`、`/api/waiver-claims`（不要 `waiver_claims`、`playerStats`、`getCurrentWeek`）。
2. **資源導向**：網址是名詞（`/api/trade`、`/api/league/[leagueId]/roster`），動作靠 HTTP 方法（GET 讀、POST 新增、PUT／PATCH 修改、DELETE 刪除）。不要把動詞放進網址（`getXxx`、`xxx-insert`）。
3. **後台 API 放在 `/api/admin/` 底下**，並用 `requireSiteAdmin()` 擋人（見 `src/lib/server/auth.js`）。
4. **回應格式**：成功 `{ success: true, ...資料 }`，失敗 `{ success: false, error: '中文訊息' }` + 對應狀態碼；用 `withApi`／`ApiError`（`src/lib/server/handler.js`）。錯誤不得包含資料庫原始訊息。
5. 動態參數用 `[leagueId]`、`[managerId]` 這類**有語意的名稱**，不要 `[id]`。

## 不可改名的網址（寫死在資料庫或外部）
這些網址被資料庫排程（pg_cron）或資料庫函式用 HTTP 呼叫，改名必須和資料庫 migration 同時進行：

| 網址 | 呼叫者 |
|---|---|
| `/api/cron/cpbl-ingest` | 資料庫排程（`cpbl_live_tick`、`cpbl_backfill_tick`），每分鐘 |
| `/api/cron/notify-push` | 資料庫排程（`notify_push_tick`），每分鐘 |

註：選秀自動選人（`draft_choose_player`）不是用 HTTP 呼叫 `/api/league/[leagueId]/rankings`，而是 SQL 函式自己用同樣的算法（各項 Z 分數 × 權重加總）重算一次排名，所以改 rankings 的算法時要同步檢查該函式。

此外，Service Worker（`public/`）與推播通知裡的連結也是寫死的網址；改網址前先全專案搜尋舊網址。

## 目前尚未符合的舊命名（之後分批改，舊網址保留轉接一段時間）
- snake_case：`/api/waiver_claims`、`/api/create_league…`、`/api/pitcher_…`（已刪）
- camelCase：`/api/playerStats`、`/api/playerslist`
- 頁面：`/create_league`、`/public_league`、`/edit_league_settings`、`/league/[leagueId]/edit_league_settings`

改名時：頁面用 `next.config.mjs` 的 `redirects`（308），API 在舊路徑放一支轉接 route（內部呼叫同一個處理函式）。完整現有 API 列表見 [api-routes.md](api-routes.md)。
