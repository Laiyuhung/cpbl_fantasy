-- 還原 20270115_hide_sim_from_summaries.sql：把 view 裡排除模擬日期窗口的子查詢換回原本的資料表
do $body$
declare
  v record;
  d text;
  pat text;
begin
  for v in select * from (values ('v_batting_summary', 'batting_stats', 's'), ('v_pitching_summary', 'pitching_stats', 'p_1')) as t(vname, tname, alias) loop
    d := pg_get_viewdef(('public.' || v.vname)::regclass, true);
    if position('2027-01-31' in d) = 0 then continue; end if;
    pat := 'FROM\s*\(\s*SELECT[^()]*FROM\s+' || v.tname || '\s+WHERE\s+' || v.tname || '\.game_date\s*<\s*''2026-12-01''::date\s+OR\s+' || v.tname || '\.game_date\s*>\s*''2027-01-31''::date\s*\)\s+' || v.alias;
    d := regexp_replace(d, pat, 'FROM ' || v.tname || ' ' || v.alias, 'i');
    execute 'create or replace view public.' || v.vname || ' as ' || d;
  end loop;
end $body$;
