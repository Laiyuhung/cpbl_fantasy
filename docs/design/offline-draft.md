# 手動登錄選秀（離線登錄）設計文件

> 狀態：**設計草案，供維護者審閱**（#503 PR 1，Refs #511）。本文件與 PR 只有文件，**沒有改任何程式、沒有新增 migration**。
> 盤點基準：`origin/main` 於 2026-12-30（最新 migration 為 `20270172`，`20270173`～`20270175` 已預留給其他 PR）。
> 盤點用的唯讀查詢（`begin read only`、rollback、只取彙總數字）結果在附錄 A。
> **修訂 2（#524 第一輪審查）**：補上即時選秀 API 對手動登錄聯盟的防線（2.5.1）、統一取鎖順序並在交易內重新檢查（2.5.2）、設定修改與隊伍移轉在資料庫層序列化（2.5.3）、每次開始登錄產生獨立 `draft_id`（2.4、2.5）；修正自動選人、觸發器、部署順序、期限與 Waiver、隊數與外籍統計的描述。
> **用語**：「管理員」＝聯盟的 Commissioner，「共同管理員」＝Co-Commissioner；「盟主決定」是順位方式的名稱，文中「盟主」只出現在這個名稱與介面既有字樣「盟主已排定」裡，指的也是管理員與共同管理員。

## 0. 摘要

### 0.1 要做什麼

新增聯盟的選秀方式「**手動登錄**」（`Draft Type = 'Manual Entry'`）：管理員／共同管理員在場外完成選秀後，把各隊選到的球員逐隊登錄進系統。登錄過程可以**儲存草稿**（存在資料庫、可反覆修改），**送出後不能修改**；送出時走與即時選秀相同的「選秀結束」流程（球員歸屬、Waiver、陣容、對戰組合、聯盟狀態），結果與即時選秀一致。

### 0.2 重點設計決定（推薦）

| # | 決定 | 理由（摘要） |
|---|---|---|
| 1 | **登錄結果最終仍寫進 `draft_picks`**，草稿放在獨立的「暫存表」 | 下游（陣容、選秀紀錄頁、歷史賽季、Waiver 順位、`draft_roster_layout`）全部讀 `draft_picks`，不用改；`draft_picks` 有資料就視為「已產生選秀順序」，既有的設定鎖定與解鎖判斷自動套用 |
| 2 | 「開始登錄」＝在同一個交易內產生**空的**籤表（與 `draft_init` 共用同一個內部函式；依順位方式 S型／順序／盟主決定，第 1 輪順序隨機或由管理員排）＋建立草稿紀錄（每次開始都有新的 `draft_id`） | 第 1 輪順序決定選後 Waiver 順位；盟主決定的排序入口（`draft_reorder`）可用 |
| 2′ | **即時選秀專用的 API 與資料庫函式要擋手動登錄聯盟**（`draft_init`、`draft_make_pick`、自動選人），資料庫層也要有防線 | 現況這些函式都不看 `draft_type`，登錄期間可被直接呼叫而破壞空籤表（2.5.1） |
| 3 | 驗證**資料庫函式為最終防線**，網站端同一份規則做早期驗證與友善訊息；兩邊用**同一組表格型測試資料**對照 | 與現有 `draft_roster_layout`（SQL）／`computeDraftLayout`（JS）的做法一致 |
| 4 | **外籍規則照即時選秀的實際行為**：每隊外籍人數 ≤ `foreigner_active_limit`（數字才限制；`No limit` 不限）；另外多檢查一次 `foreigner_on_team_limit`（理論上不會比 active 更嚴，只是防護） | 盤點發現：即時選秀其實**只用 active 上限**當作選秀人數上限，on-team 上限在選秀不會被檢查（見 1.4） |
| 5 | **送出走單一資料庫函式、單一交易**：寫 `draft_picks`、記稽核、再呼叫**從 `update_league_lifecycle` 抽出的 `finish_draft_for_league(league)`** | 避免 `drafting now` 假狀態與 15 分鐘等待；兩個入口共用同一份完成邏輯（比較見 2.7，保底方案 A 也寫出來了） |
| 6 | **開始登錄後不能解鎖隊伍名單**，要先「放棄草稿」；同時補上現有的解鎖缺口（任何已有籤表的聯盟，API 目前都能解鎖） | 見 1.6 |
| 7 | 設定鎖定新增原因 `offline-draft`，並在資料庫用觸發器擋；開始登錄時先鎖住設定列再重讀設定，避免「檢查後、寫入前」的競態 | 現行 PUT 設定是先讀鎖定狀態再更新，非原子（2.5.3） |
| 7′ | **固定的取鎖順序**：解鎖、手動與排程產生籤表、開始／儲存／送出／放棄登錄、隊伍移轉都照同一個順序取鎖，並在鎖內重新檢查鎖定狀態與草稿狀態 | 現況解鎖只取 `league_join`、`draft_init` 只取 `draft_tick`、移轉只取 `league_transfer`，彼此不互斥（2.5.2） |
| 8 | 期限：**軟期限＋提醒＋硬停止**（不自動刪草稿、不自動送出） | 見 2.9 |

### 0.3 需要你決定的事

完整清單與推薦見第 5 節。最需要先決定的是：

1. 完成流程用 **B2（抽出 `finish_draft_for_league`，推薦）** 還是 **A（寫 `draft_picks` 後讓既有排程在 15～16 分鐘內處理）**（5.1）。
2. 手動登錄的期限設定（#511 待確認第 2 項）（5.2）。
3. 草稿內容誰看得到：**只有管理員**，成員只看到進度（5.5）。

---

## 1. 現況盤點

> 以下行號為 2026-12-30 `origin/main` 的位置，僅供定位；改版後請以 `git grep` 為準。

### 1.1 即時選秀從開始到結束

| 階段 | 觸發 | 做了什麼 | 寫哪些表／誰寫 |
|---|---|---|---|
| ① 鎖定隊伍 | 管理員在設定頁開關「鎖定隊伍」→ `PATCH /api/league/[id]/finalized`（`setTeamsFinalized`，`src/lib/server/domains/standings/service.js`） | 狀態必須 `pre-draft`；成員人數必須偶數；取鎖 `league_join:<聯盟>`；寫鎖定紀錄 | `league_finalized_status`（`finalize_league_teams`，`20270135`） |
| ② 產生選秀順序 | 管理員按「產生選秀順序」→ `POST /api/league/[id]/draft/init`（`initDraft`，`src/lib/server/domains/draft/service.js`） | 必須已鎖定、尚無籤表；JS 隨機洗牌第 1 輪順序、算輪數（`getActiveRosterLimit`，**NA／Minor 格不算**）、依順位方式算序列（只有「順序」送整份序列）；呼叫 RPC `draft_init`（`20270172`）：同一個交易內取鎖 `draft_tick:<聯盟>`、寫籤表、狀態設 `pre-draft`、`draft_order_decided_at` 清成 null、第 1 順位時限 = 選秀開始時間 + 每順位時間 | `draft_picks`（`pick_id`、`round_number`、`pick_number`、`manager_id`，`player_id` 為 null）、`league_statuses`、`league_settings.draft_order_decided_at` |
| ②′ 自動產生 | 排程 `draft-maintenance`（每 30 分鐘）→ `auto_generate_draft_picks()` | 選秀前 12 小時內、已鎖定、**還沒有籤表**的聯盟：一律 S型、依加入先後；另寫 `waiver_priority`；**不讀 `draft_order_type`**（#511 後續 PR 處理） | `draft_picks`、`waiver_priority` |
| ③ 調整順位 | `POST /api/league/[id]/draft/order`（`reorderDraft`） | RPC `draft_reorder`（`20270172`）：同鎖；條件 `pre-draft`、已產生、沒有人被選走、成員集合一致；改第 1 輪並連動其他輪；成功設 `draft_order_decided_at` | `draft_picks.manager_id`、`league_settings` |
| ④ 開放選秀室 | 排程 `update-league-status-every-minute`（`update_league_lifecycle` 的 DRAFT START 段，`20270171`） | 選秀前 30 分鐘，狀態改 `drafting now`；觸發 `notify_draft_start`（通知第 1 順位）與 realtime 廣播 | `league_statuses` |
| ⑤ 選人 | 玩家 `POST /draft/pick` → RPC `draft_make_pick`（`20270126`） | 取鎖 `draft_tick`；**不檢查聯盟狀態與 `draft_type`**，只要籤表有空的順位、輪到的人就能選（2.5.1）；輪到的人才能選；球員未被選走、存在；**外籍上限**；寫 `player_id`、`picked_at`、`is_auto_picked=false`；設下一手時限。`notify_draft_pick` 觸發器通知下一位 | `draft_picks` |
| ⑤′ 自動選人 | 排程 `draft-tick`（每 10 秒）→ `draft_tick_league` → `draft_choose_player`（`20261206_draft_autopick_2026`） | 時限到：先看待選清單（**這條路徑只排除已被選走與超過外籍上限的球員，沒有檢查 `available`**，`20261206_draft_autopick_2026.sql` 約 48～57 行），否則排名最高的 `available=true` 球員；外籍已達上限就排除外籍；寫 `is_auto_picked=true` | `draft_picks`、`draft_queues` |
| ⑥ 選秀結束 | `update_league_lifecycle` 的 DRAFT END 段 | 條件：狀態 `drafting now`、最後一手 `picked_at` 已超過 **15 分鐘**。逐項見 1.3 | 見 1.3 |
| ⑦ 重置失敗的選秀 | 排程 `draft-maintenance` → `fn_reset_failed_drafts`（`baseline`） | `live_draft_time` 已過 30 分鐘、一球都沒選：清籤表與 `waiver_priority`、`live_draft_time` 設 NULL、**刪除鎖定紀錄**、狀態回 `pre-draft`、寫 `league_draft_reset` | 多表 |

**手動登錄聯盟會自動避開所有排程**（逐一確認過）：`live_draft_time` 為 NULL 時，`update_league_lifecycle` 的 DRAFT START（`live_draft_time IS NOT NULL`）、`draft_tick_all`（`s.live_draft_time <= now()`）、`auto_generate_draft_picks`（`live_draft_time IS NOT NULL`）、`fn_reset_failed_drafts`（`live_draft_time < now() - 30 分鐘`）全部不會選到它。這是好事（不會被誤處理），也代表**沒有任何排程會幫它收尾**（見 2.9）。

### 1.2 `draft_picks` 與相關資料表

`draft_picks`（正式庫實際欄位）：`pick_id uuid PK`、`league_id`（FK `league_settings` on delete cascade）、`round_number int`、`pick_number int`、`manager_id`（FK `managers`）、`player_id`（FK `player_list`，可為 null）、`picked_at timestamptz`、`is_auto_picked boolean`、`deadline timestamptz`；唯一鍵 `(league_id, pick_number)`。

