# Supabase 函式索引

> 依資料庫即時盤點產生（含呼叫關係；最後盤點 2026-12-26，正式庫 public 共 139 個函式、18 個排程；已含 #417 的 purge_unverified_accounts 與 purge-unverified-accounts，在正式庫套用 migration 20270163 前實際是 138＋0 個，套用後為 140 個函式、19 個排程；#484 PR 3 另新增 rating_settle_tick、trg_test_league_inherit_renewal 與排程 rating-settle，在正式庫套用 migration 20270166～20270168 前不存在；#491 再新增 rating_apply_replay（migration 20270169），並把 rating_settle_tick、trg_test_league_inherit_renewal 的 EXECUTE 收回給只有擁有者；#484 PR 4b-2 的 migration 20270170 替歷史表加 lsi_multiplier、anchor_pull 兩欄並更新 rating_apply_replay，函式數量不變；#484 PR 7 的 migration 20270175 只替 managers 加 hide_from_leaderboard 欄位（玩家選擇不在全站積分排行顯示），沒有新增函式或排程，數量不變）。新增或移除函式、排程時請順手更新這份。
> 分類是「這個函式屬於哪個功能」，「誰在呼叫」欄是從資料庫實際查出來的：**排程**＝pg_cron、**觸發器**＝掛在哪張表、**程式**＝網站用 `.rpc()` 呼叫、**函式**＝被哪些函式呼叫；都沒有就是**手動**。

## 排程一覽

> 目前正式庫共 18 個 pg_cron 排程（盤點日 2026-12-26；下表已含 #417 新增的 purge-unverified-accounts，套用 migration 20270163 後為 19 個；#484 的 rating-settle 套用 migration 20270168 後為 20 個；#503 的 offline-draft-reminders 套用 migration 20270181 後為 21 個）。每個排程的白話說明、時間（台灣時間）與失敗時的影響，**以 `src/lib/shared/cronJobInfo.js` 為準**（後台「排程健康」頁顯示的就是它），這裡只列資料庫實際的設定，避免兩處分叉。

| 排程 | 時間（UTC，台灣＝+8） | 執行 |
|---|---|---|
| apply-player-transfers | `5 16 * * *` | `select public.apply_due_player_transfers()` |
| cpbl-live-runs-purge | `40 19 * * *` | `delete from public.cpbl_live_runs where ran_at < now() - interval '45 days'` |
| cpbl-live-tick | `* * * * *` | `select public.cpbl_live_tick()` |
| cpbl-trans-tick | `* * * * *` | `select public.cpbl_trans_tick()` |
| daily-standings-and-eligibility-refresh | `30 16 * * *` | `SELECT public.refresh_standings_and_eligibility();` |
| draft-maintenance | `*/30 * * * *` | `select public.run_draft_maintenance();` |
| draft-tick | `10 seconds` | `select public.draft_tick_all()` |
| matchup-rollover | `2 16 * * *` | `select public.run_matchup_refresh_logged();` |
| notifications-purge | `50 19 * * *` | `delete from public.notifications where created_at < now() - interval '60 days'` |
| notify-push | `* * * * *` | `select public.notify_push_tick()` |
| offline-draft-reminders | `0 1 * * *` | `select public.offline_draft_run_reminders();` |
| playoff-cycle | `5 */2 * * *` | `select public.run_playoff_cycle();` |
| purge-cron-run-history | `20 19 * * *` | `DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days'` |
| purge-unverified-accounts | `55 19 * * *` | `select public.purge_unverified_accounts();` |
| rating-settle | `10 17 * * *` | `select public.rating_settle_tick();` |
| refresh-league-standings | `10,25,40,55 * * * *` | `select public.refresh_league_standings();` |
| scrape-do-usage-purge | `45 19 * * *` | `delete from public.scrape_do_usage where used_at < now() - interval '400 days'` |
| trade-cycle | `*/5 * * * *` | `select public.run_trade_cycle();` |
| update-league-status-every-minute | `* * * * *` | `select update_league_lifecycle();` |
| update-matchup-scores-job | `0 * * * *` | `SELECT update_matchup_scores();` |
| waiver-cycle | `*/10 * * * *` | `select public.run_waiver_cycle();` |

