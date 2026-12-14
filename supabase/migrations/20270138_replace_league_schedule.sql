-- 修改聯盟設定時，賽程與項目權重的「先刪再寫」改成單一交易（#107）
-- league_schedule 有 unique (league_id, week_number)，不能「先插新的再刪舊的」，所以包成函式：
-- 刪除與插入在同一個交易內，插入失敗就整個回滾，聯盟不會變成沒有任何週次。
-- 可用 rollbacks/rollback_replace_league_schedule.sql 還原。

create or replace function public.replace_league_schedule(p_league_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '賽程是空的');
  end if;
  if jsonb_array_length(p_rows) > 60 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '賽程最多 60 週');
  end if;
  if not exists (select 1 from league_settings where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到聯盟');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('league_schedule:' || p_league_id::text, 0));

  delete from league_schedule where league_id = p_league_id;
  insert into league_schedule (league_id, week_number, week_type, week_start, week_end, week_label)
  select p_league_id, (x->>'week_number')::int, x->>'week_type', (x->>'week_start')::date, (x->>'week_end')::date, x->>'week_label'
    from jsonb_array_elements(p_rows) x;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'inserted', v_n);
end;
$$;

-- p_rows：[{category_type, category_name, weight}, ...]；空陣列＝清掉全部權重
create or replace function public.replace_league_weights(p_league_id uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '權重格式不正確');
  end if;
  if jsonb_array_length(p_rows) > 200 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '權重項目太多');
  end if;
  if not exists (select 1 from league_settings where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到聯盟');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('league_weights:' || p_league_id::text, 0));

  delete from league_stat_category_weights where league_id = p_league_id;
  if jsonb_array_length(p_rows) > 0 then
    insert into league_stat_category_weights (league_id, category_type, category_name, weight)
    select p_league_id, x->>'category_type', x->>'category_name', (x->>'weight')::numeric
      from jsonb_array_elements(p_rows) x;
    get diagnostics v_n = row_count;
  end if;
  return jsonb_build_object('ok', true, 'inserted', v_n);
end;
$$;

revoke all on function public.replace_league_schedule(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.replace_league_weights(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.replace_league_schedule(uuid, jsonb) to service_role;
grant execute on function public.replace_league_weights(uuid, jsonb) to service_role;

insert into public.schema_migrations (version) values ('20270138_replace_league_schedule') on conflict do nothing;
