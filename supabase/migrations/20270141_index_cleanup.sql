-- 索引整理（#226 #227）
-- 1) 補上 league_roster_positions 缺的複合索引：
--      (league_id, game_date)：「某聯盟某一天的全部名單」（today-box 輪詢、交易結算查參考日）
--      (player_id, game_date)：「某球員某天在哪些聯盟」（亮眼表現通知），同時取代單欄 (player_id) 索引
-- 2) 移除「欄位和唯一約束／主鍵／另一個索引完全相同」的重複索引，降低寫入成本。每一個被移除的索引，
--    都有一個等價的唯一約束或同欄位索引留下來，查詢由它們服務。
-- 資料量都不大（最大的 transactions 約 8 MB），所以用一般的 create／drop index（瞬間完成），不需要 concurrently
-- （concurrently 不能在 SQL Editor 的交易裡執行）。可重複執行。還原：rollbacks/rollback_index_cleanup.sql。

create index if not exists idx_roster_league_date on public.league_roster_positions (league_id, game_date);
create index if not exists idx_roster_player_date on public.league_roster_positions (player_id, game_date);
drop index if exists public.idx_roster_player_lookup;                         -- (player_id)，被 (player_id, game_date) 取代

drop index if exists public.idx_draft_roster_assignments_league_manager;      -- 與 idx_draft_roster_league_manager 相同 (league_id, manager_id)
drop index if exists public.idx_league_members_league_manager;               -- 與主鍵 (league_id, manager_id) 相同
drop index if exists public.idx_ownership_lookup;                             -- 與唯一約束 uniq_league_player_status (league_id, player_id) 相同
drop index if exists public.idx_ownership_league_player;                      -- 同上
drop index if exists public.idx_ownership_league_manager;                     -- 部分索引，idx_league_player_ownership_league_manager (league_id, manager_id) 已涵蓋
drop index if exists public.idx_transactions_league_time;                     -- 與 idx_txn_league_time (league_id, transaction_time desc) 相同
drop index if exists public.idx_waiver_priority_league_manager;               -- 與唯一約束 uniq_league_manager_priority 相同
drop index if exists public.idx_waiver_priority_lookup;                       -- 與唯一約束 uniq_league_rank (league_id, rank) 相同
drop index if exists public.idx_draft_picks_league_round;                     -- 與唯一約束 draft_picks_league_id_pick_number_key 相同
drop index if exists public.idx_league_finalized_status_league_id;            -- 與唯一約束 unique_league_finalized (league_id) 相同

insert into public.schema_migrations (version) values ('20270141_index_cleanup') on conflict do nothing;
