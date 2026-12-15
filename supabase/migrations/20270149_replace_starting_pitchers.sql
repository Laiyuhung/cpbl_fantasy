-- #264：後台寫入先發投手改成一個函式（原本 route 先 delete 再 insert 兩個獨立呼叫，中間失敗或兩個管理員同時操作會留下空的／不一致的資料）。
-- 比照 replace_starting_lineup（20270137）：同一天同時只有一個寫入者（advisory lock），刪除與插入在同一個交易。
-- 語意與原本 POST 相同：對 p_rows 裡出現的每一隊，先刪掉該隊這一天的全部先發投手，再插入 p_rows 裡的列；沒出現的球隊不動。
-- 不加唯一索引：現有資料每隊每天只有一筆，但程式從來不限制一隊一天只能有一位（雙重賽等），不替它新增規則。可重複執行。還原：rollback_replace_starting_pitchers.sql

create or replace function public.replace_starting_pitchers(p_date date, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted int := 0;
  v_inserted int := 0;
  v_missing int;
begin
  if p_date is null then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '缺少日期');
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '投手資料格式不正確');
  end if;
  if jsonb_array_length(p_rows) > 50 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '一次最多 50 筆');
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_rows) x
     where coalesce(x->>'team', '') = ''
        or coalesce(x->>'player_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '每一筆都要有球隊與正確的球員編號');
  end if;

  -- 同一天同時只有一個寫入者
  perform pg_advisory_xact_lock(hashtextextended('starting_pitcher:' || p_date::text, 0));

  select count(*) into v_missing
    from (select distinct (x->>'player_id')::uuid pid from jsonb_array_elements(p_rows) x) r
   where not exists (select 1 from player_list p where p.player_id = r.pid);
  if v_missing > 0 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '找不到其中的球員');
  end if;

  delete from starting_pitcher
   where date = p_date
     and team in (select distinct x->>'team' from jsonb_array_elements(p_rows) x);
  get diagnostics v_deleted = row_count;

  insert into starting_pitcher (date, team, player_id)
  select p_date, t.team, t.player_id
    from (select distinct x->>'team' as team, (x->>'player_id')::uuid as player_id from jsonb_array_elements(p_rows) x) t;
  get diagnostics v_inserted = row_count;

  return jsonb_build_object('ok', true, 'deleted', v_deleted, 'inserted', v_inserted);
end $$;

revoke all on function public.replace_starting_pitchers(date, jsonb) from public, anon, authenticated;
grant execute on function public.replace_starting_pitchers(date, jsonb) to service_role;

insert into public.schema_migrations (version) values ('20270149_replace_starting_pitchers') on conflict do nothing;
notify pgrst, 'reload schema';
