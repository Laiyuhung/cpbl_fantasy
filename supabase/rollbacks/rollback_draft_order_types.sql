-- 還原 20270172_draft_order_types.sql：可重複執行。
--   · draft_reorder 與四個參數的 draft_init 拿掉，draft_init 還原成「三個參數」的原本函式本體（與 20270172 套用前的正式庫定義相同）。
--   · league_settings.draft_order_type、draft_order_decided_at 兩個欄位與 check 拿掉（⚠ 已經選了順序或盟主決定的聯盟會失去這個設定，但已經寫好的 draft_picks 不受影響）。
-- 順序：先還原函式，再刪欄位。

drop function if exists public.draft_reorder(uuid, uuid[]);
drop function if exists public.draft_reorder(uuid, uuid[], uuid[]);
drop function if exists public.draft_init(uuid, integer, uuid[], uuid[]);
drop function if exists public.draft_init(uuid, integer, uuid[]);

CREATE OR REPLACE FUNCTION public.draft_init(p_league_id uuid, p_total_rounds integer, p_manager_order uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_teams int := coalesce(array_length(p_manager_order, 1), 0);
  v_start timestamptz;
  v_picktime text;
begin
  if v_teams = 0 or p_total_rounds is null or p_total_rounds < 1 or p_total_rounds > 100 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀參數不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  if exists (select 1 from draft_picks where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀順序已經產生過了', 'code', 'DRAFT_EXISTS');
  end if;

  select live_draft_time, live_draft_pick_time into v_start, v_picktime from league_settings where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '找不到設定');
  end if;

  insert into draft_picks (league_id, round_number, pick_number, manager_id, is_auto_picked)
  select p_league_id, r, (r - 1) * v_teams + i + 1,
         p_manager_order[case when r % 2 = 0 then v_teams - i else i + 1 end],
         false
  from generate_series(1, p_total_rounds) r, generate_series(0, v_teams - 1) i;

  update league_statuses set status = 'pre-draft' where league_id = p_league_id;

  -- 第 1 順位時限 = 選秀開始時間 + 每順位時間（與 draft_tick_league 的規則相同）
  if v_start is not null and v_picktime is not null then
    update draft_picks set deadline = v_start + make_interval(secs => public.draft_pick_duration_seconds(v_picktime))
    where league_id = p_league_id and pick_number = 1;
  end if;

  return jsonb_build_object('ok', true, 'teams', v_teams, 'rounds', p_total_rounds, 'total_picks', v_teams * p_total_rounds);
end;
$function$;

revoke all on function public.draft_init(uuid, int, uuid[]) from public, anon, authenticated;
grant execute on function public.draft_init(uuid, int, uuid[]) to service_role;

alter table public.league_settings drop constraint if exists league_settings_draft_order_type_check;
alter table public.league_settings drop column if exists draft_order_type;
alter table public.league_settings drop column if exists draft_order_decided_at;

notify pgrst, 'reload schema';

delete from public.schema_migrations where version = '20270172_draft_order_types';