- **沒有**「同一聯盟球員不重複」的唯一約束（重複由 `draft_make_pick` 在鎖內檢查）。
- 觸發器：`draft_picks_broadcast_ins`／`_row`／`_del`（realtime 廣播）、`notify_draft_pick`（`after update of player_id`，old 為 null → 新值；**INSERT 不會觸發**）。
- 其他相關：`league_statuses`（`status`）、`league_settings`（`live_draft_time`、`live_draft_pick_time`、`draft_type`、`draft_order_type`、`draft_order_decided_at`、`roster_positions`、`foreigner_on_team_limit`／`foreigner_active_limit`（整數）、`post_draft_players_unfreeze_time`、`start_scoring_on`（文字 `YYYY.M.D`））、`league_player_ownership`、`league_roster_positions`、`waiver_priority`、`league_matchups`、`league_schedule`、`draft_queues`、`draft_roster_assignments`（舊的選秀陣容配置表，目前只有後台清理與隊伍移轉會碰）、`league_draft_reset`。

### 1.3 選秀完成後 `update_league_lifecycle` 做什麼（DRAFT END 段）

對每個符合條件的聯盟（`20270171` 的函式本體）：

| 步驟 | 內容 |
|---|---|
| A | 日期：`MIN(week_start)`、`MAX(week_end)`（取自 `league_schedule`） |
| B | 選秀後 Waiver 解凍日 = 台灣今天 + (`post_draft_players_unfreeze_time` 的數字 + 1) 天（正式庫目前是 `1 day`×63、`2 days`×1） |
| C | 被選走的球員：`league_player_ownership` 寫 `On Team`（`manager_id` 取自 `draft_picks`） |
| D | 沒被選走的球員（`player_list` 全部）：寫 `Waiver`，`off_waiver` = B 的日期 |
| E | 每位玩家的陣容：`draft_roster_layout(聯盟, 玩家)` 排位（先發盡量填滿、放不下放 BN；**先發外籍超過 `foreigner_active_limit` 的放 BN**），整個賽季每一天都寫 `league_roster_positions` |
| G-0 | `waiver_priority`：第 1 輪的 `pick_number` **倒序**排名（第 1 順位選的人 Waiver 最後） |
| G-1～G-5 | 對戰組合：成員隨機排序（`ORDER BY random()`）、奇數隊補輪空、循環賽旋轉法，為每個 `regular_season` 週寫 `league_matchups` |
| F | `league_statuses.status = 'post-draft & pre-season'` |

之後 SEASON START 段（`start_scoring_on` ≤ 台灣今天）把狀態改 `in season`；這段與選秀方式無關，手動登錄聯盟同樣適用。

**這整段對 `draft_picks` 的要求**：每位玩家的球員都有 `player_id`、`manager_id`、`pick_number`（`draft_roster_layout` 以 `pick_number` 排序決定排位優先順序）；最後一手的 `picked_at` 在 15 分鐘前。

### 1.4 外籍規則：每個位置怎麼實作、能不能共用

`player_list.identity` 有資料庫約束，只能是 `local` 或 `foreigner`。JS 一律用 `isForeigner`（`src/lib/shared/playerStatus.js`）。

| 位置 | 檢查的規則 | 實作語言 | 備註 |
|---|---|---|---|
| 選秀：手動選人 `draft_make_pick`（`20270126`） | **只檢查 `foreigner_active_limit`**：該玩家已選外籍數 ≥ 上限就拒絕「外籍球員已達上限（N），不能再選外籍球員」；上限只有「是數字」才生效 | SQL | **`foreigner_on_team_limit` 在選秀完全不檢查** |
| 選秀：自動選人 `draft_choose_player` | 同上：已達 `foreigner_active_limit` 就排除外籍 | SQL（用 `lower(identity) in ('foreigner','f')`） | 與上面等價（約束只有兩種值） |
| 選秀頁畫面 | 顯示外籍人數與上限（`foreigner_active_limit`） | JS | `src/app/league/[leagueId]/draft/page.js` |
| 選秀完成後的排位 | 先發外籍超過 `foreigner_active_limit` 放 BN | SQL `draft_roster_layout`／JS `computeDraftLayout`（`autoLayout.js`）**兩份獨立實作** | 現況沒有直接的 SQL↔JS 對照測試 |
| Waiver／加退選／交易 | 名單外籍 ≤ `foreigner_on_team_limit`、先發外籍 ≤ `foreigner_active_limit` | SQL（`process_*`，`_limit_total_foreigner`／`_limit_active_foreigner`）＋JS（`usePlayerTransactions`、`LeagueDailyRoster`、`MoveModal`、`MyTradesModal` 等） | 多處重複，與選秀無關 |
| 設定表單 | 要求 `Active ≤ On Team`、都必填 | JS（建立與編輯表單） | **伺服器端沒有同樣的檢查** |

正式庫實測：已選完的聯盟每隊外籍人數介於 0～4，**沒有任何一隊超過 active 上限**。選到 3 位外籍的有 192 隊（其中 186 隊剛好等於自己的 active 上限），選到 4 位的有 22 隊（其中 20 隊剛好等於上限）（附錄 A），代表「選秀人數上限 = active 上限」是實際在生效的規則。

**能不能共用**：選秀端的規則只有一條（每隊外籍 ≤ active 上限），邏輯極簡單，**用「同一組表格型測試資料」對 JS 與 SQL 兩個實作做對照**即可（同 `draft_roster_layout` 的前例），不需要硬把 SQL 與 JS 合成一份。錯誤訊息文字抽成共用常數，測試比對 SQL 回傳字串與 JS 常數相等。

### 1.5 名單配置與選秀輪數

- `roster_positions` 是 jsonb（正式庫 60 個聯盟都有 `1B,2B,3B,BN,C,CF,CI,LF,MI,Minor,OF,P,RF,RP,SP,SS,Util` 這組鍵；舊資料的 NA 格鍵叫 `Minor`，新建聯盟叫 `NA`）。
- **選秀輪數 = 所有鍵的數字加總，排除 `NA`／`Minor`**（先發守位＋板凳 BN；JS `getActiveRosterLimit`，SQL `auto_generate_draft_picks` 內有自己的加總迴圈）。正式庫每隊選秀人數分布 10～25（最多的是 20 人，12 個聯盟）。
- 手動登錄每隊必須剛好登錄這個人數。

### 1.6 鎖定隊伍（finalize／unlock）的完整規則與缺口

| 項目 | 現況 |
|---|---|
| 誰能操作 | 該聯盟管理員／共同管理員（`checkLeagueRole`） |
| 鎖定 | 狀態必須 `pre-draft`、成員人數偶數；RPC `finalize_league_teams` 取鎖 `league_join:<聯盟>`（與 `join_league`、`remove_league_member` 共用），已鎖定視為成功 |
| 解鎖 | `setTeamsFinalized(false)` 只檢查狀態是 `pre-draft`，然後 `delete from league_finalized_status`；**沒有取 `league_join` 鎖、沒有檢查是否已有籤表** |
| 鎖定後 | `join_league` 與 `remove_league_member` 拒絕；`draft_init` 要求已鎖定 |
| 畫面 | 設定頁只有在「`pre-draft` 且沒有選秀順序（`hasDraftOrder` 為 false）」時顯示鎖定開關 |
| 其他會解鎖的地方 | `fn_reset_failed_drafts`（選秀失敗時順便刪鎖定紀錄） |

**缺口**：解鎖在 API 與資料庫層**沒有擋「已有籤表」**，只有畫面隱藏開關。已有籤表的聯盟若被呼叫 API 解鎖後再有人加入或退出，`draft_picks` 與成員就不一致（`draft_reorder` 為此多了「成員集合一致」檢查）。手動登錄必須關閉這個缺口，且順便讓即時選秀也受益（見 2.8）。目前正式庫沒有「已鎖定但沒籤表」或「有籤表但未鎖定」的聯盟（附錄 A）。

另外 **隊伍移轉**（`transfer_league_manager`，`20270127`）會改寫 `draft_picks`、`league_player_ownership`、`league_roster_positions`、`waiver_priority` 等表的 `manager_id`，目前只在 `drafting now` 被擋（`src/lib/shared/teamTransfer.js`，#477）。登錄草稿存在期間移轉，會讓草稿的 `manager_id` 與籤表不一致，必須一併擋（2.8）。

### 1.7 設定鎖定（`src/lib/shared/leagueSettingsLock.js`）

- `DRAFT_ORDER_LOCKED_KEYS`（選秀時間、每順位時限、順位方式）在 `draft_picks` 有任何資料（`hasDraftOrderFromPicks`）後鎖定；`POST_DRAFT_LOCKED_FIELDS`（16 個欄位）在 `drafting now` 與 `post-draft & pre-season` 鎖定。
- 伺服器端 `PUT /api/league-settings`（`src/app/api/league-settings/route.js`）「讀鎖定狀態 → 逐欄比較 → 更新」是三個分開的請求，**非原子**；畫面（編輯頁、設定頁）用同一份函式。
- 手動登錄需要的新鎖定（登錄開始後 `Draft Type`、`Max Teams`、`Roster Positions`、兩個外籍上限鎖定）目前不存在：`draft_picks` 一有資料雖然會鎖 `Draft Order Type`，但外籍上限與名單配置在 `pre-draft` 仍可改。

### 1.8 Waiver 順位

- `update_league_lifecycle` 選秀結束時依「第 1 輪的 `pick_number` 倒序」寫 `waiver_priority`（`ON CONFLICT (league_id, manager_id) DO UPDATE`）；`auto_generate_draft_picks` 產生籤表時也寫一份初值（以加入順序倒排）。
- 結論：**Waiver 順位取決於第 1 輪順序**（`draft_picks` 中 `round_number = 1` 的 `pick_number`）。手動登錄聯盟因此**一定要有第 1 輪順序**，否則 Waiver 順位無從決定（2.2、5.4）。

### 1.9 通知機制

- `notify()`（`src/lib/server/notify.js`）→ RPC `notify_one`（處理個人開關、靜音聯盟、總開關與 `dedupe` 去重）；種類清單在 `src/lib/shared/notificationKinds.js`（`trade`、`waiver`、`move`、`league`、`draft`、`highlight`、`system`；資料庫 check 約束同步）。`draft` 種類目前有「輪到你」「再 3 順位」「順位已調整」。
- 資料庫端的通知函式：`notify_one`、`notify_many`、`draft_notify_progress`。
- 離線登錄**不需要新增種類**，沿用 `draft`（只要更新 `prefDesc`／`guideDesc` 文案與教學的通知表）。

### 1.10 與「選秀方式」相關、手動登錄必須處理的程式（`'Live Draft'` 依賴）

`src/app/api/league-settings/route.js`（選秀時間驗證兩處）、`edit_league_settings/page.js`（5 處）、`league_settings/page.js`（2 處）、`league/[leagueId]/page.js`（`hasLiveDraft`，決定要不要顯示選秀面板）、`components/admin/LeagueMonitorPanel.js`（顯示「即時／自動」）、`components/league/LeagueRulesSections.js`、`components/leagueForm/CreateLeagueForm.js`（5 處）、`LeagueSettingsSections.js`、`labels.js`、`src/lib/shared/leagueSettingsSchema.js`（5 處，包含選項清單 `'Draft Type': ['Live Draft']`）、`draftSlots.js`（選秀時段容量只算 `Live Draft`）、`draftWaitPoll.js`、`supabase/migrations/20261204_draft_slot_guard.sql`。