## 選秀

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `draft_tick_all` | 每 10 秒掃描所有進行中的選秀，逐一呼叫 draft_tick_league | 排程 draft-tick |
| `draft_tick_league` | 單一聯盟的選秀「滴答」：時間到就自動選人、推進輪次（也是網站在選秀室會呼叫的入口）。手動登錄聯盟直接回 `manual_entry`（第二道防線，#503 P2，20270178） | 程式；函式 draft_tick_all |
| `draft_choose_player` | 自動選秀要選誰：先取願望清單，再依 2026 球季 Z 分數排名，並遵守洋將上限 | 函式 draft_tick_league |
| `draft_pick_duration_seconds` | 把「每次選秀時限」設定文字轉成秒數 | 函式 draft_init、draft_make_pick、draft_notify_progress、draft_tick_league |
| `draft_roster_layout` | 選秀結束後，依守位資格把每隊球員自動排進先發／板凳 | 函式 repair_draft_roster_positions、update_league_lifecycle |
| `_draft_match_try` | draft_roster_layout 內部用的二分圖配對（遞迴） | 函式 draft_roster_layout |
| `repair_draft_roster_positions` | 【手動工具】對已經選完的聯盟重跑一次陣容排位 | 手動 |
| `auto_generate_draft_picks` | 選秀開始前 12 小時內，為還沒有籤表的聯盟產生選秀順序：**依 league_settings.draft_order_type**（snake／linear；commissioner 在自動路徑時盟主還沒排，預設 snake），第 1 輪基準順序用 `order by random()` 隨機決定（不再依 joined_at）；產生時把 draft_order_decided_at 清成 null，Waiver 初始順位依第 1 輪倒序（寫入前先清掉該聯盟殘留的 Waiver 順位，避免撞上 uniq_league_rank，#532／20270176；選秀結束時 update_league_lifecycle 的 G-0 會以第 1 輪倒序重寫）（#511，20270174）。20270178（#503 P2）起不處理手動登錄聯盟，依 league_id 排序，每個聯盟先取 league_join → draft_tick 再重查條件 | 函式 run_draft_maintenance（排程 draft-maintenance） |
| `fn_reset_failed_drafts` | 選秀開始超過 30 分鐘卻沒有人選，視為失敗，重置籤表與 Waiver 順位並記錄；同時把 draft_order_decided_at 清成 null（順序已刪除，「盟主已排」不再成立，#519，20270174）。全專案唯一會刪除 draft_picks 的路徑 | 函式 run_draft_maintenance（排程 draft-maintenance） |
| `run_draft_maintenance` | 合併：先 fn_reset_failed_drafts，再 auto_generate_draft_picks（排程 draft-maintenance，每 30 分鐘） | 排程 draft-maintenance |
| `assert_draft_grid` | 選秀時間必須落在整點或半點（:00／:30） | 函式 trg_draft_reschedule_slots_slot、trg_league_settings_draft_slot |
| `assert_draft_slot_free` | 選秀時間不能和別的聯盟撞（觸發器檢查用） | 函式 trg_draft_reschedule_slots_slot、trg_league_settings_draft_slot |
| `trg_draft_reschedule_slots_slot` | 觸發器：改期時段寫入前檢查 | 觸發器 draft_reschedule_slots |
| `trg_league_settings_draft_slot` | 觸發器：聯盟設定改選秀時間時檢查 | 觸發器 league_settings |
| `trg_league_settings_draft_guard` | 觸發器：已經產生籤表時不能改 draft_type（DRAFT_TYPE_LOCKED，#524 審查、#503 P2，20270178；20270180 起草稿存在時也鎖選秀方式、順位方式、隊伍數、名單配置、兩個外籍上限，並禁止設定線上選秀時間（OFFLINE_DRAFT_LOCKED）） | 觸發器 league_settings（league_settings_draft_guard_trg） |
| `update_draft_roster_updated_at` | 觸發器：draft_roster_assignments 更新時間 | 觸發器 draft_roster_assignments |
| `draft_init` | 產生選秀順序：不給 p_pick_sequence＝依傳入的隊伍順序與輪數寫入 draft_picks（snake）；給了＝照網站端算好的整份序列（目前用在順序 linear，檢查長度、成員、每輪每人一次）。並設定開始時間，並把 league_settings.draft_order_decided_at 清成 null；已經產生過就拒絕（DRAFT_EXISTS）（#503、#511，20270172）。20270178（#503 P2）起取鎖順序 league_join → draft_tick，鎖內重查已鎖定隊伍（NOT_FINALIZED），手動登錄聯盟回 409 MANUAL_ENTRY_LEAGUE；寫入籤表改呼叫 `_draft_build_picks` | 程式 |
| `_draft_build_picks` | 檢查整份序列並寫入空籤表（從 draft_init 抽出，內容不變；不取鎖、不檢查選秀方式）。revoke all，任何角色都不能直接呼叫，只給 draft_init（與之後的手動登錄開始）在內部用（#503 P2，20270178） | 函式 draft_init |
| `draft_reorder` | 選秀開始前調整順位：與選秀引擎同一把鎖，檢查 pre-draft、已產生順序、沒有人被選走、成員集合相同；調整第 1 輪順序（linear 其他輪同一順序、snake 與 commissioner 其他輪依 S型連動），成功後把 draft_order_decided_at 設為現在（盟主已排）。不動 deadline。20270173（#521）起只更新「真的會變」的順位，並回傳 `changed`（有任何順位改變）、`changed_picks`、`saved_at`（儲存時間，用 clock_timestamp()）、`previous_first_round`，網站依此決定要不要通知（在同一個交易鎖內比較，兩個請求交錯也不會重複通知或漏通知）；舊函式沒有這些欄位時網站退回舊做法（#503、#511、#521，20270172、20270173）。20270178 起取鎖順序 league_join → draft_tick | 程式 |
| `draft_make_pick` | 玩家在選秀室選人：鎖定該聯盟、驗證輪到誰／球員還沒被選／洋將上限，寫入選秀結果並推進到下一順位。手動登錄聯盟回 409 MANUAL_ENTRY_LEAGUE（#503 P2，20270178） | 程式 |
| `reorder_draft_queue` | 重新排列自己的選秀待選清單（一次最多 500 筆） | 程式 |
| `draft_broadcast` | 用 Supabase Realtime 對 draft-room-<聯盟> 頻道廣播「選秀有變動」，選秀室收到後重新讀取；失敗只記警告 | 函式 trg_draft_picks_broadcast_del、trg_draft_picks_broadcast_ins、trg_draft_picks_broadcast_row、trg_league_statuses_broadcast |
| `draft_notify_progress` | 選秀進度通知：輪到你、快輪到你（含選秀開始）時發通知給對應玩家 | 函式 trg_draft_notify_pick、trg_draft_notify_start |
| `trg_draft_notify_pick` | 觸發器：選秀順位被選走後，呼叫 draft_notify_progress | 觸發器 draft_picks |
| `trg_draft_notify_start` | 觸發器：聯盟狀態改成選秀中時，呼叫 draft_notify_progress | 觸發器 league_statuses |
| `trg_draft_picks_broadcast_del` | 觸發器：刪除選秀順位後（整批）廣播 draft_broadcast | 觸發器 draft_picks |
| `trg_draft_picks_broadcast_ins` | 觸發器：新增選秀順位後（整批）廣播 draft_broadcast | 觸發器 draft_picks |
| `trg_draft_picks_broadcast_row` | 觸發器：更新單筆選秀順位後廣播 draft_broadcast | 觸發器 draft_picks |
| `trg_league_statuses_broadcast` | 觸發器：聯盟狀態改變時廣播（帶新狀態） | 觸發器 league_statuses |

