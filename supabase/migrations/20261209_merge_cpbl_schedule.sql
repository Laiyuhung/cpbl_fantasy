-- 把舊的 cpbl_schedule_2026（2026 賽程＋12 月起的模擬賽程，共 719 筆）併進跨賽季的 cpbl_schedule，全站改讀 cpbl_schedule 一張表。
--   · cpbl_schedule.season 是「由 date 自動算出的年份」欄位（不能手動寫），所以 2026 的比賽 season＝2026、
--     2027-01 的模擬比賽 season＝2027、2026-12 的模擬比賽 season＝2026；編號（game_no）模擬賽是 9001 起，不會跟正式賽程（1～360）撞。
--   · 兩張表的 uuid 沒有重疊（已查過），複製用 on conflict (uuid) do nothing，可以重複執行。
-- 步驟：
--   1. 複製資料（原樣：uuid、延賽連結 original_schedule_uuid、比分、備註全部照搬）
--   2. stats_entry_log.game_uuid 的外鍵改指向 cpbl_schedule（ON DELETE CASCADE 維持）
--   3. 函式 process_accepted_trades、process_daily_waivers、sim_season_advance 的 cpbl_schedule_2026 改成 cpbl_schedule；
--      cpbl_backfill_tick 原本是「兩張表 union all」，改成只讀 cpbl_schedule（不然會算兩次）
--   4. 舊表改名為 cpbl_schedule_2026_archive（資料原封不動留著當備份），並在舊名稱留一個相容視圖（可讀可寫、
--      只給 service_role；內容＝cpbl_schedule 裡 2026 賽季與模擬賽程），讓還沒部署新版的舊程式不會壞。
--      程式部署完成後，執行 20261210_drop_cpbl_schedule_2026_compat_view.sql 把視圖刪掉。
-- 整份在同一個交易裡，任何一步失敗就整個不生效。
-- 還原：rollback_merge_cpbl_schedule.sql。改名前的資料備份：C:\Users\laiyu\cpbl_fantasy_notes\backups\merge-cpbl-schedule\

begin;

do $$
declare
  n_old int;
  n_ok int;
begin
  -- 已經做過（舊名稱已經是視圖）就整段略過
  if (select relkind from pg_class where oid = to_regclass('public.cpbl_schedule_2026')) is distinct from 'r' then
    raise notice 'cpbl_schedule_2026 已經不是資料表（已合併過），略過複製與改名';
    return;
  end if;

  insert into public.cpbl_schedule (uuid, date, game_no, time, away, home, stadium, is_postponed, original_schedule_uuid, remark, created_at, away_team_score, home_team_score, major_game, stage)
  select uuid, date, game_no, time, away, home, stadium, is_postponed, original_schedule_uuid, remark, created_at, away_team_score, home_team_score, major_game, stage
  from public.cpbl_schedule_2026
  on conflict (uuid) do nothing;

  select count(*) into n_old from public.cpbl_schedule_2026;
  select count(*) into n_ok from public.cpbl_schedule n where exists (select 1 from public.cpbl_schedule_2026 o where o.uuid = n.uuid);
  if n_ok <> n_old then
    raise exception '複製後筆數對不上：舊表 % 筆、新表找得到 % 筆', n_old, n_ok;
  end if;

  -- 外鍵改指向新表
  alter table public.stats_entry_log drop constraint if exists stats_entry_log_game_uuid_fkey;
  alter table public.stats_entry_log add constraint stats_entry_log_game_uuid_fkey
    foreign key (game_uuid) references public.cpbl_schedule (uuid) on delete cascade;

  -- 舊表改名成封存
  alter table public.cpbl_schedule_2026 rename to cpbl_schedule_2026_archive;
end $$;

-- 函式
do $$
declare
  f text;
  d text;
  nd text;
begin
  foreach f in array array['process_accepted_trades', 'process_daily_waivers', 'sim_season_advance'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = f;
    if d is null then raise notice '找不到函式 %，略過', f; continue; end if;
    nd := regexp_replace(d, '\mcpbl_schedule_2026\M', 'cpbl_schedule', 'g');
    if nd <> d then execute nd; raise notice '已更新函式 %', f; end if;
  end loop;

  -- cpbl_backfill_tick：拿掉「舊表 union all」那一段，只讀新表
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'cpbl_backfill_tick';
  if d is not null then
    nd := regexp_replace(d, E'[ \\t]*select date, game_no, stage, major_game, is_postponed, away_team_score, home_team_score from public\\.cpbl_schedule_2026\\s*union all\\s*', '', 'g');
    if nd <> d then
      execute nd;
      raise notice '已更新函式 cpbl_backfill_tick';
    elsif d ~ 'cpbl_schedule_2026' then
      raise exception 'cpbl_backfill_tick 裡還有 cpbl_schedule_2026，但格式和預期不同，請手動檢查';
    end if;
  end if;
end $$;

-- 舊名稱的相容視圖（部署空窗期用）
create or replace view public.cpbl_schedule_2026 with (security_invoker = true) as
  select uuid, date, game_no, time, away, home, stadium, is_postponed, original_schedule_uuid, remark, created_at, away_team_score, home_team_score, major_game, stage
  from public.cpbl_schedule
  where season = 2026 or remark = 'SIM_SEASON';
revoke all on public.cpbl_schedule_2026 from anon, authenticated;
grant all on public.cpbl_schedule_2026 to service_role;

commit;