### 1.11 盤點中發現的落差（與本設計相關，建議順手處理或記錄）

1. **解鎖缺口**（1.6）。
2. **選秀只用 active 上限、完全不看 on-team 上限**（1.4）；設定表單有 `Active ≤ On Team` 檢查，但**伺服器端沒有**。
3. **`draft_make_pick` 不檢查 `player_list.available`**；自動選人只有「排名候選」路徑要求 `available = true`，**待選清單優先路徑沒有檢查**（1.1 ⑤′）；選秀頁的球員清單只列 `available = true`。離線登錄應要求 `available = true`（見 3.2）。
4. `docs/rule-owners.md` 第 9 行寫外籍上限的 owner 是「JS（手動選秀 `draft/pick`）」，實際已在 `20270126` 搬到 SQL `draft_make_pick`；文件已過時（建議 PR 順手更新）。
5. 隊伍移轉對 `draft_picks` 有影響，但只在 `drafting now` 擋（1.6）。
6. `finalize`／`remove_league_member`／`join_league` 用 `league_join` 鎖，選秀用 `draft_tick` 鎖，**兩把鎖目前沒有任何函式同時取**。手動登錄與修正後的產生籤表、解鎖、移轉都會同時碰到多把鎖，需要定義固定的取鎖順序避免死鎖（2.5.2）。
7. **即時選秀函式不看選秀方式與狀態**：`draft_make_pick` 不檢查聯盟狀態與 `draft_type`；`draft_init` 在資料庫內不檢查「已鎖定」（只有 JS 的 `initDraft` 檢查，`draft/service.js` 約 150～174 行）。手動登錄聯盟的空籤表會因此被即時選秀 API 破壞（2.5.1）。
8. **鎖定、產生籤表、移轉三者互不序列化**：`finalize`／解鎖用 `league_join`、`draft_init` 用 `draft_tick`、`transfer_league_manager` 用 `league_transfer`（`20270127` 約 36～38 行），「鎖定隊伍」的檢查又在 JS。兩個請求交錯時可能出現「已解除鎖定但已有籤表」，或在檢查後才發生移轉（2.5.2、2.5.3）。

---

## 2. 設計

### 2.1 設計原則

1. **單一結果表**：選秀結果永遠只有 `draft_picks` 一份；手動登錄的草稿只是「送出前的暫存」。
2. **資料庫為最終防線**：所有寫入走 `security definer` 函式（只有 `service_role` 可執行），規則在函式內再驗證一次。
3. **不改即時選秀聯盟的正常結果**：既有聯盟（60 個正式聯盟全是 `Live Draft`）照常運作；即時選秀函式只補兩件事：擋「手動登錄聯盟」的呼叫（2.5.1），以及統一取鎖順序、在鎖內重新檢查鎖定狀態（2.5.2）。先部署網站或先套用 migration 都安全（沿用 #510 的做法：預設值路徑不送新欄位）；**「手動登錄」選項要等功能完整（P5）才在表單公開**（4 節）。
4. **失敗整個回滾**：開始、儲存、送出、放棄都是單一交易。
5. **稽核完整**：誰、何時、做了什麼、登錄內容前後差異。
6. **不另寫第二套完成流程**：送出走與即時選秀同一份完成邏輯。

### 2.2 設定模型

| 設定 | 資料庫欄位 | 說明 |
|---|---|---|
| 選秀方式（`Draft Type`） | `league_settings.draft_type`（text，目前沒有 check 約束，只有 `Live Draft`） | 新增值 `'Manual Entry'`（畫面「手動登錄」）；**建議同時補 check 約束** `('Live Draft','Manual Entry')`（正式庫 64 個聯盟全是 `Live Draft`） |
| 順位方式（`Draft Order Type`） | `draft_order_type`（#510 已有） | 兩種選秀方式共用；手動登錄時決定第 1 輪順序（影響 Waiver 順位）與 `pick_number` 編號 |
| 登錄期限 | **新增** `league_settings.manual_draft_deadline timestamptz` | 僅 `Manual Entry` 使用；`Live Draft` 存 null（與 `live_draft_time` 相反）。語意見 2.9 |
| 選秀時間／每順位時限 | `live_draft_time`、`live_draft_pick_time` | `Manual Entry` 時存 null（`leagueSettingsSchema` 的 `toDb` 已經只在 `Live Draft` 才寫值） |

**表單**：選了「手動登錄」就隱藏選秀時間與每次選秀時限，顯示「登錄期限」；驗證見 2.9。**鎖定**：新增 `offline-draft` 原因（2.8）。**續開**：沿用選秀方式與順位方式；**登錄期限不沿用**（與選秀時間同類，續開表單 `fromDb` 在非 `keepDates` 時回空字串，要求重選）；`draft_order_decided_at` 不沿用（#511 已決定）。

**手動登錄聯盟的第 1 輪順序**：**在「開始登錄」時產生**（網站端用與 `initDraft` 相同的 JS 函式隨機洗牌、算順位序列，資料庫端用與 `draft_init` 共用的內部函式 `_draft_build_picks` 寫入，見 2.5.1），再依順位方式處理：S型／順序不需再動；盟主決定可以用既有的「調整順位」改，直到送出為止（送出後 `draft_reorder` 因 `player_id` 已寫入而自然拒絕）。這個順序**只用在 Waiver 順位與 `pick_number` 編號**，不影響誰選到誰。

### 2.3 狀態機

```
        [Manual Entry 聯盟，pre-draft，已鎖定隊伍名單]
                       │ 開始登錄（admin）
                       ▼
   ┌──────────────► 草稿 draft ◄───┐
   │ 儲存（反覆）         │        │ 儲存（反覆）
   └────────────────────┘        │
          │ 放棄草稿（admin）      │ 送出（admin）
          ▼                       ▼
   無（回到未開始；              已送出 submitted
   籤表與草稿刪除）                │ （同一交易內完成選秀流程）
                                   ▼
                  聯盟狀態：pre-draft → post-draft & pre-season
```

- **無**：沒有 `league_offline_drafts` 列；`draft_picks` 也沒有資料。
- **草稿**：有列、`state='draft'`；聯盟狀態仍是 `pre-draft`；`draft_picks` 是空的籤表（`player_id` 全 null）。
- **已送出**：`state='submitted'`；`draft_picks` 已寫入球員，聯盟已走完選秀後流程；之後只讀。
- 草稿存在 ⇒ 不能解鎖、不能加入／退出／移轉；放棄草稿 ⇒ 籤表與草稿刪除，回到「無」，才能再解鎖。
- 每次「開始登錄」都產生新的 `draft_id`。放棄後重新開始是另一份草稿，舊畫面帶著舊 `draft_id` 送來的儲存、送出、放棄一律拒絕（2.5）。
- 草稿期間，即時選秀的 `/draft/init`、`/draft/pick` 與自動選人都拒絕這個聯盟（2.5.1），所以「草稿期間 `draft_picks` 一定是空籤表」由資料庫保證，不只靠畫面。
- 與聯盟狀態：草稿期間維持 `pre-draft`（不使用 `drafting now`，所以不會觸發「輪到你選秀」通知、不會被當成選秀進行中）。

### 2.4 資料表（建議）

全部開 RLS、**不建任何 policy**、`revoke all from public, anon, authenticated`、只 `grant` 給 `service_role`（與 `manager_ratings` 同一套）。

**`league_offline_drafts`**（每聯盟最多一列）

| 欄位 | 型別 | 說明 |
|---|---|---|
| `draft_id` | uuid PK default `gen_random_uuid()` | **每次開始登錄都是新的值**。儲存、送出、放棄都要帶 `draft_id` 與 `revision`，兩者都相同才接受；稽核與通知去重鍵也帶 `draft_id` |
| `league_id` | uuid not null **unique**，FK `league_settings` on delete cascade | 每聯盟最多一份草稿；放棄時整列刪除，重新開始會得到新的 `draft_id` |
| `state` | text not null，check in (`draft`,`submitted`) | |
| `rounds` | int not null check > 0 | 開始時的每隊人數快照（設定在登錄期間被鎖定，所以不會變；仍存下來供稽核與送出時核對） |
| `revision` | int not null default 1 | 樂觀鎖：每次儲存 +1 |
| `started_by`／`started_at` | uuid／timestamptz not null | |
| `updated_by`／`updated_at` | uuid／timestamptz | 最近一次儲存 |
| `submitted_by`／`submitted_at` | uuid／timestamptz null | |

**`league_offline_draft_entries`**（草稿內容；送出後保留供稽核）

| 欄位 | 型別 | 說明 |
|---|---|---|
| `draft_id` | uuid FK → `league_offline_drafts(draft_id)` on delete cascade | |
| `league_id` | uuid not null | 冗餘欄位，供唯一鍵使用；由函式寫入，必須等於草稿列的 `league_id` |
| `manager_id` | uuid FK `managers` | 這隊的玩家 |
| `slot` | int check ≥ 1 | 第幾位（對應該隊的第 slot 次選秀；表單的列序） |
| `player_id` | uuid not null FK `player_list` | |
| PK `(draft_id, manager_id, slot)`；**unique `(league_id, player_id)`** | | 同一聯盟球員不能重複（資料庫層直接擋） |

**`league_offline_draft_audit`**（只增不改）

| 欄位 | 型別 | 說明 |
|---|---|---|
| `id` | bigint identity PK | |
| `league_id` | uuid not null，FK `league_settings` on delete cascade | 只在聯盟被刪除時才一併刪除；放棄草稿（`discard`）**不會**刪稽核列 |
| `draft_id` | uuid not null（不設 FK） | 哪一份草稿；草稿被放棄刪除後稽核仍保留，所以不設外鍵 |
| `actor_id` | uuid | 操作者 |
| `action` | text check in (`start`,`save`,`submit`,`discard`,`unlock_blocked`) | `unlock_blocked` 記錄被擋下的解鎖嘗試（可選） |
| `revision` | int | 動作後的版本 |
| `changes` | jsonb | `save`：相對上一版的增減（`added`／`removed`／`moved` 的 `[manager_id, slot, player_id]` 陣列）；`start`／`submit`／`discard`：完整 `entries` 快照 |
| `created_at` | timestamptz default now() | |

規模：最大聯盟 10 隊×25 人＝250 筆，一次完整快照約 15 KB；每個聯盟預估儲存 < 100 次，稽核總量可忽略。索引：`(league_id, created_at)`。

### 2.5 資料庫函式（全部 `security definer`、`set search_path = public, pg_temp`、只 grant `service_role`，回傳 `jsonb { ok, status, error, code?, ... }`）

**取鎖順序（固定，2.5.2 有完整說明）**：`league_transfer` → `league_join` → `draft_tick` → `league_settings` 該聯盟的列（`for update`）→ `league_offline_drafts` 該聯盟的列（`for update`）。每個函式只取自己需要的那幾把，但一定照這個先後；任何函式都不可以先取後面的再回頭取前面的。

