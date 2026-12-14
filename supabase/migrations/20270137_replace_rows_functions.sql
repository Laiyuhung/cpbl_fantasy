-- 先發打序與中職升降登錄的「刪除再寫入」改成單一交易（#217 #218）
--  · starting_lineup：加唯一索引 (date, team, game_no, batting_no)（nulls not distinct，舊資料 game_no 可能是 null），
--    新增 replace_starting_lineup()：同一隊同一天只允許一個寫入者（advisory lock），刪除與插入在同一個交易。
--  · real_life_transactions：加唯一索引 (player_id, transaction_date, transaction_type)，
--    新增 replace_real_life_transactions()：刪整天＋逐筆插入在同一個交易，球員狀態交給既有觸發器 trg_sync_cpbl_status 重算。
-- 執行前請確認沒有重複資料（下面兩個 create unique index 遇到重複會中止，整份 migration 不會寫入任何東西）：
--   select date, team, game_no, batting_no, count(*) from starting_lineup group by 1,2,3,4 having count(*) > 1;
--   select player_id, transaction_date, transaction_type, count(*) from real_life_transactions group by 1,2,3 having count(*) > 1;
-- 可用 rollbacks/rollback_replace_rows_functions.sql 還原。


create unique index if not exists starting_lineup_natural_uniq
  on public.starting_lineup (date, team, game_no, batting_no) nulls not distinct;

create unique index if not exists real_life_transactions_natural_uniq
  on public.real_life_transactions (player_id, transaction_date, transaction_type);

-- p_game_no 為 null：這隊這天全部刪掉重寫（舊行為）；有值：只動那一場，p_include_legacy 為 true 時連「沒有場次」的舊資料一起算這一場。
create or replace function public.replace_starting_lineup(
  p_date date, p_team text, p_game_no int, p_include_legacy boolean, p_rows jsonb, p_source text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int;
  v_inserted int := 0;
begin
  if p_date is null or p_team is null or p_team = '' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '缺少日期或球隊');
  end if;
  if p_source not in ('manual', 'auto') then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '來源只能是 manual 或 auto');
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '先發名單格式不正確');
  end if;
  if jsonb_array_length(p_rows) > 12 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '先發名單不可能超過 12 人');
  end if;

  -- 同一隊同一天同時只有一個寫入者（手動登錄與即時同步會搶同一場）
  perform pg_advisory_xact_lock(hashtextextended('starting_lineup:' || p_date::text || ':' || p_team, 0));

  delete from starting_lineup
   where date = p_date and team = p_team
     and (p_game_no is null
          or game_no = p_game_no
          or (coalesce(p_include_legacy, false) and game_no is null));
  get diagnostics v_deleted = row_count;

  if jsonb_array_length(p_rows) > 0 then
    insert into starting_lineup (date, team, batting_no, player_id, game_no, source)
    select p_date, p_team, (x->>'batting_no')::bigint, (x->>'player_id')::uuid, p_game_no, p_source
      from jsonb_array_elements(p_rows) x;
    get diagnostics v_inserted = row_count;
  end if;

  return jsonb_build_object('ok', true, 'deleted', v_deleted, 'inserted', v_inserted);
end;
$$;

-- p_rows：[{player_id, transaction_date, transaction_type, label}, ...]（依序登錄，label 會變成 notes 的「[PREV:狀態] label」）
-- p_replace 為 true：先刪掉 p_dates 這幾天的全部紀錄（手動匯入）；false：只新增（分次匯入）。
-- 已存在的 (球員, 日期, 類型) 直接略過。
create or replace function public.replace_real_life_transactions(
  p_dates date[], p_rows jsonb, p_replace boolean
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int := 0;
  v_inserted int := 0;
  v_skipped int := 0;
  r jsonb;
  v_prev text;
  v_n int;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '資料格式不正確');
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '一次最多 2000 筆');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('real_life_transactions', 0));

  if coalesce(p_replace, false) and p_dates is not null and cardinality(p_dates) > 0 then
    -- 觸發器 trg_sync_cpbl_status（AFTER DELETE）會依剩下的最新一筆紀錄重算每位球員的狀態
    delete from real_life_transactions where transaction_date = any(p_dates);
    get diagnostics v_deleted = row_count;
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    select status::text into v_prev from real_life_player_status where player_id = (r->>'player_id')::uuid;
    insert into real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
    values ((r->>'player_id')::uuid, (r->>'transaction_date')::date, (r->>'transaction_type')::enum_transaction_type,
            '[PREV:' || coalesce(v_prev, 'UNREGISTERED') || '] ' || coalesce(r->>'label', ''), clock_timestamp())
    on conflict (player_id, transaction_date, transaction_type) do nothing;
    get diagnostics v_n = row_count;
    v_inserted := v_inserted + v_n;
    v_skipped := v_skipped + (1 - v_n);
  end loop;

  return jsonb_build_object('ok', true, 'deleted', v_deleted, 'inserted', v_inserted, 'skipped', v_skipped);
end;
$$;

revoke all on function public.replace_starting_lineup(date, text, int, boolean, jsonb, text) from public, anon, authenticated;
revoke all on function public.replace_real_life_transactions(date[], jsonb, boolean) from public, anon, authenticated;
grant execute on function public.replace_starting_lineup(date, text, int, boolean, jsonb, text) to service_role;
grant execute on function public.replace_real_life_transactions(date[], jsonb, boolean) to service_role;

insert into public.schema_migrations (version) values ('20270137_replace_rows_functions') on conflict do nothing;

