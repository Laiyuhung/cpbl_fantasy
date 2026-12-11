-- 聯盟賽程順延：把一個已建立聯盟的賽程（league_schedule）與對戰（league_matchups）依「舊編號→新編號與日期」一次改好。
--   · 在同一個交易裡做：要嘛全部成功，要嘛全部不動，不會留下改一半的賽程。
--   · p_consume：被用掉（移除）的那一週的編號（該週已有對戰就拒絕）。
--   · p_map：[{ "old_n":10, "new_n":10, "s":"2027-05-31", "e":"2027-06-13" }, ...]，留下來的每一週。
--   · 只有 service role 能呼叫（與其他資料表一樣，API 是唯一入口）。可重複執行。
create or replace function public.apply_league_schedule_delay(p_league uuid, p_consume integer, p_map jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from league_matchups where league_id = p_league and week_number = p_consume) then
    raise exception '第 % 週已經有對戰資料，不能被用掉', p_consume;
  end if;

  delete from league_schedule where league_id = p_league and week_number = p_consume;

  -- 先轉成負數避開 (league_id, week_number) 唯一限制，再寫入新編號與日期
  update league_schedule s set week_number = -s.week_number
   where s.league_id = p_league
     and s.week_number in (select m.old_n from jsonb_to_recordset(p_map) as m(old_n int, new_n int, s date, e date));

  update league_schedule s
     set week_number = m.new_n, week_start = m.s, week_end = m.e
    from jsonb_to_recordset(p_map) as m(old_n int, new_n int, s date, e date)
   where s.league_id = p_league and s.week_number = -m.old_n;

  update league_matchups x
     set week_number = m.new_n, start_date = m.s, end_date = m.e
    from jsonb_to_recordset(p_map) as m(old_n int, new_n int, s date, e date)
   where x.league_id = p_league and x.week_number = m.old_n;
end;
$$;

revoke all on function public.apply_league_schedule_delay(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.apply_league_schedule_delay(uuid, integer, jsonb) to service_role;