| 函式 | 用途 | 取鎖 | 主要檢查 |
|---|---|---|---|
| `offline_draft_start(p_league_id, p_actor, p_manager_order, p_pick_sequence default null)` | 開始登錄 | `league_join` → `draft_tick` → 設定列 → （登錄列不存在，靠 `league_id` 唯一鍵） | 取得設定列鎖**之後才讀設定**：`draft_type='Manual Entry'`；狀態 `pre-draft`；**已鎖定**（鎖內重查 `league_finalized_status`）；沒有登錄列、沒有 `draft_picks`；**輪數由 SQL 依剛讀到的 `roster_positions` 計算**（不信任呼叫端傳入的輪數；「順序」方式由網站端送來的整份序列，長度與 SQL 算出的輪數不符時回 409「設定剛剛有變更，請重新整理」）；呼叫內部函式 `_draft_build_picks`（與 `draft_init` 共用，見 2.5.1）產生空籤表；建立 `league_offline_drafts`（新 `draft_id`、`draft`、`revision=1`、`rounds`）；寫稽核 `start`；回傳 `draft_id` |
| `offline_draft_save(p_league_id, p_actor, p_draft_id, p_revision, p_entries jsonb)` | 儲存草稿（整張表取代） | `league_join` → `draft_tick` → 設定列 → 登錄列 | 登錄列存在、`state='draft'`；**`p_draft_id` 等於目前的 `draft_id`**（否則 409 `DRAFT_REPLACED`「這份草稿已被放棄或重新開始，請重新載入」）；`p_revision` 與目前相同（否則 409 `REVISION_CONFLICT`，回傳最新 `draft_id`、`revision` 與內容）；**規則 R1～R8**（3.1）；通過才刪舊寫新、`revision+1`、`updated_*`；寫稽核 `save` |
| `offline_draft_submit(p_league_id, p_actor, p_draft_id, p_revision)` | 送出 | 同上 | 同上檢查；**加規則 R9（每隊剛好 `rounds` 位）**；重新驗證球員 `available`；寫 `draft_picks`（見 2.7）；`state='submitted'`；呼叫完成流程；寫稽核 `submit` |
| `offline_draft_discard(p_league_id, p_actor, p_draft_id, p_revision)` | 放棄草稿 | 同上 | 只有 `state='draft'`；**`draft_id` 與 `revision` 都相同才放棄**（避免刪掉別人剛儲存或剛重新開始的草稿；不符時 409，回傳最新狀態）；刪 entries、`draft_picks`（空籤表）、登錄列；`draft_order_decided_at` 清成 null；寫稽核 `discard`（稽核列保留，不隨登錄列刪除，所以稽核表的 FK 只指到聯盟） |
| `unfinalize_league_teams(p_league_id, p_actor)` | 解除鎖定（取代 `setTeamsFinalized(false)` 的直接 delete） | `league_join` | 狀態 `pre-draft`；**鎖內重查**：沒有 `draft_picks` 也沒有登錄列才刪鎖定紀錄，否則 409 `DRAFT_EXISTS`／`OFFLINE_DRAFT_STARTED`（訊息：「已經產生選秀順序／已開始登錄，請先放棄草稿」）；順便修正即時選秀的缺口 |

所有函式都在取得上面的鎖之後才讀狀態與設定，再做檢查（「鎖內重查」），不沿用呼叫前讀到的值。

**資料庫觸發器**：`league_settings` 的 `before update of draft_type, draft_order_type, max_teams, roster_positions, foreigner_on_team_limit, foreigner_active_limit`，若 `league_offline_drafts` 有該聯盟的列且值有改變就 raise。用意：把 1.7 的非原子競態（網站先讀「沒有鎖定」，然後登錄剛開始，再更新設定）擋在資料庫層；它與「開始登錄先鎖設定列」搭配才完整，見 2.5.3。登錄期間要重新設定時，管理員先「放棄草稿」。

#### 2.5.1 即時選秀專用路徑的防線（必修）

現況（審查確認）：手動登錄開始前，管理員可以直接呼叫 `/draft/init` 產生籤表，讓之後的「開始登錄」因 `DRAFT_EXISTS` 失敗；開始登錄後，輪到第 1 順位的玩家可以直接呼叫 `/draft/pick` 選人（`draft_make_pick` 不看狀態與 `draft_type`，`20270126` 約 76～111 行），破壞「草稿期間是空籤表」的前提，還會觸發 `notify_draft_pick` 發出「輪到你選秀」通知。

| 路徑 | 網站端 | 資料庫端（最終防線） |
|---|---|---|
| `/draft/init` → `draft_init` | `initDraft` 讀 `draft_type`，`Manual Entry` 回 409 `MANUAL_ENTRY_LEAGUE`「手動登錄聯盟請用『開始登錄』」 | `draft_init` 在鎖內讀設定，`draft_type <> 'Live Draft'` 就拒絕；同時補「已鎖定」檢查（現在只在 JS） |
| `/draft/pick` → `draft_make_pick` | 不需要改（route 很薄） | `draft_make_pick` 在鎖內檢查 `draft_type = 'Live Draft'`，否則 409。**另建議**同時要求聯盟狀態是 `drafting now`；實作前要先確認沒有正當流程在其他狀態下選人（例如選秀室開啟前），確認不到就只加 `draft_type` 檢查 |
| 自動選人 `draft_tick_all`／`draft_tick_league`／`draft_choose_player` | — | 現在靠 `live_draft_time` 為 NULL 自然略過；仍在 `draft_tick_league` 開頭加 `draft_type = 'Live Draft'` 檢查，作為第二道防線 |
| 排程自動產生 `auto_generate_draft_picks` | — | 只處理 `draft_type = 'Live Draft'`；每個聯盟照 2.5.2 的順序取鎖並在鎖內重查（見下） |
| `/draft/order` → `draft_reorder` | 不變 | **合法路徑，保留**：手動登錄聯盟只有在登錄列 `state='draft'` 時可以調整第 1 輪（送出後因 `player_id` 已寫入而自然拒絕） |
| `/draft/queue`（待選清單） | 手動登錄聯盟回 409（沒有選秀室，不需要清單） | 不需要（寫 `draft_queues` 不影響籤表） |

**保留的合法路徑**：建立空籤表的邏輯從 `draft_init` 抽成內部函式 `_draft_build_picks(p_league_id, p_total_rounds, p_manager_order, p_pick_sequence)`（只做寫入與序列檢查，不取鎖、不檢查選秀方式；`revoke all` 不給任何角色執行，只有 `security definer` 的 `draft_init` 與 `offline_draft_start` 在函式內呼叫）。`draft_init`＝即時選秀的檢查＋呼叫它；`offline_draft_start`＝手動登錄的檢查＋呼叫它。調整順位繼續用 `draft_reorder`。

#### 2.5.2 解鎖與產生籤表的競態：統一取鎖順序（必修）

現況（審查確認）：`unfinalize`（新函式）與 `finalize` 只取 `league_join`，`draft_init` 只取 `draft_tick`（`20270172` 約 67～80 行），「已鎖定」的檢查又只在 JS（`draft/service.js` 約 154～172 行）。解鎖與產生籤表交錯時，可能出現「已解除鎖定但已有籤表」。

修正：所有會讀寫「鎖定狀態」或「籤表」的函式，照同一個順序取鎖，並在鎖內重查：

| 函式 | 依序取的鎖 | 鎖內重查 |
|---|---|---|
| `finalize_league_teams`、`join_league`、`remove_league_member` | `league_join` | 不變 |
| `unfinalize_league_teams` | `league_join` | 沒有籤表、沒有登錄列 |
| `draft_init`（手動產生籤表） | **`league_join` → `draft_tick`** | 已鎖定、沒有籤表、`draft_type='Live Draft'` |
| `auto_generate_draft_picks`（排程，每個聯盟） | **`league_join` → `draft_tick`** | 已鎖定、沒有籤表、`draft_type='Live Draft'`、時間條件 |
| `draft_reorder` | `league_join` → `draft_tick` | 狀態、成員集合、手動登錄時登錄列 `state='draft'` |
| `draft_make_pick`、`draft_tick_league` | `draft_tick` | `draft_type='Live Draft'`（2.5.1） |
| `offline_draft_start／save／submit／discard` | `league_join` → `draft_tick` → 設定列 → 登錄列 | 見上表 |
| `transfer_league_manager` | **`league_transfer` → `league_join`** | 見 2.5.3 |
| 設定 `PUT`（`update league_settings`） | 設定列（UPDATE 自帶的列鎖） | 觸發器（2.5.3） |

為什麼不會死鎖：每把鎖在表中的位置固定，任何函式都只會「往後」取；`league_transfer` 只有移轉函式取，而且一定在最前面；設定列的列鎖一定在 advisory lock 之後。因為 `unfinalize` 與 `draft_init` 都要先拿 `league_join`，兩者完全序列化：先跑完的那一個的結果，後一個在鎖內一定看得到。

#### 2.5.3 設定修改與隊伍移轉的競態（必修）

現況（審查確認）：①設定觸發器在 READ COMMITTED 下，**看不到另一個交易尚未提交的登錄列**，所以「開始登錄」與「修改設定」同時進行時仍可能放行；開始登錄若又用到先前讀到的舊設定（例如輪數），兩邊就不一致。②移轉只在網站端加 `transferBlock`，資料庫的 `transfer_league_manager` 用獨立的 `league_transfer` 鎖（`20270127` 約 36～38、88 行），網站檢查之後仍可能發生移轉。

修正：

- **開始登錄先鎖設定列**：`offline_draft_start` 在 advisory lock 之後 `select … from league_settings where league_id = … for update`，**拿到列鎖之後才讀** `draft_type`、`roster_positions`、外籍上限、順位方式，並用這份值計算輪數。
  - 若設定的 `UPDATE` 先拿到列鎖：開始登錄等它提交，之後讀到的是新設定，以新設定開始。
  - 若開始登錄先拿到列鎖：設定的 `UPDATE` 等開始登錄提交；PostgreSQL 在等到列鎖後會重新取得該列並執行 `BEFORE UPDATE` 觸發器，觸發器內的查詢（`volatile` 函式，每個查詢重新取快照）此時看得到已提交的登錄列，於是拒絕修改。
  - 觸發器維持原本的條件（2.5 下方），並在文件與測試中註明它依賴上面這個順序；觸發器函式不可宣告成 `stable`／`immutable`。
- **移轉在資料庫內檢查草稿狀態**：`transfer_league_manager` 改為先取 `league_transfer`，再取 `league_join`，然後在鎖內檢查：聯盟有登錄列且 `state='draft'` 就回 409 `OFFLINE_DRAFT_STARTED`「登錄選秀進行中，請先送出或放棄草稿」；狀態 `drafting now` 的既有規則也搬進同一段檢查。網站端的 `transferBlock` 保留，只負責友善訊息。
- 因為 `offline_draft_start` 也要 `league_join`，「開始登錄」與「移轉」完全序列化：移轉先完成，開始登錄看到的是新成員；開始登錄先完成，移轉在鎖內看到登錄列而被拒絕。

### 2.6 驗證規則（單一來源 = 3.1 的規則表；JS 與 SQL 各一份實作，用同一組測試資料對照）

