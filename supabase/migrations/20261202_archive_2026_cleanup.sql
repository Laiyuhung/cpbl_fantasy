-- 2026 賽季封存後的清理（不可復原！請先確認 20261201 已執行、備份檔已存好）。
--   1. 每日陣容 league_roster_positions：每個已封存聯盟只留「最後一天」的陣容，其餘刪除。
--   2. 聯盟持有紀錄 league_player_ownership、關注清單 watched_players：已封存聯盟的全部刪除。
--   3. 聯盟 188（選秀前、尚未開始的聯盟）整個刪除（所有資料表裡的資料）。
--   保留：戰績、每個對戰的分數與各類別勝負、每週球隊數據、異動 transactions_2026、選秀結果、交易、Waiver 紀錄等其他資料都不動。
-- 安全檢查：封存資料不齊全就直接停止（什麼都不會刪）。
-- 空間：刪的是整個資料表內容時用 TRUNCATE（立刻釋放空間，不需要 VACUUM FULL）。
-- 備份：C:\Users\laiyu\cpbl_fantasy_notes\backups\2026-season-archive\（每日陣容全部、持有紀錄、關注清單、聯盟 188 全部資料）

do $$
declare
  v_leagues int; v_matchups int; v_with_cat int; v_weekly int; v_std int; v_missing int;
begin
  if to_regclass('public.archived_leagues') is null or to_regclass('public.archived_matchup_categories') is null then
    raise exception '還沒執行 20261201_archive_2026_season.sql，請先執行（這次什麼都沒刪）';
  end if;
  select count(*) into v_leagues from public.archived_leagues;
  select count(*) into v_matchups from public.league_matchups where league_id in (select league_id from public.archived_leagues) and manager_id_b is not null;
  select count(distinct matchup_id) into v_with_cat from public.archived_matchup_categories;
  select count(*) into v_weekly from public.archived_weekly_manager_stats;
  select count(*) into v_std from public.archived_league_standings;
  if v_leagues = 0 or v_weekly = 0 or v_std = 0 then
    raise exception '封存資料是空的（聯盟 %、每週數據 %、戰績 %），不可清理', v_leagues, v_weekly, v_std;
  end if;
  if v_with_cat <> v_matchups then
    raise exception '各類別勝負資料不齊全（%/% 個對戰），不可清理', v_with_cat, v_matchups;
  end if;
  -- 每個已封存聯盟都要有戰績與每週數據
  select count(*) into v_missing from public.archived_leagues a
   where not exists (select 1 from public.archived_league_standings s where s.league_id = a.league_id)
      or not exists (select 1 from public.archived_weekly_manager_stats w where w.league_id = a.league_id);
  if v_missing > 0 then
    raise exception '有 % 個已封存聯盟缺戰績或每週數據，不可清理', v_missing;
  end if;
end $$;

-- ── 1. 聯盟 188（選秀前的聯盟）整個刪除 ──────────────────────────────────────
do $$
declare
  v_id constant uuid := 'a7462b4b-9087-4231-80cb-1d704b2e54c2';
  v_status text; v_name text;
begin
  select status into v_status from public.league_statuses where league_id = v_id;
  select league_name into v_name from public.league_settings where league_id = v_id;
  if v_name is null then
    raise notice '聯盟 188 已經不存在，略過';
    return;
  end if;
  if v_name <> '188' or v_status is distinct from 'pre-draft' then
    raise exception '聯盟 % 的名稱／狀態是 %／%，和預期（188／pre-draft）不同，沒有刪除', v_id, v_name, v_status;
  end if;
  -- 沒有「連帶刪除」外鍵的資料表要先手動清
  delete from public.league_playoff_bracket where league_id = v_id;
  delete from public.league_draft_reset where league_id = v_id;
  delete from public.test_league where league_id = v_id;
  -- 其餘（成員、賽程、對戰、設定、狀態、持有、選秀、Waiver…）由 league_settings 連帶刪除
  delete from public.league_settings where league_id = v_id;
  raise notice '聯盟 188 已刪除';
end $$;

-- ── 2. 每日陣容：每個已封存聯盟只留最後一天 ──────────────────────────────────
-- 「暫存要保留的列 → 清空 → 寫回」放在同一個 DO 區塊裡：它是單一敘述，不管執行環境有沒有包交易，都是要嘛全做、要嘛全不做
do $$
declare
  n_keep bigint; n_after bigint;
begin
  create temp table _keep_rosters as
    select r.*
    from public.league_roster_positions r
    left join (
      select league_id, max(game_date) as last_day
      from public.league_roster_positions
      where league_id in (select league_id from public.archived_leagues)
      group by league_id
    ) f on f.league_id = r.league_id
    where f.league_id is null            -- 沒有封存的聯盟：全部保留
       or r.game_date = f.last_day;      -- 已封存的聯盟：只留最後一天
  select count(*) into n_keep from _keep_rosters;

  truncate table public.league_roster_positions;
  insert into public.league_roster_positions select * from _keep_rosters;

  select count(*) into n_after from public.league_roster_positions;
  if n_after <> n_keep then
    raise exception '寫回的筆數（%）和要保留的筆數（%）不同，整段已復原', n_after, n_keep;
  end if;
  drop table _keep_rosters;
  raise notice '每日陣容：保留 % 筆（已封存聯盟的最後一天）', n_keep;
end $$;

-- ── 3. 持有紀錄、關注清單：已封存聯盟的全部刪除（沒有進行中聯盟的資料時直接 TRUNCATE，立刻釋放空間） ──
do $$
begin
  if not exists (select 1 from public.league_player_ownership where league_id not in (select league_id from public.archived_leagues)) then
    truncate table public.league_player_ownership;
  else
    delete from public.league_player_ownership where league_id in (select league_id from public.archived_leagues);
  end if;
  if not exists (select 1 from public.watched_players where league_id not in (select league_id from public.archived_leagues)) then
    truncate table public.watched_players;
  else
    delete from public.watched_players where league_id in (select league_id from public.archived_leagues);
  end if;
end $$;

analyze public.league_roster_positions;
analyze public.league_player_ownership;
analyze public.watched_players;