## 聯盟生命週期、對戰、賽季

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `update_league_lifecycle` | 每分鐘檢查聯盟狀態轉換（選秀前→選秀中→季前→賽季中…；選秀開始前 30 分鐘開放選秀室）；選秀最後一手超過 15 分鐘時呼叫 finish_draft_for_league 收尾 | 排程 update-league-status-every-minute |
| `finish_draft_for_league` | 選秀結束收尾（#503 P1，20270177；原本寫在 update_league_lifecycle 內，原封不動搬出）：被選球員 On Team、其餘進 Waiver（解凍日＝完成當天＋天數＋1）、依 draft_roster_layout 寫整季陣容、Waiver 順位依第 1 輪倒序、排例行賽對戰（奇數隊的輪空：manager_id_a 放真人、manager_id_b 放 NULL，#541／20270182）、狀態改 post-draft & pre-season。不檢查狀態與 15 分鐘門檻（呼叫端負責）；只給 service_role | 函式 update_league_lifecycle（之後手動登錄送出也會呼叫） |
| `update_matchup_scores` | 每小時重算所有對戰比分與勝負（排程 update-matchup-scores-job；網站也會呼叫） | 排程 update-matchup-scores-job；程式；函式 run_matchup_refresh |
| `fn_compare_category_scores` | 比較單一項目的兩邊數值，決定得分或平手（update_matchup_scores／archive_matchup_categories 共用） | 函式 archive_matchup_categories、update_matchup_scores |
| `archive_matchup_categories` | 賽季結束時把各項目的勝負封存 | 函式 archive_season |
| `archive_season` | 封存整個賽季（參數是賽季年份）：把已結束、還沒封存的聯盟寫進 archived_leagues，並把週數據、最終排名、各項目勝負寫成固定資料。觸發器 trg_archived_leagues_series 只負責串歷史系列，不會呼叫它 | 手動（資料庫與程式內都沒有呼叫端；賽季全部結束後在 SQL Editor 執行 `select public.archive_season(年份)`，見 CHECKLIST.md） |
| `trg_archived_leagues_series` | 觸發器：封存聯盟時串起歷史賽季系列 | 觸發器 archived_leagues |
| `link_league_series` | 【手動工具】把多個聯盟連成同一個歷史系列 | 手動 |
| `import_season_rankings` | 【手動工具】匯入歷史賽季排名 | 手動 |
| `run_playoff_cycle` | 掃賽季中／季後賽中的聯盟：有季後賽的呼叫 playoff_cycle_league，「無季後賽」的呼叫 playoff_finish_no_playoffs（排程 playoff-cycle，每 2 小時的 :05） | 排程 playoff-cycle |
| `playoff_finish_no_playoffs` | 「無季後賽」聯盟收尾：例行賽定案後以例行賽排名寫最終排名、全員記淘汰、狀態改 finished（不排任何排名賽） | 函式 run_playoff_cycle |
| `playoff_cycle_league` | 單一聯盟：例行賽定案後定種子 → 排下一輪（季後賽＋排名賽）→ 寫平手勝者 → 寫淘汰名單 → 全部確定後寫最終排名 | 函式 run_playoff_cycle |
| `playoff_engine` | 季後賽＋排名賽的賽制引擎：給種子與對戰結果，推算整張對戰圖（含尚未打的場次）與已確定的名次 | 函式 playoff_plan |
| `playoff_plan` | 對戰圖資料（沒有種子時用即時排名預測）；網站經 /api/league/[id]/playoff-plan 呼叫 | 程式；函式 playoff_cycle_league |
| `playoff_std_order` | 標準對戰順序（1v8、4v5、2v7、3v6 …） | 函式 playoff_engine |
| `update_league_final_standings_updated_at` | 觸發器：最終排名更新時間 | 觸發器 league_final_standings |
| `refresh_standings_and_eligibility` | 每天 00:30（台灣）刷新守位視圖與聯盟排名 | 排程 daily-standings-and-eligibility-refresh |
| `refresh_league_standings` | 合併：刷新排名與即時排名兩個物化視圖（排程 refresh-league-standings，每 15 分鐘） | 排程 refresh-league-standings |
| `run_matchup_refresh` | 依序更新對戰比分、刷新排名與即時排名視圖；每一步失敗各自記錄，回傳 { ok, errors } | 函式 run_matchup_refresh_logged；程式 |
| `run_matchup_refresh_logged` | 排程 matchup-rollover 的入口：呼叫 run_matchup_refresh，並把結果寫進 cron_business_runs（函式回報 ok:false 時 pg_cron 仍顯示成功，靠這張表才看得出失敗） | 排程 matchup-rollover |
| `standings_tb_resolve` | 同分排序（遞迴）：依序用對戰、共同對手等規則拆開同分的隊伍（規則見 standings_tb_split） | 函式 standings_tb_split、standings_tiebreak_ranks |
| `standings_tb_sides` | 同分排序用：列出聯盟已定案對戰的兩邊成績（H2H 逐項或勝負） | 函式 standings_tb_resolve、standings_tiebreak_ranks |
| `standings_tb_split` | 同分排序用：依一組數值把同分的隊伍分成較高／較低的小組，全部相同則回傳 null（無法拆開） | 函式 standings_tb_resolve |
| `standings_tiebreak_ranks` | 算出整個聯盟的同分排序名次（網站排名頁與 tie-break 說明使用） | 手動 |
| `apply_league_schedule_delay` | 賽程順延：刪掉被用掉的那一週，把後面的週次依對照表改編號與日期（該週已有對戰資料就拒絕） | 程式 |
| `replace_league_schedule` | 整份取代聯盟賽程（最多 60 週，一個交易內完成） | 程式 |
| `replace_league_weights` | 整份取代聯盟的得分權重（Fantasy Points 聯盟，最多 200 項） | 程式 |
| `get_roster_percentages` | 全站球員持有率：分母是狀態不是選秀前（pre-draft）也不是選秀中（drafting now）的非測試聯盟數；分子是所有非測試聯盟中「On Team」持有該球員的聯盟數（不限已開打的聯盟）；回傳百分比（四捨五入的整數） | 程式 |
| `rating_settle_tick` | 排程 rating-settle 的入口（每天一次）：經 pg_net 呼叫網站的 /api/cron/rating-settle，由網站整批重放並更新玩家戰績分（開關 rating_enabled 預設關閉） | 排程 rating-settle |
| `trg_test_league_inherit_renewal` | 觸發器：續開的聯盟若來源聯盟是測試聯盟，新聯盟也標為測試聯盟（#484，積分不計測試聯盟） | 觸發器 league_settings |
| `rating_apply_replay` | 玩家戰績分的整批重寫：同一個交易內刪除自某結算日起的歷史、寫回、更新 manager_ratings、移除不存在的玩家；advisory lock（同時只有一個結算在寫，拿不到鎖回傳 busy）加讀取指紋（歷史表列數與最大 id 不符回傳 stale，沒有任何改動）；沒有任何 Elo 運算（#491）；讀取指紋是用 offset 分頁讀出來的，不是同一個快照，讀取期間若別的結算改動，只會在鎖內比對不符而回傳 stale，或最多少改寫一次、隔天自動補齊（#495）；migration 20270169 必須在開啟 rating_enabled 之前套用，否則結算會找不到這個函式而失敗（開關預設關閉，只部署網站程式時不受影響）；migration 20270170（#484 PR 4b-2）起歷史列帶 lsi_multiplier（聯盟強度 K 倍率）與 anchor_pull（錨點拉回量）兩欄，p_history 的這兩個欄位可省略（預設 1 與 0），20270170 同樣必須在開啟 rating_enabled 之前套用（網站新版讀取歷史時會選這兩欄） | 程式（/api/cron/rating-settle） |