- **共用規則模組**（新檔，純函式）：`src/lib/shared/offlineDraftRules.js`——`validateOfflineDraft({ rounds, memberIds, entries, players, limits, mode })`，`mode` 為 `'draft'`（儲存）或 `'submit'`（送出）；回傳 `violations: [{ code, managerId, playerId?, slot?, message }]`。錯誤訊息常數集中在同一檔，SQL 的訊息與之逐字相同（測試比對）。
- **網站端早期驗證**：編輯器每次變動即時跑（友善訊息、標示是哪一隊哪一格）；`save`／`submit` API 在呼叫 RPC 前再跑一次（省一次往返、可回更完整的訊息）。
- **資料庫端最終驗證**：`offline_draft_save`／`submit` 內重做；只有它的結果有效。網站端驗證通過但資料庫拒絕（例如球員剛被標成不可選）時，把資料庫的 `violations` 原樣回給前端顯示。
- **對照測試**：`tests/offline-draft-rules.test.mjs` 以表格型資料（3.1 的每條規則與 3.2 的邊界案例）同時餵 JS 驗證器與 PGlite 上的 SQL 函式，斷言 `violations` 的 `code` 與訊息一致。

### 2.7 送出與完成流程

**寫入 `draft_picks`**（送出函式內，同交易）：

- 對每個玩家，依 `slot` 升冪取其球員；第 k 位球員寫到該玩家在籤表中**第 k 個 `pick_number`** 的列（`draft_picks` 以 `pick_number` 排序，同一玩家的列依 `round_number`）。
- 欄位：`player_id` = 登錄的球員；`picked_at` = `now()`（所有列相同）；`is_auto_picked = false`；`deadline` 維持 null（手動登錄沒有時限）。
- **`slot` 的意義**：表單列序＝該隊的選秀輪次（第 1 輪選的球員填第 1 格）。系統不強制要管理員記得每輪順序；若管理員只知道最終名單，任意排序也可以，代價只有 `draft_roster_layout` 在先發排位**平手**時會偏好 `pick_number` 小的球員（影響極小），並在選秀結果頁顯示「第 k 輪」。表單上註明這一點。
- **`notify_draft_pick` 觸發器只對 `UPDATE OF player_id` 生效**（`old.player_id is null and new.player_id is not null` → `draft_notify_progress`，找「第一筆還沒選的順位」並通知）。如果在空籤表上用一句 SQL 整批 `UPDATE`，AFTER ROW 觸發器是在整句執行完才依序觸發，觸發時已看得到這句的全部修改，所以**不能斷言**一定會逐筆誤發通知；但它是否發出通知、發給誰，取決於 `draft_notify_progress` 的細節，不容易保證。**推薦：送出時先 `delete` 空籤表、再一次 `insert` 帶 `player_id` 的完整列**——`INSERT` 不會觸發 `notify_draft_pick`（只觸發 statement-level 的 `draft_picks_broadcast_ins`），行為最容易確認。`pick_id` 會變：已查證正式庫**沒有任何外鍵參照 `draft_picks`**，空籤表也沒有被其他表使用；`draft_picks` 的唯一鍵 `(league_id, pick_number)` 保持一致。不採用 `session_replication_role = replica`（會連 realtime 廣播觸發器一起停掉，而且需要較高權限）。PGlite 實測斷言送出時沒有任何 `draft` 通知被寫入。

**完成流程（兩個方案）**

| | **A：寫 `draft_picks` 後交給既有排程** | **B2：抽出 `finish_draft_for_league`（推薦）** |
|---|---|---|
| 做法 | 送出時把狀態設為 `drafting now`，等 `update_league_lifecycle`（每分鐘）看到「最後一手 `picked_at` 超過 15 分鐘」再處理 | 把 `update_league_lifecycle` DRAFT END 段迴圈本體（步驟 A～G、F）原封不動抽成 `finish_draft_for_league(p_league_id)`；lifecycle 迴圈改成 `perform finish_draft_for_league(_target_league.league_id)`；送出函式在同交易內直接呼叫 |
| 使用者感受 | 送出後 15～16 分鐘才完成；這段時間聯盟顯示「選秀進行中」（導覽列動畫、選秀室按鈕、隊伍移轉被擋）——對手動登錄聯盟是誤導 | 送出當下完成，狀態直接是 `post-draft & pre-season` |
| 要改 `update_league_lifecycle` | 否 | **是**（機械式抽出，行為保持不變） |
| 假資料 | 無；但要等 15 分鐘門檻 | 無；`picked_at` 就是送出時間 |
| 失敗行為 | 送出已成功但完成可能晚一輪才處理；失敗由排程重試 | 單一交易：完成失敗＝送出也失敗，草稿保留，可以修正後重送 |
| 風險 | 小：不碰既有函式；但 `drafting now` 狀態對手動聯盟的副作用要逐一處理（`notify_draft_start`、realtime、移轉規則、教學文字） | 中：動到關鍵函式。緩解：①抽出是**純搬移**，用 PGlite 以固定資料夾具對「抽出前後」逐表比較結果（`league_player_ownership`、`league_roster_positions`、`waiver_priority`、`league_matchups` 的結構與筆數；對戰組合含 `random()`，比較配對合法性與計數而非具體配對）；②以 2026-12-29 的做法再做一次：用唯讀 `pg_get_functiondef` 取正式庫現行本體為基底，腳本證明差異只有「迴圈本體換成函式呼叫」；③`finish_draft_for_league` 第一版**只**搬移，不改任何行為 |

**推薦 B2**，理由：①使用者體驗與資料一致性明顯較好（不會出現假的 `drafting now`，也不需要放寬任何「drafting now」相關規則）；②之後即時選秀與離線登錄共用同一份完成邏輯，`#503` 驗收項目「同一份名單用兩種方式走完，結果一致」變成架構保證而非只靠測試；③風險可用抽出前後的等價測試與唯讀基底比對控制。若維護者不想動 `update_league_lifecycle`，**保底方案是 A**，兩個方案的差異只在「送出函式最後一步」，資料表與其他函式相同，所以可以先做 A、日後再換 B2。

**`finish_draft_for_league` 需要的前提**：`draft_picks` 完整、聯盟狀態可為 `pre-draft`（離線）或 `drafting now`（即時）；函式內部不再檢查「最後一手 15 分鐘」（那是呼叫端的條件）。

### 2.8 鎖定與解鎖

**解鎖**：`PATCH /api/league/[id]/finalized` 的 `is_finalized=false` 改呼叫 `unfinalize_league_teams`（2.5、2.5.2；與 `draft_init`、`offline_draft_start` 都先取 `league_join`，鎖內重查，不會留下「已解鎖但有籤表」）：有籤表或登錄列就拒絕（409），訊息分兩種：「已產生選秀順序，不能再解除鎖定」（即時選秀的缺口）、「已開始登錄，請先放棄草稿」。設定頁畫面本來就在有籤表時隱藏鎖定開關，需補一個「已開始登錄」提示與放棄入口。

**設定鎖定**：`leagueSettingsLock.js` 新增原因 `'offline-draft'`，欄位 `Draft Type`、`Draft Order Type`、`Max Teams`、`Roster Positions`、`Foreigner On Team Limit`、`Foreigner Active Limit` 在登錄列存在時鎖定（`hasOfflineDraft` 與 `hasDraftOrder` 並列傳入 `settingLockReason`，編輯頁、設定頁、PUT 逐欄檢查共用）；不鎖 `Manual Draft Deadline`（管理員可以延長期限）。資料庫觸發器（2.5）加上「開始登錄先鎖設定列再重讀設定」（2.5.3）補上原子性。**隊伍名單**已由鎖定紀錄保護。

**移轉**：**最終防線在資料庫**：`transfer_league_manager` 依 2.5.2 的順序取 `league_transfer` → `league_join`，在鎖內檢查登錄列（`state='draft'` 就回 409「登錄選秀進行中，請先送出或放棄草稿」）與 `drafting now`（2.5.3）。網站端 `transferBlock` 也加同一條，三個入口（`createTransferRequest`、`respondToMyTransferRequest` 接受時、網站管理員直接移轉）共用，只負責提早給友善訊息。送出後（`submitted`）恢復一般規則。

### 2.9 時間與期限

- **登錄期限 `manual_draft_deadline`**（timestamptz，台灣時間輸入，建議只選日期、以當日 23:59 截止）。建立與修改的驗證：必須晚於現在、且**不晚於「開始計分日的前 2 天」**（與即時選秀「選秀時間至少在開始計分日 2 天前」一致，給 Waiver 解凍、陣容調整留時間）；與即時選秀不同的是**沒有「整點／半點」與時段容量限制**。
- **軟期限**：過了期限仍可儲存與送出（不鎖死管理員），只做提醒與提示（顯示「已逾期」紅字）。
- **硬停止**：`start_scoring_on` 前 1 天（台灣日期）起，系統**不再接受送出**（因為陣容列要寫到賽季每一天、對戰組合要排，晚於賽季開始會有已過去的日期）。硬停止後聯盟會一直停在 `pre-draft`、沒有任何排程會處理它，所以需要一個警示：**後台聯盟監控**列出「手動登錄逾期未送出」的聯盟，並通知管理員；**不自動刪除草稿、不自動送出**。處理方式由網站管理員（修改開始計分日後交回管理員，或放棄草稿重來）。
- **提醒排程**：新排程 `offline-draft-reminders`（每天台灣 09:00），呼叫 `offline_draft_run_reminders()`：對「登錄期限前 7 天起每天（20270184，原為前 3 天）、前 1 天、期限當天、逾期後每 2 天（最多 3 次）、硬停止前 1 天」發 `draft` 種類通知給**管理員與共同管理員**（`dedupe` = `offline-remind:<聯盟>:<事件>:<日期>`，20270184 起不含 draft_id，同一天開始／放棄／重建草稿也只通知一次；硬停止之後不再提醒）。若尚未開始登錄也同樣提醒「請開始登錄」。
- **選秀後 Waiver 解凍**：`post_draft_players_unfreeze_time` 的解凍日是「完成當天（台灣日期）＋天數＋1」，離線登錄**依送出當天算**（與即時選秀依選秀當天算同一語意）。提早很多天登錄會讓解凍日也很早（一般只差幾天）；若維護者希望「依開始計分日前 N 天」才解凍，需另決定（5.9）。
- **期限與解凍日的衝突（需決定，5.9）**：登錄期限上限是「開始計分日前 2 天」，但解凍日＝送出當天＋天數＋1。設定是 `2 days` 的聯盟若在開始計分日前 2 天才送出，解凍日會是**開始計分日後 1 天**（`1 day` 的聯盟剛好是開始計分日）。正式庫目前 `2 days` 只有 1 個聯盟。

### 2.10 通知

