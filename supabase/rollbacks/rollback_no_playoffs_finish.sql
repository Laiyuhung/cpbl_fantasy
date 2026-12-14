-- 還原 20261224：run_playoff_cycle 回到只掃有季後賽的聯盟（與 20261221 相同），並移除 playoff_finish_no_playoffs。
create or replace function public.run_playoff_cycle()
 returns jsonb
 language plpgsql
as $function$
declare
  lg record; res jsonb := '{}'::jsonb;
begin
  for lg in
    select ls.league_id
      from public.league_statuses ls
      join public.league_settings s on s.league_id = ls.league_id
     where ls.status in ('in season', 'playoffs')
       and s.playoffs is not null and s.playoffs <> 'No playoffs'
       and not exists (select 1 from public.archived_leagues al where al.league_id = ls.league_id)
  loop
    begin
      res := res || jsonb_build_object(lg.league_id::text, public.playoff_cycle_league(lg.league_id));
    exception when others then
      res := res || jsonb_build_object(lg.league_id::text, 'error: ' || sqlerrm);
      raise warning '[run_playoff_cycle] % 失敗：%', lg.league_id, sqlerrm;
    end;
  end loop;
  return res;
end;
$function$;
drop function if exists public.playoff_finish_no_playoffs(uuid);
