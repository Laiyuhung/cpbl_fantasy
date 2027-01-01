# 通知系統說明

站內通知（鈴鐺）＋手機／電腦推播（Web Push）。聯盟內的事件由**資料庫觸發器**自動產生通知，不用改任何 API。

相關檔案：`supabase/migrations/20270103_notifications.sql`（本體）、`20270106_notifications_master_switch.sql`（總開關）、`src/lib/server/push.js`、`src/app/api/notifications/*`、`src/app/api/cron/notify-push`、`src/components/NotificationBell.js`、`src/app/notifications/*`、`public/sw.js`。

## 整體流程

```
事件發生（交易、Waiver、球員異動、加入申請）
   │  資料庫觸發器
   ▼
notify_one() ──→ 寫進 notifications（先檢查：總開關、個人偏好、靜音聯盟）
   │
   ├─ 站內：導覽列鈴鐺每 60 秒問 /api/notifications/count，顯示未讀數；點進 /notifications 看列表
   │
   └─ 推播：交易提交後資料庫立刻喚起（即時，見下方「即時推播」）；另有 pg_cron 每分鐘 notify_push_tick()（備援）
              有「還沒推播、收件人有訂閱」的通知 → 呼叫 /api/cron/notify-push
              → flushPendingPushes() 用 VAPID 金鑰送到每個裝置（public/sw.js 負責顯示、點下去開連結）
```

## 什麼事件會通知誰

| 種類 `kind` | 事件 | 收件人 |
|---|---|---|
| `trade` 交易 | 收到提案、對方接受／拒絕／撤回、審核否決、自動取消（陣容超限／過交易截止日）、交易成立 | 交易雙方 |
| `waiver` | 我的 Waiver 申請成功／失敗（附原因：順位較低、每週上限、陣容超限、要釋出的球員不在陣容、交易中、一軍球員在 NA 等） | 申請人 |
| `move` 球員異動 | 聯盟內有人新增、釋出、Waiver 取得球員；別人的交易成立 | 聯盟其他成員（不含動作的人） |
| `league` 聯盟 | 有人申請加入公開聯盟（通知聯盟管理員）、加入申請核准／未通過、續開聯盟的邀請與提醒 | 管理員／申請人／被邀請的人 |
| `draft` 選秀 | 輪到你選秀（「第 P 順位（第 R 輪），你有 N 分鐘可以選，時間到自動選秀」）、再 3 順位就輪到你（「你是第 P 順位（第 R 輪），現在輪到第 C 順位，可以先準備」）；文字在資料庫函式 `draft_notify_progress`（20270185） | 該隊經理人 |
| `draft` 選秀（手動登錄） | 管理員開始／送出／放棄手動登錄；登錄期限提醒（期限前 7 天起每天（20270184）、當天，逾期第 2／4／6 天，硬停止前 1 天與當天，排程 offline-draft-reminders 每天 09:00） | 開始、送出：聯盟所有成員；放棄與期限提醒：管理員與共同管理員 |
| `highlight` 球員表現 | 你持有的球員比賽中三振達 7 次（投手）或打出全壘打（打者），每場每人只通知一次 | 持有該球員的經理人 |
| `system` 系統 | 測試推播（通知設定頁的「送一則測試通知」） | 自己 |

**種類的唯一清單在 `src/lib/shared/notificationKinds.js`**（通知頁、偏好設定 API、說明頁都讀它；新增一種要在這裡加一筆，並在 `notification_prefs` 加同名布林欄位）。應用程式端發通知用 `src/lib/server/notify.js` 的 `notify()`（呼叫 `notify_one`）；批次用 `notify_many`。

資料來源觸發器：`transactions`、`pending_trade`、`waiver_claims`、`league_join_requests`。觸發器內的任何錯誤都會被吞掉，**不會影響原本的交易、Waiver 流程**。

## 使用者怎麼控制（/notifications → 設定）

- 每種類別（交易／Waiver／球員異動／聯盟／選秀／球員表現）可各自開關
- 可以靜音某個聯盟（站內與推播都不會有）
- 推播總開關；這台裝置是否已開啟推播
- iPhone／iPad 要先「加到主畫面」才能收推播（教學頁：`/notifications/guide`）
- 列表可以全部標為已讀、清除已讀

## 資料表