| 事件 | 對象 | 種類／去重 | 內容 |
|---|---|---|---|
| 開始登錄 | 全體成員（除操作者） | `draft`；`offline-start:<聯盟>:<draft_id>` | 「管理員開始登錄選秀結果，隊伍名單已鎖定」 |
| 儲存草稿 | 不通知（避免洗版；稽核紀錄可查） | — | — |
| 送出 | 全體成員（含操作者以外） | `draft`；`offline-submit:<聯盟>:<draft_id>` | 「選秀結果已登錄完成，請到陣容頁確認你的球員」＋連到陣容頁 |
| 放棄草稿 | 管理員與共同管理員（除操作者） | `draft`；`offline-discard:<聯盟>:<draft_id>` | 「登錄草稿已放棄，隊伍名單可再次解除鎖定」 |
| 期限／硬停止提醒 | 管理員與共同管理員 | `draft`；見 2.9 | 倒數與逾期提醒 |
| 順位調整 | 沿用既有 `draft-order:…` | 既有 | 登錄期間管理員調整第 1 輪時照舊通知（送出前） |

不新增通知種類；更新 `notificationKinds.js` 的 `draft` 文案與教學通知表（`GUIDE` 有「通知種類」事實測試）。

### 2.11 API 與服務層

新領域 `src/lib/server/domains/offlineDraft/{index,service,repo}.js`（route 只能 import `index.js`；規範見 `docs/architecture/domains.md`）；規則模組 `src/lib/shared/offlineDraftRules.js`。

| 路由 | 方法 | 存取 | 說明 |
|---|---|---|---|
| `/api/league/[leagueId]/offline-draft` | GET | 聯盟成員（`leagueMember`） | 回傳狀態（`none`／`draft`／`submitted`）、期限、每隊人數、進度、是否逾期。**管理員額外取得完整草稿內容、`draft_id` 與 `revision`**；一般成員只看得到狀態與整體進度（5.5） |
| `/api/league/[leagueId]/offline-draft` | POST | 管理員／共同管理員 | `action: 'start'`：開始登錄；回傳新的 `draft_id` |
| `/api/league/[leagueId]/offline-draft` | PUT | 管理員／共同管理員 | 儲存草稿，body `{ draftId, revision, entries }`；成功回新 `revision`；409 `REVISION_CONFLICT`／`DRAFT_REPLACED` 回最新的 `draftId`、`revision` 與內容 |
| `/api/league/[leagueId]/offline-draft/submit` | POST | 管理員／共同管理員 | 送出，body `{ draftId, revision }` |
| `/api/league/[leagueId]/offline-draft/discard` | POST | 管理員／共同管理員 | 放棄草稿，body `{ draftId, revision }`（兩者都相同才放棄） |
| `/api/league/[leagueId]/finalized` | PATCH | 管理員 | 既有；解鎖改用 `unfinalize_league_teams` |
| `/api/league/[leagueId]/draft/order` | POST | 管理員 | 既有；登錄期間調整第 1 輪順序 |
| `/api/league/[leagueId]/draft/init`、`/draft/pick`、`/draft/queue` | POST | 既有 | **手動登錄聯盟一律 409**（2.5.1），資料庫函式同步擋 |

球員搜尋沿用既有 `/api/playerslist?available=true`（選秀室同一個資料來源與快取）；不新增球員 API。每個 route 都要加 `withApi`、`access` 等級（`tests/route-auth.test.mjs` 會檢查），並跑 `node scripts/gen-api-list.mjs`、`gen-route-map.mjs`。

### 2.12 畫面

- **聯盟設定頁（選秀管理區）**：`Manual Entry` 聯盟顯示「開始登錄／繼續登錄／放棄草稿」、第 1 輪順序預覽與「調整順位」（沿用 `DraftOrderEditor`）、登錄期限與倒數。
- **登錄頁**：沿用路徑 `/league/[leagueId]/draft`——手動登錄聯盟顯示登錄編輯器（管理員）或唯讀進度頁（成員）；即時選秀聯盟的行為不變。
- **編輯器（管理員）**：每隊一欄（桌機）／每隊一個可展開區塊（手機）；列＝第 1～N 輪的格子，每格用**球員搜尋選擇器**（姓名、球隊、守位搜尋；已被別隊／本隊登錄的球員標灰並顯示在哪一隊；外籍球員有明顯標記）；每隊頂端顯示「人數 n/N、外籍 f/上限」即時計數；違規時紅字並指出是哪一隊哪一格，**外籍超限時該格選不到、已存的資料保證不含違規**。工具列：「儲存草稿」（明確儲存＋離開前未儲存提醒；**不做自動儲存**，因為違規時不給存檔，自動儲存的失敗處理會混淆）、「預覽並送出」。版本衝突（409 `REVISION_CONFLICT`）時顯示「其他管理員已更新草稿」並載入最新版，保留本地未儲存內容供比對；草稿已被放棄或重新開始（409 `DRAFT_REPLACED`）時顯示「這份草稿已被放棄或重新開始」，載入新草稿，舊內容只供複製參考，不能直接存回。
- **預覽與確認（送出前）**：以 `computeDraftLayout` 為每隊算先發／板凳排位、外籍先發人數；列出每項檢查結果（每隊人數、外籍、重複）；勾選「我了解送出後無法修改」才可按「確認送出」；送出中停用按鈕。
- **概覽頁**：`hasLiveDraft` 為 false 的聯盟改顯示 `OfflineDraftPanel`：未開始（管理員看到「前往開始登錄」）、登錄中（期限倒數、逾期紅字、不顯示內容）、已送出（連到選秀結果）。
- **無障礙／手機**：所有互動元件按鈕高度 ≥ 40px、焦點可見、錯誤用文字而非只靠顏色；沿用 `DraftOrderEditor` 的離開提醒與確認視窗做法。

### 2.13 教學與文件

- `/guide` 選秀章節新增「手動登錄（管理員）」小節：流程、草稿與送出、外籍規則、期限與提醒、放棄草稿；GUIDE_FACTS 對照程式常數（登錄期限不晚於開始計分日前 2 天、硬停止前 1 天、規則上限）。
- 新手引導、通知種類表、`FUNCTIONS.md`（新函式與新排程）、`docs/rule-owners.md`（更新外籍規則 owner，並新增「離線登錄規則」一列：JS／SQL 雙實作＋對照測試）。

### 2.14 續開

`Draft Type`、`Draft Order Type` 沿用；`manual_draft_deadline` 在非 `keepDates` 的續開預填時回空字串（必須重選）；登錄列與草稿、`draft_order_decided_at` 不沿用（新聯盟本來就沒有）。

---

## 3. 規則表與邊界案例

### 3.1 規則表（兩個實作與測試都以此為準）

`mode`：`draft`＝儲存草稿時檢查；`submit`＝送出時檢查（含 `draft` 的全部規則）。

| 代碼 | 規則 | draft | submit | 訊息（草案） |
|---|---|:-:|:-:|---|
| R0 | 聯盟是 `Manual Entry`、狀態 `pre-draft`、已鎖定、登錄列 `state='draft'`、**`draft_id` 相同**、版本一致 | ✔ | ✔ | 依情況：「這個聯盟不是手動登錄」「聯盟不在選秀前」「隊伍尚未鎖定」「登錄已送出，不能修改」「這份草稿已被放棄或重新開始，請重新載入」「草稿已被更新，請重新載入」 |
| R1 | `manager_id` 必須是目前聯盟成員 | ✔ | ✔ | 「這位玩家不在聯盟中」 |
| R2 | `slot` 在 1..`rounds`；同一玩家 `slot` 不重複 | ✔ | ✔ | 「超出每隊人數」 |
| R3 | 球員存在且 `available = true` | ✔ | ✔ | 「這位球員目前不可選」 |
| R4 | 同一聯盟球員不重複（跨隊、同隊都算） | ✔ | ✔ | 「這位球員已登錄在 ○○ 隊」 |
| R5 | 每隊人數 ≤ `rounds` | ✔ | ✔ | 「○○ 超過每隊人數上限（N）」 |
| R6 | **外籍**：每隊外籍人數 ≤ `foreigner_active_limit`（數字才限制，`null`＝不限） | ✔ | ✔ | 與即時選秀同文：「外籍球員已達上限（N），不能再選外籍球員」＋隊名 |
| R7 | 外籍：每隊外籍人數 ≤ `foreigner_on_team_limit`（數字才限制；防護用） | ✔ | ✔ | 「外籍球員超過名單上限（N）」＋隊名 |
| R8 | 草稿**有任何違規就整張拒絕存檔**（含 R1～R7；不做部分儲存） | ✔ | — | 回傳全部違規清單 |
| R9 | 每隊人數**剛好等於** `rounds`，且全聯盟每位成員都有 | — | ✔ | 「○○ 還差 k 位」 |
| R10 | 送出當下重新驗證 R3（球員仍可選）與外籍規則 | — | ✔ | 同 R3、R6 |

**Active 上限 vs On-team 上限**：現實中 `Active ≤ On Team`，R6 已經蘊含 R7；R7 只防「設定表單沒擋、伺服器沒檢查」造成 on-team 比 active 小的壞資料，維持與即時選秀「只看 active」的行為相容（R7 在正常資料下永遠不會觸發）。

### 3.2 邊界案例