## Waiver

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `run_waiver_cycle` | 合併：一次呼叫跑完所有輪次，01:00（台灣）後再清理（排程 waiver-cycle，每 10 分鐘） | 排程 waiver-cycle |
| `process_daily_waivers` | 一輪 Waiver 處理（每位玩家最多成功一筆，依優先順位輪流） | 函式 run_waiver_cycle |
| `clear_unclaimed_waivers_to_fa` | 把到期且沒有申請的 Waiver 球員轉成自由球員 | 函式 run_waiver_cycle |
| `add_waiver_claim` | 提出 Waiver 申請：鎖定該玩家、檢查球員持有狀態與（可選的）要丟的球員，排進申請順序 | 程式 |
| `remove_waiver_claim` | 取消「待處理」的 Waiver 申請；已處理完畢（Success／Fail）的是歷史紀錄，不能取消 | 程式 |
| `reorder_waiver_claims` | 重新排列自己的 Waiver 申請順序（一次最多 100 筆，編號不可重複） | 程式 |
| `acquisition_window` | 查某一天所在的「異動週」區間（schedule_week 的 add 週），Waiver 與加退每週上限用 | 函式 process_daily_waivers（網站不直接呼叫；`src/lib/server/addWindow.js` 另寫一份相同邏輯，兩邊要一致） |

