-- 「無季後賽」（League Settings: Playoffs = 'No playoffs'）的聯盟收尾。
-- 問題：update_league_lifecycle 要等到有人進 league_playoff_seeds 才會轉成 playoffs、再等全員進 league_playoff_eliminated 才會 finished；
--   無季後賽的聯盟沒有人會寫這兩張表，狀態會永遠停在 in season。
-- 作法：例行賽全部定案後，直接以例行賽排名寫最終排名、全員記為淘汰（＝不會再有比賽，Lock Eliminated Teams 照舊用這張表）、狀態改 finished。
--   · 不排任何排名賽（沒有季後賽就沒有第二階段）；最終名次＝例行賽排名（同 playoff_cycle_league 的排序：rank、win_pct、加入時間）。
--   · 判定「定案」與 playoff_cycle_league 同一套：最後一週已結束，且每場有人對手的對戰都有勝者或平手。
--   · 冪等：已 finished 的聯盟不會再被掃到；最終排名已完整就不重寫。
-- 掛在 run_playoff_cycle（每 2 小時一次），不新增排程。
-- 可重複執行。還原：rollback_no_playoffs_finish.sql

create or replace function public.playoff_finish_no_playoffs(p_league uuid)
 returns jsonb
 language plpgsql
as $function$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_last_reg date; v_n int;
begin
  select count(*) into v_n from public.league_members where league_id = p_league;
  if v_n < 1 then return jsonb_build_object('skip', 'no members'); end if;
  select max(week_end) into v_last_reg from public.league_schedule where league_id = p_league and week_type = 'regular_season';
  if v_last_reg is null or v_today <= v_last_reg then return jsonb_build_object('skip', 'regular season not over'); end if;
  if exists (select 1 from public.league_matchups
              where league_id = p_league and week_type = 'regular_season' and manager_id_b is not null
                and (v_today <= end_date or (winner_manager_id is null and not is_tie))) then
    return jsonb_build_object('skip', 'regular season not finalized');
  end if;

  begin
    refresh materialized view concurrently public.mv_league_standings;
  exception when others then
    raise warning '[playoff_finish_no_playoffs] mv_league_standings 刷新失敗：%', sqlerrm;
  end;

  if (select count(*) from public.league_final_standings where league_id = p_league) <> v_n then
    delete from public.league_final_standings where league_id = p_league;
    insert into public.league_final_standings (league_id, manager_id, rank)
    select p_league, t.manager_id, t.rn
      from (select lm.manager_id,
                   row_number() over (order by s.rank nulls last, s.win_pct desc nulls last, lm.joined_at, lm.manager_id) as rn
              from public.league_members lm
              left join public.v_league_standings s on s.league_id = lm.league_id and s.manager_id = lm.manager_id
             where lm.league_id = p_league) t;
  end if;

  insert into public.league_playoff_eliminated (league_id, manager_id, eliminated)
  select p_league, lm.manager_id, true
    from public.league_members lm
   where lm.league_id = p_league
     and not exists (select 1 from public.league_playoff_eliminated e where e.league_id = p_league and e.manager_id = lm.manager_id);

  update public.league_statuses set status = 'finished', updated_at = now() where league_id = p_league and status <> 'finished';
  return jsonb_build_object('finished', true, 'members', v_n);
end;
$function$;

-- 排程入口：原本的季後賽聯盟照舊；另外掃「無季後賽、賽季中」的聯盟
create or replace function public.run_playoff_cycle()
 returns jsonb
 language plpgsql
as $function$
declare
  lg record; res jsonb := '{}'::jsonb;
begin
  for lg in
    select ls.league_id, (s.playoffs = 'No playoffs') as no_playoffs
      from public.league_statuses ls
      join public.league_settings s on s.league_id = ls.league_id
     where ls.status in ('in season', 'playoffs')
       and not exists (select 1 from public.archived_leagues al where al.league_id = ls.league_id)
       and s.playoffs is not null
       and (ls.status = 'in season' or s.playoffs <> 'No playoffs')
  loop
    begin
      res := res || jsonb_build_object(lg.league_id::text,
        case when lg.no_playoffs then public.playoff_finish_no_playoffs(lg.league_id)
             else public.playoff_cycle_league(lg.league_id) end);
    exception when others then
      res := res || jsonb_build_object(lg.league_id::text, 'error: ' || sqlerrm);
      raise warning '[run_playoff_cycle] % 失敗：%', lg.league_id, sqlerrm;
    end;
  end loop;
  return res;
end;
$function$;