| 情境 | 預期 |
|---|---|
| 外籍剛好等於上限 | 通過 |
| 外籍超過上限 1 位 | 拒絕存檔，訊息指出哪隊、上限多少；已存的草稿不變 |
| `foreigner_active_limit = null`（不限，正式庫有 1 個聯盟） | R6 不限制；R7 同理 |
| on-team 上限小於 active（壞資料） | R7 觸發；回報設定不一致（管理員需先修設定——但設定已被鎖定，需先放棄草稿） |
| 隊上名單外籍 vs 先發外籍 | 選秀只限制總數（active）；排位時超過 active 的外籍放 BN（現行行為不變；本設計不改） |
| NA／Minor 格 | 不算輪數、不登錄；選秀後陣容不含 NA 球員（與即時選秀一致） |
| 每隊人數與輪數 | 每隊 `rounds` 人（正式庫 10～25）；每隊相同 |
| 玩家在草稿存在期間退出／被移除 | 已鎖定時 `remove_league_member` 拒絕；草稿存在時不能解鎖；所以不會發生 |
| 隊伍移轉（換經理人） | 草稿存在時擋下（2.8）；送出後恢復 |
| 球員在草稿與別隊重複 | R4：同聯盟唯一鍵（`league_offline_draft_entries` 的 `unique(league_id, player_id)`）＋ R4 驗證 |
| 球員在存檔後被標為 `available=false`（例如離隊） | 送出時 R10 拒絕，指出該球員；管理員需修正草稿後重送 |
| 球員傷兵 | 選秀不限制傷兵（即時選秀也不限制）；不檢查 |
| 球員球隊歸屬變動 | 不影響選秀資格；排位資格用送出當下的 `v_batter_positions`／`v_pitcher_positions` |
| 時區 | 期限用台灣日期語意，資料庫存 timestamptz；提醒與逾期判斷用台灣日期 |
| 兩位管理員同時儲存 | `revision` 樂觀鎖：後到者 409 並拿到最新內容；兩人同時「送出」由 `league_join`／`draft_tick` 鎖與 `for update` 序列化，後者看到 `submitted` 而被拒 |
| 儲存與送出交錯 | 送出以資料庫內讀到的 entries 為準，帶 `revision` 才送出；內容在畫面上看到後被別人改過會 409 |
| 儲存與「放棄草稿」交錯 | 放棄要帶 `draft_id`＋`revision`：別人剛儲存過，放棄回 409；放棄成功後登錄列消失，儲存回 409 `DRAFT_REPLACED` |
| 舊畫面在「放棄＋重新開始」之後送出儲存 | A 開啟草稿（`draft_id`=X、`revision`=1）；B 放棄後重新開始（`draft_id`=Y、`revision`=1）；A 送出儲存時 `draft_id` 不同，回 409 `DRAFT_REPLACED`，不會覆蓋 B 的新草稿。送出、放棄同理 |
| 草稿期間有人直接呼叫 `/draft/pick` 或 `/draft/init` | 資料庫拒絕（`draft_type` 不是 `Live Draft`），籤表維持空的、不發通知（2.5.1） |
| 送出途中失敗 | 單一交易整個回滾，草稿保留、`state` 仍是 `draft` |
| 設定頁同時改設定（PUT）與開始登錄 | 設定列的列鎖讓兩者序列化：設定先提交→開始登錄讀到新設定；開始登錄先提交→設定的觸發器看到登錄列而拒絕（2.5.3） |
| 解鎖與開始登錄交錯 | 兩者都先取 `league_join`，鎖內重查，序列化 |
| 解鎖與產生籤表（手動 `/draft/init` 或排程）交錯 | 三者都先取 `league_join`，`draft_init` 與排程在鎖內重查「已鎖定」，不會出現「已解鎖但有籤表」（2.5.2） |
| 移轉與開始登錄交錯 | 移轉取 `league_transfer` → `league_join`，開始登錄取 `league_join`；後到者在鎖內看到對方的結果（移轉被拒，或開始登錄用新成員）（2.5.3） |
| 草稿存在時聯盟被刪除 | FK `on delete cascade` 一併刪除 |
| 登錄期限已過 | 軟期限：仍可儲存與送出，畫面提示逾期；硬停止（開始計分日前 1 天）後不能送出（2.9） |
| 送出時 `start_scoring_on` 已過 | 拒絕（硬停止），訊息請聯絡網站管理員 |

---

## 4. PR 拆分、migration 編號、測試計畫、風險

> 目前最新 migration 為 `20270172`；`20270173`～`20270175` 已預留給其他 PR，`20270176` 已被 #532（自動產生前清殘留 Waiver）使用，**本專案從 `20270177` 起編**；P2 修改 `auto_generate_draft_picks` 時要以 `20270176` 的定義為基底。所有 SQL 由維護者自己在 Supabase 執行，PR 合併並審過後才貼；每支附 rollback 與可重複執行。

| PR | 內容 | migration（預留） | 依賴 |
|---|---|---|---|
| **P1**（建議先做） | 抽出 `finish_draft_for_league`：`update_league_lifecycle` 的 DRAFT END 迴圈本體搬成函式，行為完全不變；抽出前後等價測試 | `20270177_finish_draft_function.sql` | 無（若採方案 A 則整個 PR 省略） |
| **P2** | 設定模型：`Draft Type = 'Manual Entry'`（含 check 約束）、`manual_draft_deadline` 欄位、規則／歷史頁／續開（期限不沿用）、`leagueSettingsSchema`、labels、鎖定原因骨架、期限驗證；**建立與編輯表單先不列出「手動登錄」選項**（P5 才公開，見下方部署順序）；`unfinalize_league_teams`（修正解鎖缺口，即時選秀受益）與 PATCH finalized 改用；**即時選秀防線與取鎖順序**：`_draft_build_picks` 抽出、`draft_init`／`draft_make_pick`／`draft_tick_league`／`auto_generate_draft_picks`／`draft_reorder` 加 `draft_type` 檢查、統一取鎖順序與鎖內重查（2.5.1、2.5.2），`initDraft` 與 `/draft/queue` 的網站端檢查 | `20270178_manual_draft_settings.sql`（欄位、約束、`unfinalize_league_teams`、即時選秀函式的防線與取鎖順序） | 無 |
| **P3** | 離線登錄資料庫：三張表（含 `draft_id`）、`offline_draft_start/save/submit/discard`、設定觸發器、`transfer_league_manager` 改取 `league_join` 並在鎖內檢查登錄列（2.5.3）、`offlineDraftRules.js` 與 JS↔SQL 對照測試（先不接畫面與 API） | `20270179_offline_draft_tables.sql`、`20270180_offline_draft_functions.sql` | P2（解鎖函式、期限欄位）；P1（若採 B2） |
| **P4** | 領域與 API：service／repo／routes、通知、移轉擋（`transferBlock`）、後台監控、route 權限測試、gen-api-list／route-map | 無 | P3 |
| **P5** | 畫面：設定頁區塊、編輯器、預覽與送出、概覽頁面板、手機版；**建立與編輯表單公開「手動登錄」選項** | 無 | P4 |
| **P6** | 提醒排程與逾期處理、教學章節、`FUNCTIONS.md`／`rule-owners.md` | `20270181_offline_draft_reminders.sql` | P4 |
| **P7** | 整合驗收：ZZ 假帳號與測試聯盟，順位方式×登錄情境跑完整流程（登錄→送出→`post-draft & pre-season`→開季前鎖定規則），外籍規則邊界、併發、放棄草稿、續開 | 無 | P1～P6 |

**部署順序**：P2 雖然加入 `Manual Entry` 這個值，但在 P5 之前**不在建立與編輯表單列出**（`leagueSettingsSchema` 的選項清單維持只有 `Live Draft`，資料庫 check 約束先允許兩個值）。否則 P2 上線後就能建立手動登錄聯盟，卻要到 P3～P5 才有登錄功能，這些聯盟會卡在 `pre-draft`、沒有排程會處理。若某個 PR 之後要暫停，選項就一直保持隱藏。

### 4.1 測試計畫

- **純函式**（node:test）：`offlineDraftRules.js` 規則表每一條與邊界案例（3.1、3.2）；訊息常數；`transferBlock`、`settingLockReason`（含新原因）。
- **JS↔SQL 對照**：同一組表格資料餵 JS 驗證器與 PGlite 上的 `offline_draft_save`／`submit`，比較 `violations` 的 `code` 與訊息；**這是驗收「與即時選秀外籍規則一致」的核心測試**，另加一組直接對 `draft_make_pick` 的外籍測試資料，證明同一輸入兩條路徑的結論相同。
- **PGlite 函式測試**：套用兩次、權限（只有 `service_role`）、每個函式的成功與每種拒絕、`revision` 衝突、中途失敗整個回滾、送出後 `draft_picks`／`league_statuses`／完成流程各表正確、`notify_draft_pick` **未**被觸發、放棄後可再解鎖、`unfinalize_league_teams` 對既有即時選秀聯盟的行為、設定觸發器、rollback 兩次後可重新套用。真正的雙連線鎖競爭 PGlite 做不到，改用下一項的雙連線驗收。
- **雙連線併發驗收**（必做；用暫時的本機或 CI 上的 PostgreSQL 容器，兩個 `pg` 連線，用 advisory lock 或 `pg_sleep` 控制先後，套用與正式庫相同的函式；不碰正式庫）：
  1. 解鎖 vs 手動 `draft_init`：兩種先後都不能留下「已解鎖但有籤表」。
  2. 解鎖 vs 排程 `auto_generate_draft_picks`：同上。
  3. 設定 `UPDATE`（改 `roster_positions` 或外籍上限）vs `offline_draft_start`：設定先提交→草稿的 `rounds` 用新設定；開始先提交→設定更新被觸發器拒絕。
  4. `transfer_league_manager` vs `offline_draft_start`：移轉先→草稿用新成員；開始先→移轉回 409。
  5. 兩個 `offline_draft_save`（同一 `draft_id`、同一 `revision`）：只有一個成功。
  6. `offline_draft_discard`＋`offline_draft_start` 之後，舊 `draft_id` 的 save／submit／discard 都回 `DRAFT_REPLACED`。
  7. 草稿期間 `draft_make_pick`、`draft_init` 被拒，`draft_picks` 仍全空、沒有 `draft` 通知。
  8. 取鎖順序：以上每組都跑兩種先後各數十次，不出現死鎖（`deadlock_detected`）或逾時。
- **等價測試（P1）**：抽出前後的 `update_league_lifecycle` 對同一份固定資料夾具，比較各表結果（對戰組合只比較合法性與筆數）。
- **API**：`tests/fake-postgrest.mjs` 的 RPC stub；權限矩陣（非成員 403、一般成員只讀、非管理員寫入 403、未鎖定、非 `pre-draft`、已送出）、`route-auth` 掃描。
- **前端**：Playwright＋系統 Chrome，`page.route('**/api/**')` 假資料：編輯器（輸入、違規、外籍計數、儲存、版本衝突、離開提醒）、預覽與送出、成員唯讀畫面、手機 390 與桌機 1280、淺色與深色；測試帳號只用 ZZ、測試聯盟。
- **變異驗證**（備份→還原）：外籍上限比較 `>` 改 `>=`、拿掉重複球員檢查、送出不檢查人數、解鎖不檢查籤表、送出後不鎖定、`revision` 不遞增、通知誤發、完成流程沒被呼叫等。

### 4.2 風險

| 風險 | 說明 | 緩解 |
|---|---|---|
| 動到 `update_league_lifecycle`（P1） | 關鍵函式，錯了影響所有聯盟的選秀結束 | 純搬移＋等價測試＋以正式庫現行定義為基底的差異證明；**保底方案 A 可不碰它** |
| `notify_draft_pick` 行為難以保證 | 在空籤表上 `UPDATE player_id` 會觸發通知函式，結果取決於其細節 | 送出用「刪空籤表後整批 INSERT」；PGlite 測試斷言沒有通知 |
| 即時選秀 API 破壞登錄 | 現有 `/draft/init`、`/draft/pick` 不看選秀方式 | 網站與資料庫雙重防線（2.5.1）；雙連線驗收第 7 項 |
| 鎖的競態與死鎖 | 鎖定、產生籤表、移轉、設定原本互不序列化 | 固定取鎖順序＋鎖內重查（2.5.2、2.5.3）；雙連線驗收 |
| 舊畫面覆蓋新草稿 | 放棄後重新開始，`revision` 又從 1 開始 | `draft_id`＋`revision` 雙重檢查（2.4、2.5） |
| 設定與登錄開始的競態 | PUT 設定非原子；觸發器看不到未提交的登錄列 | 開始登錄先鎖設定列再讀設定＋資料庫觸發器（2.5.3） |
| 解鎖缺口既有行為變更 | 即時選秀聯盟以後不能在有籤表時解鎖（API） | 與畫面現況一致（畫面本來就隱藏）；教學與訊息說明 |
| 逾期無人處理 | 沒有排程會收尾手動聯盟 | 提醒排程＋後台監控；硬停止後交網站管理員 |
| 登錄內容外洩 | 草稿可能被視為「結果」 | 成員只看進度（5.5）；草稿只有管理員讀得到；稽核表只有 `service_role` |
| JS／SQL 兩份規則漂移 | 之後改規則忘了一邊 | 共用表格測試資料＋`rule-owners.md` 記錄＋測試失敗即擋 |
| 草稿資料量 | 每聯盟 ≤ 250 筆＋稽核 | 可忽略 |
| 送出時間壓線 | 賽季開始前才送出，陣容列已不完整 | 硬停止（開始計分日前 1 天） |