## 交易

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `run_trade_cycle` | 合併：先取消過期交易，再履行已接受的交易（排程 trade-cycle，每 5 分鐘） | 排程 trade-cycle |
| `process_accepted_trades` | 履行已接受的交易（履行前先鎖住並重新確認仍是 accepted——管理員可能剛否決；再驗證陣容、交換球員、記錄） | 函式 run_trade_cycle（排程 trade-cycle） |
| `auto_cancel_expired_trades` | 超過交易大限、或賽季結束隔天，自動取消待處理／已接受的交易 | 函式 run_trade_cycle（排程 trade-cycle） |
| `trade_deadline_date` | 把交易截止日設定轉成日期 | 函式 auto_cancel_expired_trades、trade_deadline_passed |
| `trade_deadline_passed` | 這個聯盟的交易截止日過了沒 | 函式 process_accepted_trades |
| `fn_sync_roster_after_trade` | 交易成立後同步陣容 | 函式 process_accepted_trades |
| `fn_validate_trade_roster` | 交易後的陣容是否合規 | 函式 process_accepted_trades |
| `trade_add_veto` | 對已接受（待執行）的交易投否決票（同一個人只能投一次），回傳目前的否決票名單 | 程式 |

## 陣容與異動

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `add_drop_player` | 加人（可同時丟人）：鎖定該玩家的陣容，驗證名單上限／洋將／每週異動次數等限制，寫入持有、異動紀錄並把陣容往後同步 | 程式 |
| `drop_player` | 丟人：直接釋出或進 Waiver（依 drop_mode），寫入異動紀錄並同步後續日期的陣容；以 request_id 避免重複送出 | 程式 |
| `roster_move` | 調整先發／板凳位置（一次最多 10 筆）：驗證各位置人數與洋將上限後更新當天陣容，並往後同步 | 程式 |
| `sync_roster_forward` | 把某天的陣容位置往後複製（加退人、換位後呼叫）：之後所有「位置和來源日不同」的日期都會被改成來源日的位置，不在來源日名單的球員改成 BN（不會判斷哪些日期是手動調整過的）；來源日沒有陣容時，改用之後最近一天當來源 | 函式 add_drop_player、drop_player、roster_move（網站不直接呼叫；`scripts/atomicity-382` 測試腳本會直接呼叫） |

