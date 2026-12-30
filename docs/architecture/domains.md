# 照領域切分的架構規範（ADR）

狀態：採用中（逐領域遷移）　｜　對照表：[route-map.md](route-map.md)（每支 API 屬於哪個領域、誰能呼叫）

## 為什麼要定這份規範
- route 依網址平鋪（`api/league/[leagueId]/*` 44 支、`api/admin/*` 39 支），同一個業務（例如加人丟人）的邏輯散在 `ownership`、`transaction/add-drop`、`roster/move` 和 `lib/server/rosterTransactions.js`。
- `src/lib/server` 55 個檔平鋪；route 裡有 654 個 `.from()`，`lib/server` 裡 192 個。
- 沒有規則說新功能該放哪、誰可以 import 誰，新增功能時只能照最近的檔案複製，重複與不一致（#94、#95、#97）就是這樣長出來的。

## 領域清單
| 領域 | 範圍 |
|---|---|
| `trade` | 交易提案、回應、否決、清單 |
| `roster` | 加人／丟人／名單移動、acquisitions、異動紀錄、每週上限 |
| `draft` | 選秀室：初始化、狀態、選人、願望清單、結果、重置 |
| `offlineDraft` | 手動登錄選秀（離線登錄）：登錄狀態、開始、儲存草稿、送出、放棄（#503／#511） |
| `matchup` | 對戰、對戰統計、今日 box |
| `standings` | 排名、戰績、季後賽、紀錄簿、最終名次 |
| `membership` | 成員、角色、邀請、加入申請、續約 |
| `leagueRead` | 聯盟的讀取聚合（`[leagueId]` 與各 `*-bootstrap`） |
| `player` | 球員資料與統計 |
| `adminCpbl` | 後台：CPBL 資料匯入與數據登錄 |
| `adminLeague` | 後台：聯盟與經理管理 |
| `adminSystem` | 後台：系統開關與季別設定 |
| `adminContent` | 後台：公告、回饋、照片隱私 |

其餘（account、home、notifications、schedule、leagueSettings、cron）先照 [route-map.md](route-map.md) 的分組放著，輪到時再決定是否獨立成領域。

## 目錄結構
```
src/lib/server/domains/<領域>/
  index.js     對外唯一入口：只 export 其他地方可以呼叫的函式（route 與其他領域只能 import 這個檔）
  service.js   業務規則：驗證、判斷、串流程；不直接寫 .from()
  repo.js      資料存取：所有 supabaseAdmin 的 .from()／.rpc() 都在這裡
  schema.js    （需要時）請求內容的驗證規則（用 lib/server/validate.js 的規格）
src/lib/client/api/<領域>.js   前端對應的 API 模組（打哪支網址、帶什麼參數，底層用 apiFetch）
```
`client/api/` 底下的模組都建在 `src/lib/client/apiFetch.js` 上（JSON 序列化、逾時、安全解析、中文錯誤 `ApiClientError`、401 集中導去登入頁）。已搬入：`trade.js`、`roster.js`、`draft.js`、`matchup.js`、`standings.js`、`membership.js`（原 `leaguesClient.js`）。

## 依賴方向
```
route → 領域 index.js → service → repo → supabaseAdmin
                         ↘ lib/shared（純函式、常數；前後端共用）
```
1. 領域之間**只能透過對方的 `index.js`**；不能 import 對方的 `service.js`／`repo.js`。
2. `repo.js` 不 import `service.js`；`service.js` 不 import route。
3. `lib/shared` 不 import 任何 server 或 client 程式。
4. route 只做三件事：`withApi(handler, { access })` 宣告誰能呼叫、解析請求（`parseBody`／`parseQuery`）、呼叫一個領域函式後回傳。**已遷移的 route 不直接 import `supabaseAdmin`。**
5. 前端頁面與元件只呼叫 `client/api/<領域>.js`（或過渡期的 `*Client.js`），不自己寫 `fetch('/api/...')` 字串。

## 錯誤與回應
- service／repo 用 `throw new ApiError(status, message)`（`lib/shared/apiError.js`）；route 的 `withApi` 統一轉成 `{ success:false, error }`。不要在底層回傳 `{ errorResponse }` 這類 HTTP 物件。
- 訊息是給使用者看的中文；技術細節只寫進 log。

## 遷移方式
- 一次遷一個領域，一個領域一個 PR，**行為不變**：遷移前後用同一組請求比對回應（本專案做過的「舊／新比對」腳本與 twin worktree 流程），比對沒有差異才合併。
- 順序：先做 `trade`（5 支、已用 withApi，當範本，見 D03），工具把關（ESLint，見 D04）後，再依 route-map 的支數與風險由小到大：`player`、`matchup`、`membership`、`standings`、`draft`、`roster`、`leagueRead`，最後是 admin 四個領域。
- 還沒遷移的 route 維持現狀，不要為了規範而順手重寫。
- 遷移某領域的同時，把該領域前端頁面裡的直接 `fetch('/api/...')` 換成 `client/api/<領域>.js`，並把 D04 的 lint 規則對該領域升為 error（在 `eslint.config.mjs` 的 `CLIENT_API_DOMAINS` 加上該領域的網址）。

## 新功能怎麼放
1. 先在 [route-map.md](route-map.md) 找它屬於哪個領域。
2. 該領域已遷移 → 照 `domains/trade/` 的寫法；還沒遷移 → 在原位置加，但資料存取與規則寫成獨立函式，方便之後搬。
3. 跨領域需求 → 呼叫對方 `index.js` 的函式；沒有就到那個領域新增一個，不要直接伸手拿別人的 repo。

## 維護
`docs/architecture/route-map.md` 由 `node scripts/gen-route-map.mjs` 產生；新增或搬動 route 後重新執行並一起提交。