---

## 5. 待維護者決定的問題清單

每題附選項與我的推薦。5.2、5.3、5.4、5.6 四題對應 #511「待確認」第 2、4、6、7 項。

### 5.1 完成流程：A 還是 B2？（本設計最大的決定）

- **A**：寫 `draft_picks`，聯盟暫時變 `drafting now`，等既有排程 15～16 分鐘處理。不動 `update_league_lifecycle`。
- **B2（推薦）**：抽出 `finish_draft_for_league`，送出當下完成，狀態直接 `post-draft & pre-season`。要動 `update_league_lifecycle`（機械式搬移）。
- 理由見 2.7。若選 A，我會在 P3 補上對 `drafting now` 副作用的處理（導覽列顯示、選秀室入口、移轉規則、教學文字）。

### 5.2 手動登錄的期限設定（#511 第 2 項）

- 選項：①軟期限＋提醒＋硬停止（開始計分日前 1 天）（**推薦**）；②嚴格期限，逾期自動放棄草稿並解鎖（類似即時選秀的失敗重置）；③不設期限，只靠開始計分日。
- 推薦①：不做破壞性自動動作（草稿是管理員的心血），並保留彈性；仍給足夠提醒與逾期可見性。
- 期限格式：只選**日期**（當日 23:59 截止），不要時段與整點／半點限制（推薦）。
- 期限上限：不晚於開始計分日前 2 天（推薦，與即時選秀同一緩衝）。

### 5.3 盟主決定時第 2 輪之後怎麼排（#511 第 4 項）

- 推薦：**依 S型**（維持已決定的預設）。手動登錄時第 2 輪起的順序只影響 `pick_number` 編號，不影響誰選到誰，也不影響 Waiver（只看第 1 輪），所以沒有必要讓管理員自訂每一輪（設計會大很多）。

### 5.4 手動登錄聯盟的第 1 輪順序何時、由誰決定（#511 第 6 項）

- 推薦：**開始登錄時由系統隨機產生**（與即時選秀的手動「產生選秀順序」同一套，依順位方式）；順位方式是盟主決定時，管理員在送出前可用既有「調整順位」排定，沒排就保持隨機（等同預設 S型）。
- 這個順序只用來決定 Waiver 順位與 `pick_number` 編號（1.8）。
- 另一選項：讓管理員在開始登錄前先排好才能開始（不推薦，多一個前置步驟）。

### 5.5 草稿內容誰看得到

- 推薦：**只有管理員與共同管理員**；一般成員只看到「登錄中」「期限」「整體進度（完成幾隊）」，送出後才看到結果。避免成員在登錄中看到半成品而爭議。
- 替代：全體成員可看草稿（透明但容易吵）。

### 5.6 手動登錄聯盟要不要做選秀前 12 小時的自動產生籤表（#511 第 7 項）

- 推薦：**不做**。手動登錄沒有選秀室、沒有時間點；所有排程本來就會自動略過（1.1）。籤表（第 1 輪順序）在管理員按「開始登錄」時才產生。

### 5.7 誰能送出

- 推薦：**管理員與共同管理員都可以**（與產生選秀順序、調整順位同一套權限）。替代：只有管理員可送出（更保守）。

### 5.8 外籍規則採哪個上限

- 推薦：**與即時選秀完全相同**（每隊外籍 ≤ `foreigner_active_limit`），另加 `foreigner_on_team_limit` 防護檢查（R7）。
- 附帶建議（不在本功能範圍）：伺服器端補上 `Active ≤ On Team` 的設定檢查（1.11 第 2 項）。

### 5.9 選秀後 Waiver 解凍日的計算基準

- 現行：完成當天（台灣日期）＋天數＋1。離線登錄若提早很多天送出，解凍日也會很早。
- 推薦：**維持現行語意（依送出當天）**；若要「依開始計分日前 N 天」才算，需另外設計。
- **需要決定的衝突**（2.9）：期限上限「開始計分日前 2 天」配上 `2 days` 的解凍設定，壓線送出時解凍日會落在開始計分日後 1 天。選項：①接受（只影響壓線送出、且設定 `2 days` 的聯盟，正式庫目前 1 個）；②期限上限改成「開始計分日前（解凍天數＋1）天」，保證解凍日不晚於開始計分日；③解凍日改成「送出當天算出的日期」與「開始計分日」取較早者。我傾向②（規則一致、不必改完成流程），但這會讓不同聯盟的期限上限不同，由維護者決定。

### 5.10 `available = false` 的球員能不能登錄

- 正式庫有 23 位 `available=false`。即時選秀的選人 RPC 沒擋；選秀頁的清單看不到；自動選人的排名候選看不到，但**待選清單優先路徑沒有檢查**（1.1 ⑤′），清單裡的不可選球員仍可能被自動選走。
- 推薦：**不能登錄**（R3）。若現場真的選了不可選球員，管理員需先請網站管理員修正球員資料，不開例外。

### 5.11 送出後的緊急更正

- 規格是「送出後不能修改」。推薦：**不做任何網站介面的更正功能**；只在文件寫一份給網站管理員的緊急處理說明（直接改資料庫的程序與稽核要求）。

### 5.12 解鎖缺口要不要在 P2 一併修正即時選秀

- 推薦：**一併修**（`unfinalize_league_teams` 擋「已有籤表」），並加教學說明。這會讓即時選秀聯盟在有籤表時不能用 API 解鎖（畫面本來就隱藏）。

### 5.13 草稿 `slot` 順序的意義

- 推薦：表單列序代表選秀輪次，但不強制。理由與影響見 2.7（只影響先發排位平手時的優先順序與選秀結果頁的輪次顯示）。

### 5.14 `draft_type` 加 check 約束

- 推薦：P2 新增約束 `check (draft_type in ('Live Draft','Manual Entry'))`（目前沒有約束，正式庫 64 個聯盟全是 `Live Draft`，不會違反）。

### 5.15 登錄開始時要不要通知全體成員

- 推薦：**通知**（提醒大家隊伍已鎖定、之後不能加入或退出）；儲存草稿不通知（2.10）。

---

## 附錄 A：唯讀查詢結果（2026-12-30，`begin read only`、rollback，只取彙總數字）

| 項目 | 結果 |
|---|---|
| `draft_type` 分布 | 排除測試聯盟：`Live Draft` × 60；**含測試聯盟的全部 64 個也都是 `Live Draft`**（沒有其他值） |
| 聯盟成員角色 | `member` 263、`Commissioner` 64、`Co-Commissioner` 40 |
| 參照 `draft_picks` 的外鍵 | 無（其他表沒有 FK 指向它；它自己的 FK 指向 `league_settings`、`managers`、`player_list`） |
| 隊數分布（正式聯盟） | 設定的隊數上限 `max_teams`：4 隊×15、6 隊×34、8 隊×4、10 隊×7；**實際成員數**：2 隊×2、4 隊×15、6 隊×32、8 隊×6、10 隊×5（#524 審查時的唯讀查詢） |
| 外籍上限（on-team／active）分布 | 4／3 ×36、3／3 ×7、3／2 ×5、2／2 ×3、4／4 ×2、5／4 ×2、無上限 ×1、4／2 ×1、5／3 ×1、6／4 ×1、1／1 ×1 |
| `foreigner_*_limit` 欄位型別 | 皆為 `integer`（null＝不限） |
| `roster_positions` | jsonb；正式聯盟 60 個全部含 `Minor`（舊 NA 格鍵）與 `1B,2B,3B,BN,C,CF,CI,LF,MI,OF,P,RF,RP,SP,SS,Util` |
| 每隊選秀人數（已有籤表的正式聯盟） | 10×1、12×2、13×2、15×2、16×6、17×2、18×6、19×2、20×12、21×6、22×5、23×2、24×2、25×10（聯盟數） |
| 每隊實際選到的外籍人數 | 0 位×4 隊、1 位×32、2 位×104、3 位×192、4 位×22；其中**剛好等於自己 active 上限**的：選到 3 位的 186 隊、選到 4 位的 20 隊（#524 審查時的唯讀查詢）；**超過各自 active 上限的隊數＝0** |
| `player_list` | `available = true`：外籍 30、本地 461；`available = false`：外籍 16、本地 7 |
| `post_draft_players_unfreeze_time` | `1 day` × 63、`2 days` × 1 |
| 鎖定與籤表一致性 | 「已鎖定但沒有籤表」0；「有籤表但未鎖定」0 |
| `draft_picks` 觸發器 | `draft_picks_broadcast_ins`／`_row`／`_del`、`notify_draft_pick`（`after update of player_id`） |
| `league_statuses` 觸發器 | `league_statuses_broadcast`、`notify_draft_start`、`update_league_statuses_updated_at` |
| `league_settings` 約束 | `draft_order_type` check、`public_join_requires_approval` check、`renewed_from` FK；**`draft_type` 沒有 check** |
| `notifications.kind` check | `trade, waiver, move, league, draft, highlight, system` |

## 附錄 B：本文件引用的主要檔案

- 選秀領域：`src/lib/server/domains/draft/{service,repo,autoLayout,index}.js`、`src/app/api/league/[leagueId]/draft/{init,order,pick,state,roster,queue}/route.js`、`src/lib/shared/{draftSequence,draftSlots,draftReset,draftWaitPoll,draftConfig}.js`。
- 資料庫：`supabase/migrations/20261118_draft_realtime_and_autopick.sql`、`20261120_draft_autopick_unconditional.sql`、`20261206_draft_autopick_2026.sql`、`20261206_draft_roster_layout.sql`、`20270126_draft_functions.sql`、`20270112_draft_notify.sql`、`20270135_league_roster_lock.sql`、`20270127_transfer_league_manager.sql`、`20270171_draft_room_open_30min.sql`（現行 `update_league_lifecycle`）、`20270172_draft_order_types.sql`；`supabase/baseline/00000000_baseline.sql`（`fn_reset_failed_drafts`）。
- 鎖定與設定：`src/lib/shared/{leagueSettingsLock,leagueSettingsSchema,teamTransfer,playerStatus,rosterSlots}.js`、`src/app/api/league-settings/route.js`、`src/app/api/league/[leagueId]/finalized/route.js`、`src/lib/server/domains/standings/service.js`（`setTeamsFinalized`）。
- 通知：`src/lib/server/notify.js`、`src/lib/shared/notificationKinds.js`。
- 畫面：`src/app/league/[leagueId]/{page,draft/page,league_settings/page,edit_league_settings/page}.js`、`src/components/overview/DraftPanel.js`、`src/components/league/DraftOrderEditor.js`、`src/components/leagueForm/*`。
- 教學：`src/lib/shared/guideContent.js`（`slug: 'draft'`）。