## 聯盟成員、隊伍名單

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `join_league` | 加入聯盟：鎖定該聯盟，檢查狀態（選秀前）、隊伍名單是否已鎖定（已鎖定回 403）、重複加入、人數上限（別人尚未回覆的待處理邀請也占名額），建立成員資料 | 程式 |
| `remove_league_member` | 退出／移除成員：隊伍名單已鎖定時不行，不能移除管理員本人 | 程式 |
| `finalize_league_teams` | 鎖定隊伍名單（只有選秀前可以；成員人數必須是偶數）；已鎖定時直接回傳 alreadyFinalized，這個函式不會解除鎖定；鎖定後新成員不能加入、成員不能退出 | 程式 |
| `unfinalize_league_teams` | 解除鎖定隊伍名單（#503 P2，20270178）：取 league_join 鎖，只有選秀前、而且還沒有籤表才刪鎖定紀錄（已有籤表回 409 DRAFT_EXISTS）；本來就沒鎖定回 alreadyUnfinalized。20270180（P3）起手動登錄草稿存在時也拒絕（409 OFFLINE_DRAFT_STARTED） | 程式 |
| `offline_draft_start` | 手動登錄：開始登錄（#503 P3，20270180）。取 league_join → draft_tick → 設定列，鎖內檢查手動登錄、選秀前、已鎖定、沒有草稿與籤表、沒有線上選秀時間；人數由 SQL 依名單配置計算；用 `_draft_build_picks` 建空籤表，建草稿列（新 draft_id、revision 1）與稽核 | 程式（P4 起） |
| `offline_draft_save` | 手動登錄：儲存草稿（整份取代）。R0（draft_id、revision 等）＋規則 R1～R7，有任何違規就整份拒絕（422，回傳全部違規）；revision +1，稽核記錄增減與移動 | 程式（P4 起） |
| `offline_draft_submit` | 手動登錄：送出。硬停止（開始計分日前 1 天起）、R9（每隊剛好 rounds 人）、R10（重新檢查可選與外籍）；先刪空籤表再一次 insert 寫入 draft_picks（不觸發輪到你選秀通知），同一個交易呼叫 finish_draft_for_league | 程式（P4 起） |
| `offline_draft_discard` | 手動登錄：放棄草稿（draft_id、revision 都要相同）。刪草稿列、內容、空籤表；稽核保留 | 程式（P4 起） |
| `offline_draft_run_reminders` | 手動登錄的期限提醒（#503 P6，20270181）。每天台灣 09:00，對手動登錄、pre-draft、還沒送出的聯盟，依台灣日期發 draft 通知給管理員與共同管理員：期限前 3 天／前 1 天／當天、逾期第 2／4／6 天、硬停止前 1 天與當天（一天最多一種，硬停止優先）；去重鍵 `offline-remind:<聯盟>:<draft_id 或 none>:<事件>:<日期>`。不刪草稿、不送出 | 排程 offline-draft-reminders |
| `_offline_draft_entries_ok`、`_offline_draft_violations`、`_offline_draft_entries_json`、`_offline_draft_state_error` | 手動登錄的內部函式：格式檢查、規則 R1～R7／R9（與 src/lib/shared/offlineDraftRules.js 逐字相同，有對照測試）、草稿內容、R0 檢查。revoke all，任何角色都不能直接呼叫 | 函式 offline_draft_* |
| `transfer_league_manager` | 把某位成員的隊伍整個轉給另一位玩家（對戰、陣容、選秀順位、交易等相關資料的擁有者逐表改成新玩家）；管理員不能被移轉、新玩家不能已在聯盟內或在相關資料表已有資料，回傳各表更新結果 | 函式 accept_league_transfer_request；程式 |
| `accept_league_transfer_request` | 接受「隊伍移轉請求」：驗證請求仍有效、未過期、是被指定的新玩家，再呼叫 transfer_league_manager | 程式 |