| 表 | 內容 |
|---|---|
| `notifications` | 每人一筆：收件人、聯盟、種類、標題、內文、連結、`read_at`（已讀）、`pushed_at`（推播時間）、`dedupe_key`（避免重複） |
| `notification_prefs` | 每人的偏好（各類別開關、`push_enabled`、`muted_league_ids`） |
| `push_subscriptions` | 每個裝置一筆推播訂閱 |

通知只保留 60 天（排程 `notifications-purge` 每天清一次）。三張表都開了 RLS 且只有後端（service role）能讀寫。

## 排程與環境

- 排程 `notify-push`：每分鐘 `notify_push_tick()`，沒有要推的通知就什麼都不做（不呼叫網站）。這是備援；一般情況由 `trg_notify_push_wake` 在交易提交後立即喚起（#387）。
- Supabase Vault：`cpbl_app_url`（網站網址）、`cpbl_cron_secret`（必須等於網站環境變數 `CPBL_INGEST_SECRET`）。
- 網站環境變數：`VAPID_PUBLIC_KEY`（或 `NEXT_PUBLIC_VAPID_PUBLIC_KEY`）、`VAPID_PRIVATE_KEY`、`VAPID_SUBJECT`。**沒設定時整個推播略過，站內通知照常**。
- 推播對方回 404／410（解除安裝、清除網站資料）→ 自動刪掉那個訂閱；收件人關掉推播或沒有訂閱 → 直接標記已處理，不重試。

## 即時推播（#387）：交易提交後盡快發送，每分鐘排程當備援

一般通知（交易、Waiver、球員異動、聯盟、選秀、球員表現）原本等每分鐘 `notify_push_tick()` 才喚起發送，光等下一輪就可能接近一分鐘。現在通知寫入的交易**提交之後**，資料庫立刻喚起同一個發送端點：

```
產生通知的交易（網站 API 或資料庫排程，例如 Waiver 結算、選秀自動選人）
   │  insert into notifications（notify_one／notify_many／觸發器）
   ▼
語句層級觸發器 trg_notify_push_wake（20270160）
   │  需要推播才喚起（有未推播、收件人有訂閱、沒關推播）；同一個交易只喚起一次
   │  net.http_get → 先進 net.http_request_queue（和這個交易同一個交易）
   ▼
交易提交 ──→ pg_net 背景 worker 送出請求（回滾：佇列那一列一起消失，不送）
   ▼
GET /api/cron/notify-push（驗證 CPBL_INGEST_SECRET）→ drainPendingPushes()
   → claim_pending_pushes 認領 → flushPendingPushes 送到各裝置
```

- **不拖慢業務、不影響交易**：觸發器只做一次佇列寫入，不等網站回應；一般的喚起失敗（Vault 沒設定、pg_net 異常）都被吞掉，通知照常寫入（使用者取消查詢等會中止整個交易的情況除外）。
- **回滾不誤發**：pg_net 的請求在交易內進佇列、提交後才送；回滾的通知不存在，喚起請求也不存在。
- **喚起次數受控**：語句層級（`notify_many` 一批一次）＋交易層級去重（交易內的設定值 `cpbl.push_wake`）→ **每個產生通知的交易最多一次**，不是每筆通知一次。發送端 `drainPendingPushes`（`push.js`）每個執行個體同一時間只跑一輪：進行中又來的喚起只記「結束前補一輪」並立刻回 `coalesced`；一輪處理滿 200 筆就接著認領下一批（最多 5 輪、20 秒預算），不必等下一分鐘。
- **不重複發送**：保證仍是 `claim_pending_pushes`（`for update skip locked`，認領同時填 `pushed_at`）。即時流程與每分鐘排程同時執行時，同一則通知只會被其中一邊認領；多裝置在發送端展開（一次認領、每個訂閱各送一次）。
- **權限與開關不變**：端點仍要 `CPBL_INGEST_SECRET`（沒帶／錯誤 401）；`notifications_enabled` 總開關關閉時不產生通知，也就不會喚起；個人類別／靜音聯盟在 `notify_one` 就擋掉；`push_enabled = false` 或沒有訂閱不喚起（`claim_pending_pushes` 也會把這種通知直接標成已處理）。

### 兩種「沒送到」的情境（不要混在一起）

