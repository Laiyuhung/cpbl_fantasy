-- 選秀時段的資料庫層防護：
--   · 選秀時間只能是整點或半點（:00、:30）
--   · 同一個時段（同一個時間點）最多 2 個網路選秀聯盟
-- API（src/lib/draftSlots.js）會先檢查並回傳友善訊息，但「先查再寫」擋不住兩個人同一瞬間搶同一個空位。
-- 這裡在資料庫裡再擋一次：寫入前先對「那個時段」上交易鎖（pg_advisory_xact_lock），同一時段的寫入會排隊，
-- 後面的人一定看得到前面的人已經寫入的結果，不可能兩個都通過。
--   · 只在「選秀時間或選秀方式有改動」時檢查：沒動的舊資料（舊規則排的 :15 等）不受影響，改其他設定也不會被卡住。
--   · 重排時段（draft_reschedule_slots）優先於聯盟原本的選秀時間，計算方式與 API 一致。
--   · 違規時丟出 DRAFT_SLOT_INVALID（不是整點／半點）或 DRAFT_SLOT_FULL（時段已滿），API 會轉成 400／409。
-- 可重複執行。

-- 時間是否落在整點或半點（含秒數、毫秒一律不合格）
create or replace function public.assert_draft_grid(p_time timestamptz)
returns void
language plpgsql
immutable
as $$
begin
  if p_time is not null and mod(extract(epoch from p_time), 1800) <> 0 then
    raise exception 'DRAFT_SLOT_INVALID: 選秀時間只能選整點或半點（:00 或 :30）' using errcode = 'P0001';
  end if;
end;
$$;

-- 這個時間點（其他聯盟，不含 p_league_id）已經排了幾個；滿 2 個就拒絕。先上鎖再數，同一時段的寫入會排隊。
create or replace function public.assert_draft_slot_free(p_league_id uuid, p_time timestamptz)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_taken integer;
begin
  if p_time is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('draft_slot:' || extract(epoch from p_time)::text, 0));
  select count(*) into v_taken
    from public.league_settings s
    left join public.draft_reschedule_slots r on r.league_id = s.league_id
   where s.draft_type = 'Live Draft'
     and s.league_id <> p_league_id
     and coalesce(r.rescheduled_draft_time, s.live_draft_time) = p_time;
  if v_taken >= 2 then
    raise exception 'DRAFT_SLOT_FULL: 這個時段已經有 % 個聯盟選秀（同一時段最多 2 個），請改選其他時間', v_taken using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.trg_league_settings_draft_slot()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_effective timestamptz;
begin
  if new.draft_type is distinct from 'Live Draft' or new.live_draft_time is null then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.live_draft_time is not distinct from new.live_draft_time
     and old.draft_type is not distinct from new.draft_type then
    return new;  -- 選秀時間與方式都沒變：不檢查（舊資料不受影響）
  end if;
  perform public.assert_draft_grid(new.live_draft_time);
  -- 有重排時段的聯盟，實際選秀時間是重排的時段
  select r.rescheduled_draft_time into v_effective from public.draft_reschedule_slots r where r.league_id = new.league_id;
  perform public.assert_draft_slot_free(new.league_id, coalesce(v_effective, new.live_draft_time));
  return new;
end;
$$;

drop trigger if exists league_settings_draft_slot_trg on public.league_settings;
create trigger league_settings_draft_slot_trg
  before insert or update of live_draft_time, draft_type on public.league_settings
  for each row execute function public.trg_league_settings_draft_slot();

create or replace function public.trg_draft_reschedule_slots_slot()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.rescheduled_draft_time is null then return new; end if;
  if tg_op = 'UPDATE' and old.rescheduled_draft_time is not distinct from new.rescheduled_draft_time then
    return new;
  end if;
  perform public.assert_draft_grid(new.rescheduled_draft_time);
  perform public.assert_draft_slot_free(new.league_id, new.rescheduled_draft_time);
  return new;
end;
$$;

drop trigger if exists draft_reschedule_slots_slot_trg on public.draft_reschedule_slots;
create trigger draft_reschedule_slots_slot_trg
  before insert or update of rescheduled_draft_time on public.draft_reschedule_slots
  for each row execute function public.trg_draft_reschedule_slots_slot();

revoke all on function public.assert_draft_grid(timestamptz) from public, anon, authenticated;
revoke all on function public.assert_draft_slot_free(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.trg_league_settings_draft_slot() from public, anon, authenticated;
revoke all on function public.trg_draft_reschedule_slots_slot() from public, anon, authenticated;

notify pgrst, 'reload schema';