## 球員、中職異動

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `apply_due_player_transfers` | 每天套用「到期的球員轉隊」 | 排程 apply-player-transfers；程式 |
| `record_player_transfer` | 登記球員轉隊（排定生效日） | 程式 |
| `cancel_player_transfer` | 取消尚未生效的轉隊 | 程式 |
| `set_player_initial_team` | 設定球員的初始球隊 | 程式 |
| `player_team_on` | 查某位球員在某一天屬於哪支球隊 | 函式 cancel_player_transfer、set_player_initial_team |
| `trg_player_team_history` | 觸發器：球隊變更時寫入轉隊歷史 | 觸發器 player_list |
| `delete_player_cascade` | 刪除球員並連帶清掉所有相關資料 | 程式 |
| `player_delete_impact` | 刪除前預覽會影響哪些資料表 | 程式 |
| `init_player_status` | 觸發器：新增球員時建立真實狀態 | 觸發器 player_list |
| `normalize_player_original_name` | 觸發器：整理球員原名 | 觸發器 player_list |
| `sync_cpbl_player_status` | 觸發器：中職升降登錄異動寫入後同步球員真實狀態 | 觸發器 real_life_transactions |
| `auto_apply_season_major` | 觸發器：寫入開季一軍名單時自動記錄異動 | 觸發器 season_start_major |
| `auto_handle_season_registration_sync` | 觸發器：寫入季初登錄名單時自動記錄異動 | 觸發器 season_start_registration |
| `cpbl_backfill_tick` | 中職官網比賽數據補抓（由 20261205 設定的臨時排程使用，補完會自己停止） | 手動 |
| `release_player` | 【後台】球員釋出成自由球員：把現有的轉隊紀錄結束（end_date 設為生效日前一天，不是新增一筆）；只有生效日 ≤ 今天才把 player_list.team 清成空，未來日期要等排程 apply-player-transfers | 程式 |
| `player_ownership_periods` | 球員在某聯盟例行賽期間的持有區間（含無人持有的市場區間），球員詳細視窗「持有區間」分頁使用 | 程式 |

## 中職即時資料

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `cpbl_live_tick` | 排程 cpbl-live-tick 的入口：判斷此刻有沒有比賽進行／即將開打（含賽後 30 分鐘更正窗口），有才經 pg_net 呼叫網站抓即時比數與 box score；開關關閉或官網擋住時不呼叫 | 排程 cpbl-live-tick |
| `cpbl_trans_tick` | 排程 cpbl-trans-tick 的入口：在開賽前窗口內依設定間隔呼叫網站抓中職升降登錄；system_settings.cpbl_trans_auto 關閉時不呼叫 | 排程 cpbl-trans-tick |
| `replace_real_life_transactions` | 後台匯入升降登錄：依日期取代（或只新增）真實異動資料，回傳刪除／新增／略過筆數 | 程式 |
| `replace_starting_lineup` | 取代某天某隊（某場）的先發名單（manual 手動或 auto 自動來源） | 程式 |
| `replace_starting_pitchers` | 取代某天的先發投手預告 | 程式 |
| `scrape_do_usage_summary` | 後台用：Scrape.do 本月／今日已用額度、執行次數、最後一次剩餘額度（依來源統計） | 程式 |

## 通知

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `notify_one` | 寫一筆通知給單一玩家：尊重總開關（notifications_enabled）與個人偏好、靜音聯盟；邀請類不看偏好；同一 dedupe_key 不重複 | 函式 draft_notify_progress、trg_notify_feedback_new、trg_notify_feedback_reply、trg_notify_invite、trg_notify_join_request、trg_notify_trade、trg_notify_waiver；程式 |
| `notify_many` | 一次寫入多筆通知（最多 5000 筆，整批只查一次總開關） | 程式 |
| `notify_league_members` | 通知聯盟所有成員（可排除某人），逐人檢查偏好 | 函式 trg_notify_transaction |
| `notify_pref_allows` | 這位玩家對這個類型的通知有沒有開、這個聯盟有沒有被靜音 | 函式 notify_league_members、notify_many、notify_one、trg_notify_announcement |
| `notify_league_name` | 取聯盟名稱（沒有就用「聯盟」），組通知文字用 | 函式 draft_notify_progress、trg_notify_invite、trg_notify_join_request、trg_notify_trade、trg_notify_transaction、trg_notify_waiver |
| `notify_nick` | 取某位玩家在聯盟裡的暱稱（沒有就用玩家名稱），組通知文字用 | 函式 trg_notify_trade、trg_notify_transaction |
| `notify_players` | 把一串球員編號轉成「、」分隔的球員名稱，交易通知用 | 函式 trg_notify_trade |
| `claim_pending_pushes` | 推播工作領取：把最近 1 天尚未推播且收件人有訂閱的通知標為已推播並回傳；沒有訂閱或關閉推播的直接標記略過 | 程式 |
| `notify_push_tick` | 排程 notify-push 的入口（每分鐘）：有待推播通知才經 pg_net 呼叫網站的推播 flush；通知總開關關閉時不推播 | 排程 notify-push |
| `notify_push_wake` | 觸發器：新通知寫入後立刻喚起推播 flush（同一交易只喚起一次；push_instant_enabled 關閉時不喚起），讓推播不用等排程 | 觸發器 notifications |
| `trg_notify_announcement` | 觸發器：公告啟用時通知所有玩家 | 觸發器 announcements |
| `trg_notify_feedback_new` | 觸發器：收到新的意見反映時通知所有管理員 | 觸發器 feedback_tickets |
| `trg_notify_feedback_reply` | 觸發器：管理員回覆意見反映時通知提出的人 | 觸發器 feedback_tickets |
| `trg_notify_invite` | 觸發器：邀請建立時通知被邀請的人；撤銷（cancelled）時刪除對方尚未讀的邀請通知；接受／婉拒時通知聯盟的管理員與副管理員 | 觸發器 league_invites |
| `trg_notify_join_request` | 觸發器：有人申請加入聯盟時通知管理員；申請被處理時通知申請人 | 觸發器 league_join_requests |
| `trg_notify_trade` | 觸發器：交易提案、接受、拒絕、撤回、被否決、自動取消（陣容超限／球員異動／過截止日）時，通知發起人或收件人；交易成立（processed）時通知雙方，並通知聯盟其他成員（種類 move） | 觸發器 pending_trade |
| `trg_notify_transaction` | 觸發器：加退球員（ADD／DROP／WAIVER）時通知聯盟其他成員 | 觸發器 transactions |
| `trg_notify_waiver` | 觸發器：Waiver 申請成功或失敗時通知申請人 | 觸發器 waiver_claims |

