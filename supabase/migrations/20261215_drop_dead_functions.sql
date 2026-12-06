-- 清掉目前沒有任何地方在用的 4 個函式（沒有 .rpc 呼叫、沒有排程、沒有觸發器、沒有被其他函式／視圖／RLS 引用；已逐一查過）。選配：不跑也不影響任何功能。
-- 刪除只是減少混亂；原本的完整定義逐字放在 rollback_drop_dead_functions.sql，隨時可以還原。
-- 刻意保留（雖然目前沒被呼叫，但是手動維運工具）：sim_season_advance、repair_draft_roster_positions、setup_league_playoffs、
--   process_playoff_round_advancement、link_league_series、import_season_rankings、cpbl_backfill_tick。見 supabase/FUNCTIONS.md。
--   · auto_apply_promotion()：舊的「升一軍」觸發器函式；現在沒有任何觸發器掛它
drop function if exists public.auto_apply_promotion();
--   · auto_apply_season_registration()：舊的「新註冊」觸發器函式；現在 season_start_registration 掛的是 auto_handle_season_registration_sync，這個沒有人用
drop function if exists public.auto_apply_season_registration();
--   · refresh_position_eligibility()：只刷新兩個守位視圖，refresh_standings_and_eligibility 已經包含，而且排程用的是後者
drop function if exists public.refresh_position_eligibility();
--   · refresh_v_league_standings(uuid)：讓聯盟管理員手動刷新排名的函式；程式裡沒有任何 .rpc 呼叫，排名改由排程每 15 分鐘刷新
drop function if exists public.refresh_v_league_standings(uuid);