| 情境 | 通知狀態 | 會自動補送嗎 |
|---|---|---|
| **喚起失敗**：pg_net 請求沒送達、網站暫時掛掉／被限流／逾時，或排空輪數、時間預算用完 | `pushed_at` 仍是空的（還沒被認領），或被放回（`pushed_at` 設回 null） | **會**：下一分鐘的 `notify_push_tick()` 會看到未推播的通知再喚起（1 天內） |
| **認領後中斷**：`claim_pending_pushes` 已經填了 `pushed_at`，之後程序當掉／Worker 被中止，且沒放回 | `pushed_at` 已填 | **不會**：設計取捨是「最多送一次」，避免重複推播。站內通知（鈴鐺）仍在，只是那一則沒有推播 |

不要為了「補送」去清 `pushed_at`：無法分辨哪些已經送到裝置，會造成重複推播。

### 部署

1. 在 Supabase 執行 `supabase/migrations/20270160_push_instant_wake.sql`（整份一次、可重複執行）。需要既有的 Vault 設定 `cpbl_app_url`、`cpbl_cron_secret`（每分鐘排程本來就在用）。
2. 網站程式（`push.js` 的 `drainPendingPushes`、`/api/cron/notify-push`）和 SQL 沒有先後順序限制：只部署程式＝端點行為多了排空與單一航班；只套 SQL＝舊端點也能被喚起。
3. 套用後的檢查：`select tgname from pg_trigger where tgrelid = 'public.notifications'::regclass and not tgisinternal;` 應有 `trg_notify_push_wake`。

### 停用即時流程／回退到每分鐘排程

- **暫時停用**（不必改程式、立即生效）：`insert into system_settings (key, value_bool) values ('push_instant_enabled', false) on conflict (key) do update set value_bool = false;`；恢復：改成 `true` 或刪掉那一列（沒有這一列＝開啟）。
- **完全移除**：執行 `supabase/rollbacks/rollback_push_instant_wake.sql`（刪觸發器與函式）。每分鐘排程一直都在，不受影響。
- 排空與單一航班（`drainPendingPushes`）只影響端點被打得多頻繁時的行為，對每分鐘排程沒有副作用，不需要另外停用。

### 驗證與量測

- 單元測試：`tests/push-flush.test.mjs`（排空、單一航班、輪數上限、時間預算、推播服務變慢、密鑰驗證順序）。
- 資料庫行為（隔離 schema，不碰正式資料、不向任何人推播）：`npm run test:push-instant`（`scripts/push-instant-387/run.mjs`）——回滾、savepoint 回滾、批次、同交易多語句、多裝置、不需要推播、停用開關、喚起失敗被吞掉、10 個併發交易，並量「提交 → pg_net 送出請求」的延遲。
- 端對端延遲（正式庫上的觸發器 → 網站端點）：`scripts/push-instant-387/measure.mjs`。腳本會臨時建立一個**沒有密碼、沒有信箱、沒人能登入**的專用帳號，只掛一個假的訂閱端點（`.invalid`，不會有真人收到），量完整個帳號刪除（通知與訂閱隨外鍵一起刪）。量的是「呼叫 `notify_one`／`notify_many` 之前取的資料庫時間 → 被認領（`notifications.pushed_at`）」，也就是通知函式呼叫前至認領的延遲；認領發生在查訂閱、偏好並分批發送**之前**，所以不是每一筆實際送出的時間。手機實際顯示時間要另外實測（電腦可用 Chrome DevTools → Application → Push messaging 看 `Push message received` 的毫秒時間；網路、離線、系統省電都會延後，不保證 5 秒內）。

## 總開關（管理員關閉所有人的通知）

後台 `/admin/notifications`（只有網站管理員）。旗標存在 `system_settings.notifications_enabled`，**沒有這一列＝開啟**。

關閉時：

- 所有觸發器經過的 `notify_one()` 直接 return → 交易、Waiver、球員異動、聯盟管理都**不再產生新通知**
- `notify_push_tick()` 不再呼叫推播
- 已經存在的通知不會被刪，使用者仍看得到；關閉期間發生的事**不會補發**
- 重新開啟後，1 天內還沒推播出去的舊通知會被推播
- 交易、Waiver 等原本的功能完全不受影響

## 還沒做的

見 `CHECKLIST.md`：選秀輪到你了、陣容即將鎖定提醒、聯盟公告／邀請；點通知跳到更細的頁面。資料庫已有 `notify_one`／`notify_league_members` 可直接呼叫。

## 還原

- 總開關：`supabase/migrations/rollback_notifications_master_switch.sql`
- 整個通知系統：`supabase/migrations/rollback_notifications.sql`