## 帳號、登入、意見反映

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `login_rate_fail` | 登入失敗計次：視窗內超過上限就鎖定，回傳是否剛好進入鎖定 | 程式 |
| `login_rate_status` | 查一組登入鍵（帳號／IP）目前是否被鎖定，回傳最晚的解鎖時間 | 程式 |
| `login_rate_clear` | 登入成功後清除該鍵的失敗紀錄 | 程式 |
| `purge_unverified_accounts` | 刪除「email 未驗證超過 N 天（預設 30）、最近 N 天沒重寄驗證信、沒有任何參照資料」的帳號；`p_dry_run` 只預覽；結果寫進 cron_business_runs | 排程 purge-unverified-accounts |
| `login_unlock_set` | 被鎖定時寄解鎖信：記下解鎖 token 的雜湊與到期時間（已有未過期的就不重複產生） | 程式 |
| `login_unlock_use` | 使用解鎖連結：token 雜湊對得上且未過期就刪除鎖定紀錄 | 程式 |
| `password_hash` | 用 bcrypt（cost 10）雜湊密碼 | 程式 |
| `password_verify` | 驗證密碼；雜湊格式不對時也做一次假運算，避免用時間差判斷帳號是否存在 | 程式 |
| `bump_session_epoch` | 把玩家的 session 世代 +1，讓所有裝置上的登入失效（登出所有裝置） | 程式 |
| `claim_daily_email_quota` | 驗證信每日寄送額度：以台灣日期計次，回傳 integer（當天第幾封）；超過上限回傳 NULL | 程式 |
| `trg_feedback_daily_limit` | 觸發器：意見反映每人每天（台灣日期）最多 5 則 | 觸發器 feedback_tickets |

## 額度（建立聯盟）

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `consume_league_quota` | 建立聯盟時扣額度 | 程式 |
| `refund_league_quota` | 退還額度 | 程式 |
| `sync_league_quota` | 同步玩家的額度 | 程式；函式 consume_league_quota |

## 共用、測試工具

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `set_updated_at` | 觸發器：寫入更新時間（共用） | 觸發器 announcements、draft_reschedule_slots、system_settings |
| `update_updated_at_column` | 觸發器：寫入更新時間（共用，掛在最多張表） | 觸發器 league_matchups、league_playoff_eliminated、league_playoff_seeds、league_roster_positions、league_settings、league_stat_category_weights、league_statuses、storage.objects、waiver_claims、waiver_priority |
| `sim_season_advance` | 【測試工具】模擬賽季：把已過的模擬比賽補上比分並產生假數據（配合 supabase/sim/） | 手動 |
| `cron_recent_runs` | 單一排程最近幾次的執行紀錄（pg_cron，保留 3 天），給後台排程健康頁用 | 程式 |
| `taiwan_today` | 台灣日期的「今天」（Asia/Taipei），給觸發器與函式共用 | 函式 auto_apply_season_major、auto_handle_season_registration_sync、sync_cpbl_player_status |
| `sim_boxscores_atbats` | 【測試工具】為模擬賽季的 box score 補上逐打席紀錄 | 手動 |
| `sim_boxscores_fill` | 【測試工具】為模擬賽季已有成績的比賽產生 box score | 手動 |
| `sim_fill_atbats` | 【測試工具】依打者與投手的成績推算逐打席內容（sim_boxscores_* 內部用） | 函式 sim_boxscores_atbats、sim_boxscores_fill |
| `sim_game_stats` | 【測試工具】依模擬賽程的比分產生假打擊／投球成績（可先重設） | 手動 |
