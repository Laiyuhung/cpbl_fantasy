# Supabase 函式索引

> 依資料庫即時盤點產生（含呼叫關係）。新增或移除函式時請順手更新這份。
> 分類是「這個函式屬於哪個功能」，「誰在呼叫」欄是從資料庫實際查出來的：**排程**＝pg_cron、**觸發器**＝掛在哪張表、**程式**＝網站用 `.rpc()` 呼叫、**函式**＝被哪些函式呼叫；都沒有就是**手動**。

## 排程一覽

| 排程 | 時間（UTC，台灣＝+8） | 執行 |
|---|---|---|
| update-matchup-scores-job | `0 * * * *` | `SELECT update_matchup_scores();` |
| daily-standings-and-eligibility-refresh | `30 16 * * *` | `SELECT public.refresh_standings_and_eligibility();` |
| draft-tick | `10 seconds` | `select public.draft_tick_all()` |
| purge-cron-run-history | `20 19 * * *` | `DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days'` |
| apply-player-transfers | `5 16 * * *` | `select public.apply_due_player_transfers()` |
| update-league-status-every-15-mins | `*/15 * * * *` | `select update_league_lifecycle();` |
| waiver-cycle | `*/10 * * * *` | `select public.run_waiver_cycle();` |
| refresh-league-standings | `10,25,40,55 * * * *` | `select public.refresh_league_standings();` |
| playoff-cycle | `5,35 * * * *` | `select public.run_playoff_cycle();` |
| draft-maintenance | `*/30 * * * *` | `select public.run_draft_maintenance();` |
| trade-cycle | `*/5 * * * *` | `select public.run_trade_cycle();` |

## 選秀

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `draft_tick_all` | 每 10 秒掃描所有進行中的選秀，逐一呼叫 draft_tick_league | 排程 draft-tick |
| `draft_tick_league` | 單一聯盟的選秀「滴答」：時間到就自動選人、推進輪次（也是網站在選秀室會呼叫的入口） | 程式；函式 draft_tick_all |
| `draft_choose_player` | 自動選秀要選誰：先取願望清單，再依 2026 球季 Z 分數排名，並遵守洋將上限 | 函式 draft_tick_league |
| `draft_pick_duration_seconds` | 把「每次選秀時限」設定文字轉成秒數 | 函式 draft_tick_league |
| `draft_roster_layout` | 選秀結束後，依守位資格把每隊球員自動排進先發／板凳 | 函式 repair_draft_roster_positions、update_league_lifecycle |
| `_draft_match_try` | draft_roster_layout 內部用的二分圖配對（遞迴） | 函式 draft_roster_layout |
| `repair_draft_roster_positions` | 【手動工具】對已經選完的聯盟重跑一次陣容排位 | 手動 |
| `auto_generate_draft_picks` | 選秀開始前 12 小時內，為還沒有籤表的聯盟產生選秀順序（snake） | 函式 run_draft_maintenance（排程 draft-maintenance） |
| `fn_reset_failed_drafts` | 選秀開始超過 30 分鐘卻沒有人選，視為失敗，重置籤表與 Waiver 順位並記錄 | 函式 run_draft_maintenance（排程 draft-maintenance） |
| `run_draft_maintenance` | 合併：先 fn_reset_failed_drafts，再 auto_generate_draft_picks（排程 draft-maintenance，每 30 分鐘） | 排程 draft-maintenance |
| `assert_draft_grid` | 選秀時間必須落在整點或半點（:00／:30） | 函式 trg_draft_reschedule_slots_slot、trg_league_settings_draft_slot |
| `assert_draft_slot_free` | 選秀時間不能和別的聯盟撞（觸發器檢查用） | 函式 trg_draft_reschedule_slots_slot、trg_league_settings_draft_slot |
| `trg_draft_reschedule_slots_slot` | 觸發器：改期時段寫入前檢查 | 觸發器 draft_reschedule_slots |
| `trg_league_settings_draft_slot` | 觸發器：聯盟設定改選秀時間時檢查 | 觸發器 league_settings |
| `update_draft_roster_updated_at` | 觸發器：draft_roster_assignments 更新時間 | 觸發器 draft_roster_assignments |

