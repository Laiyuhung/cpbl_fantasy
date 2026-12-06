-- 還原 20261215_drop_dead_functions.sql：把 4 個函式的原始定義放回去。
CREATE OR REPLACE FUNCTION public.auto_apply_promotion()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  p_name TEXT;
  last_status TEXT;
BEGIN
  SELECT name INTO p_name FROM public.player_list WHERE player_id = NEW.player_id;

  -- 抓取上一動
  SELECT transaction_type::text INTO last_status 
  FROM public.real_life_transactions 
  WHERE player_id = NEW.player_id 
  ORDER BY created_at DESC LIMIT 1;

  INSERT INTO public.real_life_transactions (player_id, transaction_date, transaction_type, notes)
  VALUES (
    NEW.player_id,
    CURRENT_DATE,
    'PROMOTION',
    '[PREV:' || COALESCE(last_status, 'NONE') || '] ' || p_name || ' - 升一軍'
  );
  
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.auto_apply_season_registration()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  p_name TEXT;
  last_status TEXT;
BEGIN
  -- 1. 抓取球員姓名
  SELECT name INTO p_name FROM public.player_list WHERE player_id = NEW.player_id;

  -- 2. 抓取上一動狀態 (如果完全沒紀錄則預設為 UNREGISTERED)
  SELECT transaction_type::text INTO last_status 
  FROM public.real_life_transactions 
  WHERE player_id = NEW.player_id 
  ORDER BY created_at DESC LIMIT 1;
  
  IF last_status IS NULL THEN last_status := 'UNREGISTERED'; END IF;

  -- 3. 寫入異動紀錄
  INSERT INTO public.real_life_transactions (player_id, transaction_date, transaction_type, notes)
  VALUES (
    NEW.player_id,
    CURRENT_DATE,
    'NEW_REGISTRATION',
    '[PREV:' || last_status || '] ' || p_name || ' - 新註冊'
  );
  
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_position_eligibility()
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- 刷新打者守備資格 (CONCURRENTLY 確保查詢不中斷)
    RAISE NOTICE '正在刷新打者守備資格物化視圖...';
    REFRESH MATERIALIZED VIEW CONCURRENTLY public.v_batter_positions;

    -- 刷新投手守備資格
    RAISE NOTICE '正在刷新投手守備資格物化視圖...';
    REFRESH MATERIALIZED VIEW CONCURRENTLY public.v_pitcher_positions;

    RAISE NOTICE '物化視圖更新完成！';
END;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_v_league_standings(target_league_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  _caller uuid;
  _allowed boolean;
begin
  _caller := auth.uid();
  if _caller is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if target_league_id is null then
    raise exception 'target_league_id is required' using errcode = '22004';
  end if;
  select exists (
    select 1 from public.league_members lm
    where lm.league_id = target_league_id and lm.manager_id = _caller and lm.role in ('Commissioner', 'Co-Commissioner')
  ) into _allowed;
  if not _allowed then
    raise exception 'Forbidden: only Commissioner or Co-Commissioner can refresh standings' using errcode = '42501';
  end if;
  refresh materialized view public.mv_league_standings;
  return jsonb_build_object('success', true, 'league_id', target_league_id, 'refreshed_at', timezone('utc', now()));
end;
$function$;

