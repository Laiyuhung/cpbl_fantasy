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
   └─ 推播：pg_cron 每分鐘 notify_push_tick()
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
| `draft` 選秀 | 輪到你選秀、再 3 手就輪到你 | 該隊經理人 |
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

- 排程 `notify-push`：每分鐘 `notify_push_tick()`，沒有要推的通知就什麼都不做（不呼叫網站）。
- Supabase Vault：`cpbl_app_url`（網站網址）、`cpbl_cron_secret`（必須等於網站環境變數 `CPBL_INGEST_SECRET`）。
- 網站環境變數：`VAPID_PUBLIC_KEY`（或 `NEXT_PUBLIC_VAPID_PUBLIC_KEY`）、`VAPID_PRIVATE_KEY`、`VAPID_SUBJECT`。**沒設定時整個推播略過，站內通知照常**。
- 推播對方回 404／410（解除安裝、清除網站資料）→ 自動刪掉那個訂閱；收件人關掉推播或沒有訂閱 → 直接標記已處理，不重試。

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
