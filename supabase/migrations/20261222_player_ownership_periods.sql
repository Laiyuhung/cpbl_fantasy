-- 球員詳細視窗「持有區間」分頁：某球員在某聯盟、例行賽期間的持有區間（誰持有、從哪天到哪天；沒人持有 = 市場）。
--
-- 規則：
--   · 事件來源：選秀（draft_picks）、transactions（ADD / WAIVER ADD / TRADE → 該經理人成為持有者；DROP / WAIVER DROP → 無人持有）。
--     TRADE 列的 manager_id 是「接收球員的經理人」。
--   · 事件日期以台灣時間的日期計；該日起新狀態生效（同一天多筆以最後一筆為準）。
--   · 區間限縮在例行賽（league_schedule 的 regular_season、makeup 週）的第一天～最後一天；
--     季前的選秀、交易會合併成「例行賽開始時的持有者」。
--   · 最後一個區間只寫到今天（台灣時間），不會寫到球季結束日。
--   · 相鄰且持有者相同的區間會合併。無人持有的區間 owned=false（前端顯示「市場」）。
-- 回傳：
--   { season_start, season_end, periods:[{ manager_id, nickname, owned, start, end }] }
--   沒有例行賽賽程（尚未產生對戰表）→ periods 為空陣列。
-- 數據（每個區間內的成績）由 API 依區間日期從 batting_stats / pitching_stats 彙總，不在這裡算。

create or replace function public.player_ownership_periods(p_league uuid, p_player uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_start date;
  v_end   date;
  v_result jsonb;
begin
  select min(week_start), max(week_end)
    into v_start, v_end
    from league_schedule
   where league_id = p_league
     and week_type in ('regular_season', 'makeup');

  -- 區間只寫到「今天」（台灣時間）；球季結束後才寫到最後一天
  v_end := least(v_end, (now() at time zone 'Asia/Taipei')::date);

  if v_start is null or v_start > v_end then
    return jsonb_build_object('season_start', null, 'season_end', null, 'periods', '[]'::jsonb);
  end if;

  with ev as (
    -- 選秀
    select d.picked_at as t, d.manager_id as owner_id, 0 as ord
      from draft_picks d
     where d.league_id = p_league and d.player_id = p_player and d.manager_id is not null
    union all
    select x.transaction_time,
           case when x.transaction_type in ('ADD', 'WAIVER ADD', 'TRADE') then x.manager_id else null end,
           1
      from transactions x
     where x.league_id = p_league and x.player_id = p_player
       and x.transaction_type in ('ADD', 'WAIVER ADD', 'TRADE', 'DROP', 'WAIVER DROP')
  ),
  -- 每天只留最後一個事件；轉成台灣日期
  per_day as (
    select distinct on ((e.t at time zone 'Asia/Taipei')::date)
           (e.t at time zone 'Asia/Taipei')::date as d, e.owner_id
      from ev e
     order by (e.t at time zone 'Asia/Taipei')::date, e.t desc, e.ord desc
  ),
  -- 例行賽開始前的狀態：取最後一個 <= v_start 的事件
  base as (
    select v_start as d,
           (select p.owner_id from per_day p where p.d <= v_start order by p.d desc limit 1) as owner_id
  ),
  pts as (
    select d, owner_id from base
    union all
    select p.d, p.owner_id from per_day p where p.d > v_start and p.d <= v_end
  ),
  -- 相鄰同持有者合併
  marked as (
    select d, owner_id,
           case when lag(owner_id) over (order by d) is not distinct from owner_id
                 and lag(d) over (order by d) is not null then 0 else 1 end as new_run
      from pts
  ),
  runs as (
    select d, owner_id, sum(new_run) over (order by d) as run_no from marked
  ),
  grouped as (
    select run_no, (array_agg(owner_id order by d))[1] as owner_id, min(d) as start_d
      from runs group by run_no
  ),
  spans as (
    select g.owner_id, g.start_d,
           coalesce(lead(g.start_d) over (order by g.start_d) - 1, v_end) as end_d
      from grouped g
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'manager_id', s.owner_id,
           'nickname',   m.nickname,
           'owned',      s.owner_id is not null,
           'start',      s.start_d,
           'end',        s.end_d
         ) order by s.start_d), '[]'::jsonb)
    into v_result
    from spans s
    left join league_members m on m.league_id = p_league and m.manager_id = s.owner_id
   where s.end_d >= s.start_d;

  return jsonb_build_object('season_start', v_start, 'season_end', v_end, 'periods', v_result);
end;
$$;

comment on function public.player_ownership_periods(uuid, uuid)
  is '球員在某聯盟例行賽期間的持有區間（含無人持有的市場區間）。球員詳細視窗「持有區間」分頁使用。';
