-- 模擬賽季的假成績（2026-12-01～2027-01-31，寫在 batting_stats／pitching_stats）不要算進「球員統計彙總」：
--   v_batting_summary／v_pitching_summary 讀的是整張表，Today／近 7 天／2027 Season 等區間都會把假成績算進去，
--   一般玩家在球員列表、球員詳情、排名（v_*_scoring）、選秀排名、交易比較都會看到。
-- 做法：把兩個 view 裡 FROM batting_stats／pitching_stats 換成「排除模擬日期窗口」的子查詢（view 其他部分原封不動、欄位不變）。
-- 測試聯盟自己的比賽數據不受影響（每週對戰用 v_weekly_league_*，每日陣容用 batting_stats 直接讀）。
-- 日期窗口要和 src/lib/testData.js 的 SIM_STATS_FROM／SIM_STATS_TO 一致。可重複執行。還原：rollback_hide_sim_from_summaries.sql
do $body$
declare
  v record;
  d text;
  pat text;
begin
  for v in select * from (values ('v_batting_summary', 'batting_stats', 's'), ('v_pitching_summary', 'pitching_stats', 'p_1')) as t(vname, tname, alias) loop
    d := pg_get_viewdef(('public.' || v.vname)::regclass, true);
    if position('2027-01-31' in d) > 0 then continue; end if; -- 已套用過（view 定義不會保留註解，用日期判斷）
    pat := '\mFROM\s+(public\.)?' || v.tname || '\s+(AS\s+)?' || v.alias || '\M';
    if d !~* pat then raise exception '找不到 FROM % %（%）', v.tname, v.alias, v.vname; end if;
    d := regexp_replace(d, pat, 'FROM (SELECT * FROM ' || v.tname || ' WHERE game_date < ''2026-12-01''::date OR game_date > ''2027-01-31''::date) ' || v.alias, 'i');
    execute 'create or replace view public.' || v.vname || ' as ' || d;
  end loop;
end $body$;
