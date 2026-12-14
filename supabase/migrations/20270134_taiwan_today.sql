-- #221：升降登錄觸發器改用台灣日期，不再用 UTC 的 CURRENT_DATE。
--
-- 後台匯入「開季一軍名單」「註冊名單」時，觸發器自動寫一筆升降登錄，日期原本用 CURRENT_DATE。
-- Supabase 資料庫時區是 UTC，所以台灣時間 00:00–07:59 匯入會記成「前一天」；這個日期會被用來推算球員某一天是一軍還是二軍。
-- 新增 public.taiwan_today()（對應 JS 的 taiwanToday()），三個函式改用它；之後新寫的 SQL 也統一呼叫。
-- 只影響之後的匯入，已寫入的歷史資料不動。其餘邏輯與正式庫現行版本逐字相同（定義取自正式庫）。
-- 可重複執行。還原請用 supabase/rollbacks/rollback_taiwan_today.sql。

create or replace function public.taiwan_today()
returns date
language sql
stable
as $$ select (now() at time zone 'Asia/Taipei')::date $$;

CREATE OR REPLACE FUNCTION public.auto_apply_season_major()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  p_name TEXT;
  prev_status_text TEXT;
BEGIN
  -- 【當新增一軍紀錄時】
  IF (TG_OP = 'INSERT') THEN
    -- 1. 抓取球員姓名
    SELECT name INTO p_name FROM public.player_list WHERE player_id = NEW.player_id;

    -- 2. 抓取「當前狀態」作為備註中的 PREV
    SELECT status::text INTO prev_status_text 
    FROM public.real_life_player_status 
    WHERE player_id = NEW.player_id;

    -- 3. 寫入異動表 (動作為 PROMOTION)
    INSERT INTO public.real_life_transactions (player_id, transaction_date, transaction_type, notes)
    VALUES (
      NEW.player_id,
      public.taiwan_today(),
      'PROMOTION', 
      '[PREV:' || COALESCE(prev_status_text, 'REGISTERED') || '] ' || COALESCE(p_name, '未知球員') || ' - 開季一軍匯入'
    );
    RETURN NEW;

  -- 【當從一軍名單刪除時 (取消一軍)】
  ELSIF (TG_OP = 'DELETE') THEN
    -- 刪除該球員最後一筆 PROMOTION 紀錄，這會觸發下一個 Trigger 自動還原狀態
    DELETE FROM public.real_life_transactions
    WHERE id = (
      SELECT id FROM public.real_life_transactions
      WHERE player_id = OLD.player_id AND transaction_type = 'PROMOTION'
      ORDER BY created_at DESC
      LIMIT 1
    );
    RETURN OLD;
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.auto_handle_season_registration_sync()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  p_name TEXT;
  prev_status_text TEXT;
BEGIN
  -- 【當新增註冊紀錄時】
  IF (TG_OP = 'INSERT') THEN
    -- 1. 抓取球員姓名
    SELECT name INTO p_name FROM public.player_list WHERE player_id = NEW.player_id;

    -- 2. 抓取「當前狀態」作為備註中的 PREV
    SELECT status::text INTO prev_status_text 
    FROM public.real_life_player_status 
    WHERE player_id = NEW.player_id;

    -- 3. 寫入異動表 (Log)
    INSERT INTO public.real_life_transactions (player_id, transaction_date, transaction_type, notes)
    VALUES (
      NEW.player_id,
      public.taiwan_today(),
      'NEW_REGISTRATION', -- 這是動作類型 (enum_transaction_type)
      '[PREV:' || COALESCE(prev_status_text, 'UNREGISTERED') || '] ' || COALESCE(p_name, '未知球員') || ' - 註冊匯入'
    );
    RETURN NEW;

  -- 【當刪除註冊紀錄時 (取消註冊)】
  ELSIF (TG_OP = 'DELETE') THEN
    -- 刪除該球員最後一筆註冊紀錄，這會觸發下一個 Trigger 自動還原狀態
    DELETE FROM public.real_life_transactions
    WHERE id = (
      SELECT id FROM public.real_life_transactions
      WHERE player_id = OLD.player_id AND transaction_type = 'NEW_REGISTRATION'
      ORDER BY created_at DESC
      LIMIT 1
    );
    RETURN OLD;
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.sync_cpbl_player_status()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  target_id UUID;
  last_action public.enum_transaction_type;
  last_date DATE;
  final_status public.enum_cpbl_status;
BEGIN
  -- 1. 確定處理對象
  target_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.player_id ELSE NEW.player_id END;

  -- 2. 找到該球員最新的「動作」
  SELECT transaction_type, transaction_date INTO last_action, last_date
  FROM public.real_life_transactions
  WHERE player_id = target_id
  ORDER BY transaction_date DESC, created_at DESC
  LIMIT 1;

  -- 3. 【關鍵：動作與狀態的映射】
  -- 這裡將 Log 的「動作」轉為狀態表的「狀態」
  final_status := CASE 
    WHEN last_action = 'NEW_REGISTRATION' THEN 'MINOR'::public.enum_cpbl_status
    WHEN last_action = 'PROMOTION'       THEN 'MAJOR'::public.enum_cpbl_status
    WHEN last_action = 'DEMOTION'       THEN 'MINOR'::public.enum_cpbl_status
    WHEN last_action = 'DEREGISTERED'       THEN 'DEREGISTERED'::public.enum_cpbl_status
    -- 如果有其他動作可以在這裡加，例如 'DELEGATION' -> 'SECOND_TEAM'
    ELSE 'UNREGISTERED'::public.enum_cpbl_status
  END;

  -- 如果完全沒 Log 了，就回歸預設
  IF last_action IS NULL THEN
    final_status := 'UNREGISTERED'::public.enum_cpbl_status;
    last_date := public.taiwan_today();
  END IF;

  -- 4. 更新狀態匯總表 (Upsert)
  INSERT INTO public.real_life_player_status (player_id, status, last_transaction_date, updated_at)
  VALUES (target_id, final_status, last_date, now())
  ON CONFLICT (player_id) 
  DO UPDATE SET 
    status = EXCLUDED.status,
    last_transaction_date = EXCLUDED.last_transaction_date,
    updated_at = now();

  RETURN NULL;
END;
$function$
;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270134_taiwan_today') on conflict do nothing;