## 聯盟生命週期、對戰、賽季

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `update_league_lifecycle` | 每 15 分鐘檢查聯盟狀態轉換（選秀前→選秀中→季前→賽季中…），選秀結束後排位 | 排程 update-league-status-every-15-mins |
| `update_matchup_scores` | 每小時重算所有對戰比分與勝負（排程 update-matchup-scores-job；網站也會呼叫） | 排程 update-matchup-scores-job；程式 |
| `fn_compare_category_scores` | 比較單一項目的兩邊數值，決定得分或平手（update_matchup_scores／archive_matchup_categories 共用） | 函式 archive_matchup_categories、update_matchup_scores |
| `archive_matchup_categories` | 賽季結束時把各項目的勝負封存 | 函式 archive_season |
| `archive_season` | 封存整個賽季（由 archived_leagues 的觸發器呼叫） | 函式 trg_archived_leagues_series |
| `trg_archived_leagues_series` | 觸發器：封存聯盟時串起歷史賽季系列 | 觸發器 archived_leagues |
| `link_league_series` | 【手動工具】把多個聯盟連成同一個歷史系列 | 手動 |
| `import_season_rankings` | 【手動工具】匯入歷史賽季排名 | 手動 |
| `run_playoff_cycle` | 掃賽季中／季後賽中的聯盟，逐一呼叫 playoff_cycle_league（排程 playoff-cycle，每小時 :05、:35） | 排程 playoff-cycle |
| `playoff_cycle_league` | 單一聯盟：例行賽定案後定種子 → 排下一輪（季後賽＋排名賽）→ 寫平手勝者 → 寫淘汰名單 → 全部確定後寫最終排名 | 函式 run_playoff_cycle |
| `playoff_engine` | 季後賽＋排名賽的賽制引擎：給種子與對戰結果，推算整張對戰圖（含尚未打的場次）與已確定的名次 | 函式 playoff_plan、playoff_cycle_league |
| `playoff_plan` | 對戰圖資料（沒有種子時用即時排名預測）；網站經 /api/league/[id]/playoff-plan 呼叫 | 程式；函式 playoff_cycle_league |
| `playoff_std_order` | 標準對戰順序（1v8、4v5、2v7、3v6 …） | 函式 playoff_engine |
| `setup_league_playoffs` | 【舊·壞掉】舊版手動建立季後賽，引用已不存在的欄位，已被 playoff_cycle_league 取代，可 drop | 手動 |
| `process_playoff_round_advancement` | 【舊·壞掉】舊版手動晉級，引用已不存在的欄位，已被 playoff_engine 取代，可 drop | 手動 |
| `update_league_final_standings_updated_at` | 觸發器：最終排名更新時間 | 觸發器 league_final_standings |
| `refresh_standings_and_eligibility` | 每天 00:30（台灣）刷新守位視圖與聯盟排名 | 排程 daily-standings-and-eligibility-refresh |
| `refresh_league_standings` | 合併：刷新排名與即時排名兩個物化視圖（排程 refresh-league-standings，每 15 分鐘） | 排程 refresh-league-standings |

## Waiver

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `run_waiver_cycle` | 合併：一次呼叫跑完所有輪次，01:00（台灣）後再清理（排程 waiver-cycle，每 10 分鐘） | 排程 waiver-cycle |
| `process_daily_waivers` | 一輪 Waiver 處理（每位玩家最多成功一筆，依優先順位輪流） | 函式 run_waiver_cycle |
| `clear_unclaimed_waivers_to_fa` | 把到期且沒有申請的 Waiver 球員轉成自由球員 | 函式 run_waiver_cycle |

## 交易

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `run_trade_cycle` | 合併：先取消過期交易，再履行已接受的交易（排程 trade-cycle，每 5 分鐘） | 排程 trade-cycle |
| `process_accepted_trades` | 履行已接受的交易（驗證陣容、交換球員、記錄） | 函式 run_trade_cycle（排程 trade-cycle） |
| `auto_cancel_expired_trades` | 超過交易大限、或賽季結束隔天，自動取消待處理／已接受的交易 | 函式 run_trade_cycle（排程 trade-cycle） |
| `trade_deadline_date` | 把交易截止日設定轉成日期 | 函式 auto_cancel_expired_trades、trade_deadline_passed |
| `trade_deadline_passed` | 這個聯盟的交易截止日過了沒 | 函式 process_accepted_trades |
| `fn_sync_roster_after_trade` | 交易成立後同步陣容 | 函式 process_accepted_trades |
| `fn_validate_trade_roster` | 交易後的陣容是否合規 | 函式 process_accepted_trades |

## 球員、中職異動

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `apply_due_player_transfers` | 每天套用「到期的球員轉隊」 | 排程 apply-player-transfers；程式；函式 record_player_transfer |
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

## 已無人使用（可用 20261215 清掉）

| 函式 | 做什麼 | 誰呼叫 |
|---|---|---|
| `auto_apply_promotion` | 舊的「升一軍」觸發器函式，沒有觸發器掛它 | 手動 |
| `auto_apply_season_registration` | 舊的「新註冊」觸發器函式，沒有觸發器掛它 | 手動 |
| `refresh_position_eligibility` | 只刷新守位視圖，refresh_standings_and_eligibility 已經包含 | 手動 |
| `refresh_v_league_standings` | 聯盟管理員手動刷新排名，程式沒有呼叫 | 手動 |

