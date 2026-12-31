# 同一條規則在 JS 與 SQL 各有一份時，以誰為準

有幾條規則同時存在於前端／API（JS）和資料庫函式（SQL）。兩邊都要改才不會不一致；下表寫明「以誰為準」與對應的測試。

| 規則 | 以哪邊為準 | JS | SQL | 測試 |
|---|---|---|---|---|
| 交易截止日（字串 → 日期、是否已過） | **資料庫**（觸發器擋交易）；JS 只是提早顯示 | `src/lib/shared/tradeDeadline.js` `parseTradeDeadline` | `trade_deadline_date`（migration 20261205） | `tests/trade-deadline.test.mjs`（15 組輸入，已在資料庫對照過） |
| 選秀每順位用時（`live_draft_pick_time` → 秒） | **資料庫**（輪到誰、逾時自動選） | `src/lib/shared/draftConfig.js` `draftPickDurationSeconds` | `draft_pick_duration_seconds` | `tests/draft-config.test.mjs`（12 組輸入，已在資料庫對照過） |
| 外籍球員上限（`foreigner_active_limit`） | **JS**（手動選秀 `draft/pick`、加退選）；自動選秀在 SQL 內排除外籍 | `src/lib/shared/playerStatus.js` `isForeigner` | `20261206_draft_autopick_2026.sql`（`identity` 只有 `local`／`foreigner` 兩種，CHECK 限制） | `tests/player-status.test.mjs`（含 git grep 禁止舊字串） |
| 每週 Add 次數的計算區間（#220） | **資料表 `schedule_week`（kind='add' 的異動週）**：今天落在哪個異動週就只數那一段，上限＝聯盟設定的次數，**不乘倍數**；沒有異動週的 2026 舊賽季才用舊算法（聯盟週＋舊表倍數） | `src/lib/server/addWindow.js` `loadAddWindow`（direct add、ownership、acquisitions、bulk、roster-bootstrap 共用） | `acquisition_window(date)`（migration 20270139），`process_daily_waivers` 呼叫 | `tests/add-window.test.mjs` |
| 手動登錄選秀的規則 R1～R7／R9（#503） | **資料庫**（`offline_draft_save`／`submit` 整份拒絕）；JS 只是即時標紅 | `src/lib/shared/offlineDraftRules.js` `validateOfflineDraft` | `_offline_draft_violations`（migration 20270180） | `tests/offline-draft-rules.test.mjs`（同一組輸入在 PGlite 跑 SQL 與 JS，結果逐筆相同） |
| 手動登錄的硬停止（開始計分日前 1 天起不能送出，#503 決定 5.2） | **資料庫**（`offline_draft_submit` 回 409 HARD_STOP）；JS 只是提早顯示，後台監控與提醒排程用同一個日期 | `src/lib/shared/manualDraftDeadline.js` `manualDraftHardStopDate`／`isPastManualDraftHardStop` | `offline_draft_submit`（20270180）、`offline_draft_run_reminders`（20270181） | `tests/offline-draft-functions.test.mjs`、`tests/offline-draft-reminders.test.mjs`、`tests/admin-league-domain.test.mjs` |
| 手動登錄的登錄期限上限（開始計分日前 max(2, 解凍天數＋1) 天，決定 5.9） | **JS**（表單與 `league-settings` API 驗證；資料庫只存值） | `manualDraftDeadline.js` `latestManualDeadlineDate`／`manualDeadlineError` | 無 | `tests/manual-draft-settings.test.mjs` |

## 改規則時
1. 先改「以哪邊為準」的那份，再同步另一份。
2. 更新對應測試的輸入表；SQL 這邊的預期值要在資料庫（可用 rolled-back transaction）實際跑過，不要只憑讀程式。
3. 新增這類雙份規則時，在這張表加一列。

## 尚未有一致性測試
- 自動選秀的選人順序：只剩 SQL `draft_choose_player` 一份（JS 備援 `pickBestAvailable` 在 #105 拿掉、#316 刪除），目前沒有測試，改排序規則時請在資料庫實際驗證。
