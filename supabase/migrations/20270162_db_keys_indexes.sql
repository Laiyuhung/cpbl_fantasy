-- 資料庫結構健檢的三項整理（#415）。都不改資料、不改任何程式用到的欄位。
--
-- 1) 4 張 2026 球季封存表補主鍵（程式只讀這些表的歷史資料，沒有任何寫入；封存後就沒人在寫）：
--      real_life_player_status_2026   → primary key (player_id)
--      real_life_transactions_2026    → primary key (id)
--      season_start_major_2026        → primary key (id)
--      season_start_registration_2026 → primary key (id)
--    補主鍵會順便把這個欄位設成 NOT NULL。執行前先檢查：欄位沒有 null、沒有重複；有的話整份中止（交易回復），不會硬改。
--    已經有主鍵的表會略過，可重複執行。
--
-- 2) 補 13 個外鍵欄位的索引。只補「表大於約 1 MB」的子表（刪除或更新被參照的列時，Postgres 要掃描子表找參照；
--    之後表繼續長大才會變慢）。小表（< 1 MB）刻意不建，多一個索引就多一份寫入成本。
--      參照 player_list(player_id)：batting_stats、batting_stats_2025、pitching_stats、pitching_stats_2025、
--                                    draft_picks、draft_roster_assignments（CASCADE）、starting_lineup
--      參照 managers(manager_id)：  league_matchups 的 manager_id_b（CASCADE）／winner_manager_id／tiebreak_winner_id、
--                                    league_roster_positions（CASCADE）、draft_roster_assignments（CASCADE）、draft_picks
--    batting_stats／pitching_stats 的 player_id 索引同時也服務「某球員的全部比賽」這類查詢。
--
-- 3) 移除 player_list 重複的唯一索引 idx_player_list_id_unique：它與主鍵 playerslist_pkey 同欄位（player_id）、同為唯一 btree，
--    沒有任何限制或外鍵依賴它（執行時再檢查一次，有依賴就中止）。
--
-- 全部在同一個交易裡，任何一步失敗就整個不生效。
-- 索引用一般的 create index（不用 concurrently，concurrently 不能在 SQL Editor 的交易裡執行）；最大的表 batting_stats 約 13 MB，
-- 建索引只要不到一秒，期間會短暫擋住該表的寫入（即時同步寫入會稍等一下，不會失敗）。建議在沒有比賽進行的時段執行。
-- 還原：rollbacks/rollback_db_keys_indexes.sql。

begin;

-- ── 1) 主鍵 ──────────────────────────────────────────────
do $$
declare
  r record;
  nulls bigint;
  dups bigint;
begin
  for r in select * from (values
      ('real_life_player_status_2026',   'player_id'),
      ('real_life_transactions_2026',    'id'),
      ('season_start_major_2026',        'id'),
      ('season_start_registration_2026', 'id')
    ) as t(tbl, col)
  loop
    if to_regclass('public.' || r.tbl) is null then
      raise notice '%：資料表不存在，略過', r.tbl;
      continue;
    end if;
    if exists (select 1 from pg_constraint where conrelid = ('public.' || r.tbl)::regclass and contype = 'p') then
      raise notice '%：已經有主鍵，略過', r.tbl;
      continue;
    end if;

    execute format('select count(*) filter (where %1$I is null), count(*) - count(distinct %1$I) from public.%2$I', r.col, r.tbl)
      into nulls, dups;
    if nulls > 0 or dups > 0 then
      raise exception '%.% 有 % 筆 null、% 筆重複，不能加主鍵；請先處理資料', r.tbl, r.col, nulls, dups;
    end if;

    execute format('alter table public.%I add constraint %I primary key (%I)', r.tbl, r.tbl || '_pkey', r.col);
  end loop;
end $$;

-- ── 2) 外鍵索引 ──────────────────────────────────────────
create index if not exists idx_batting_stats_player           on public.batting_stats (player_id);
create index if not exists idx_batting_stats_2025_player      on public.batting_stats_2025 (player_id);
create index if not exists idx_pitching_stats_player          on public.pitching_stats (player_id);
create index if not exists idx_pitching_stats_2025_player     on public.pitching_stats_2025 (player_id);

create index if not exists idx_matchups_manager_b             on public.league_matchups (manager_id_b);
create index if not exists idx_matchups_winner_manager        on public.league_matchups (winner_manager_id);
create index if not exists idx_matchups_tiebreak_winner       on public.league_matchups (tiebreak_winner_id);

create index if not exists idx_roster_positions_manager       on public.league_roster_positions (manager_id);

create index if not exists idx_draft_roster_assign_manager    on public.draft_roster_assignments (manager_id);
create index if not exists idx_draft_roster_assign_player     on public.draft_roster_assignments (player_id);

create index if not exists idx_draft_picks_manager            on public.draft_picks (manager_id);
create index if not exists idx_draft_picks_player             on public.draft_picks (player_id);

create index if not exists idx_starting_lineup_player         on public.starting_lineup (player_id);

-- ── 3) 重複索引 ──────────────────────────────────────────
do $$
begin
  if to_regclass('public.idx_player_list_id_unique') is null then
    raise notice 'idx_player_list_id_unique 已經不存在，略過';
  else
    if not exists (select 1 from pg_constraint where conrelid = 'public.player_list'::regclass and contype = 'p') then
      raise exception 'player_list 沒有主鍵，不能移除 idx_player_list_id_unique（它是唯一的保障）';
    end if;
    if exists (select 1 from pg_constraint where conindid = 'public.idx_player_list_id_unique'::regclass) then
      raise exception '有限制或外鍵依賴 idx_player_list_id_unique，不能移除';
    end if;
    drop index public.idx_player_list_id_unique;
  end if;
end $$;

commit;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270162_db_keys_indexes') on conflict do nothing;
