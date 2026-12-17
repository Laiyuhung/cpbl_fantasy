# #382 複合寫入的原子性、重試安全性與併發測試

驗證「一個邏輯動作需要的資料庫寫入必須 all-or-nothing」，以及「結果未知時重送是否安全」。

## 怎麼跑

```bash
# 需要 SUPABASE_DB_URL（環境變數或 .env.local）和 pg 套件（devDependency）
npm run test:atomicity                  # 正式庫現況 + 這個 PR 的三份 migration（20270157、20270158、20270159），預期全部通過
npm run test:atomicity -- --baseline    # 正式庫現況 + 三份還原檔（依相反順序）＝這個 PR 之前的函式：重現 #382 找到的問題（標「已重現」的測試預期失敗）；不論正式庫現在套用到哪一份都一樣
npm run test:atomicity -- --only=drop   # 只跑名稱含 drop 的測試
npm run test:atomicity -- --cleanup     # 測試中途被中斷時，清掉隔離 schema
```

整套約 10 分鐘（每個步驟都要來回資料庫）。**不在 `npm test` 裡**：它需要連資料庫，`npm test` 維持不連任何真實服務。

## 隔離方式（不碰正式資料）

測試在資料庫裡建一個獨立的 schema `zz_atomic_382`：

- 把「會寫持有權、每日名單、異動紀錄、Waiver、交易」的 14 張資料表**結構**複製進去（不複製資料），
  函式定義取自正式庫當下的版本（`pg_get_functiondef`），只把表／函式的 schema 改指向複本；
- 測試連線的 `search_path` 只指向這個 schema，函式漏改成指向正式表時會直接報錯，而不是默默碰到正式資料；
- 測試資料（聯盟、經理人、球員持有）都是這個 schema 裡新建的假資料；測完 `drop schema zz_atomic_382 cascade`。

觸發器不複製（所以不會寄通知、不會推播）；通知觸發器在正式庫裡的行為見下方「外部副作用」。

## 故障注入

複本的 6 張寫入表各掛一個 BEFORE ROW 觸發器（`zz_fail`），由連線的 `zz.fail` 設定決定哪一次寫入丟例外：

- `{"step": N}`：這個交易的第 N 次資料列寫入（所有受監控的表合計）失敗。測試從 N = 1 掃到函式不再失敗為止，
  所以**每一個寫入步驟（含往後日期同步的每一天）都被打過**；
- `{"t": 表, "op": "UPDATE", "key": "manager_id", "val": ...}`：指定表、動作與列。

每一次失敗後：快照比對（六張表的整份內容 md5）必須和失敗前**完全相同**，再跑不變條件。

## 不變條件（`harness.mjs` 的 `invariants`）

| 條件 | 檢查的表 |
|---|---|
| 同一球員在聯盟內持有權唯一 | `league_player_ownership` |
| 持有（On Team）的球員每一天都在名單上、名單上的人都有持有、同一球員同一天只有一列 | `league_player_ownership`／`league_roster_positions` |
| 名單人數、先發人數、外籍名單／先發、各守位人數不超過上限 | `league_roster_positions` |
| 每位球員最後一筆 ADD／DROP／WAIVER ADD／TRADE 與現在的持有人一致；同一動作不重複記 ADD／DROP；WAIVER ADD 不比成功的申請多 | `transactions`／`waiver_claims` |
| 每週異動次數不超過上限 | `transactions` |

失敗訊息會寫出動作、第幾步、哪張表哪個條件不一致。

## 路徑與交易邊界

見 PR 描述的表格。簡述：

| 路徑 | 入口 | 交易邊界（資料庫） | 交易外的寫入 |
|---|---|---|---|
| add only | `POST /api/league/[id]/ownership` | `add_drop_player` 一個交易 | 無 |
| add + drop | `POST /api/league/[id]/transaction/add-drop` | `add_drop_player` 一個交易 | 無 |
| drop only | `DELETE /api/league/[id]/ownership` | **修正前**：JS 五步各自一個交易；**修正後** `drop_player` 一個交易 | 修正後無 |
| 名單交換＋往後同步 | `POST /api/league/[id]/roster/move` | `roster_move`（內含 `sync_roster_forward`）一個交易 | 無 |
| Waiver 申請／排序／取消 | `/api/waiver_claims*` | `add_waiver_claim`／`reorder_waiver_claims`／`remove_waiver_claim` 各一個交易 | 無 |
| Waiver 結算 | cron `run_waiver_cycle` → `process_daily_waivers` | 每位玩家一個子交易（錯誤只跳過他，申請留 pending，下一輪重試） | 無 |
| 交易履行 | cron `run_trade_cycle` → `process_accepted_trades` | 每筆交易一個子交易（錯誤保留 accepted，下一輪重試） | 無 |

## 尚未覆蓋

- 選秀結束後建立持有與名單（`update_league_lifecycle`、`repair_draft_roster_positions`）、`draft_tick_league` 的自動選人：
  這些在資料庫函式裡，沒有故障注入。
- 管理員操作（`release_player`、`delete_player_cascade`、`transfer_league_manager`）：各自是單一資料庫函式，沒有故障注入。
- 推播：通知觸發器（`trg_notify_*`）在同一個交易裡寫入 `notifications`，且有 EXCEPTION 區塊（失敗不影響主寫入）；
  交易回滾時通知也一起回滾。真正送出推播是之後的排程（`claim_pending_pushes`），是交易外的外部副作用，不在這個測試範圍。
- HTTP 層的逾時／斷線是在單元測試（`tests/unknown-outcome.test.mjs`、`tests/roster-atomic-writes.test.mjs`）用「重送同一個 request id」模擬，
  沒有真的在瀏覽器上拔網路線。
