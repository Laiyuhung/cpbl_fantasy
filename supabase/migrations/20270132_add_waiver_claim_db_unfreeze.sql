-- #203：Waiver 申請的解凍日以資料庫為準，不採用前端傳來的 off_waiver。
--
-- 舊做法：route 讀了球員目前的解凍日，但只拿來判斷「今天是不是處理日」，真正寫進 waiver_claims 的是請求裡的 off_waiver。
-- 排程只處理 off_waiver = 今天 的申請，而且球員只要還有 pending 申請就不會轉成 FA，所以送一個比真正解凍日更晚的日期，
-- 就能把球員「凍結」到自己挑的日子再獨得（其他人在真正解凍日之後已不能申請，也不能直接 Add）。
--
-- 新做法：函式在鎖內自己讀 league_player_ownership（沒有擁有者、status = 'Waiver'）取得解凍日寫入；
--   · 讀不到、或球員已有擁有者／不是 Waiver  → 409
--   · 解凍日已經是台灣今天或更早（處理日）     → 400
--   · 呼叫端傳來的 p_off_waiver 只用來比對：不是 null 且與資料庫不同 → 409「解凍日已更新，請重新整理」
-- 函式簽名不變，所以新舊 route 與這支 migration 的部署順序都不會出問題。可重複執行。
-- 還原請用 supabase/rollbacks/rollback_add_waiver_claim_db_unfreeze.sql。

create or replace function public.add_waiver_claim(
  p_league_id uuid, p_manager_id uuid, p_player_id uuid, p_drop_player_id uuid, p_off_waiver date
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next int;
  v_row waiver_claims;
  v_own record;
  v_off date;
begin
  perform pg_advisory_xact_lock(hashtextextended('waiver_claims:' || p_league_id::text || ':' || p_manager_id::text, 0));

  -- 球員目前的持有紀錄（鎖住這一列，申請期間不會被改成別人的）
  select manager_id, status, off_waiver into v_own
  from league_player_ownership
  where league_id = p_league_id and player_id = p_player_id
  for share;

  if not found then
    return jsonb_build_object('ok', false, 'status', 409,
      'error', '這位球員已經是自由球員（FA），請直接 Add，不用申請 Waiver');
  end if;
  if v_own.manager_id is not null then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員已被其他玩家擁有，不能申請 Waiver');
  end if;
  if v_own.status is distinct from 'Waiver' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員已經不在 Waiver 中，請重新整理頁面');
  end if;

  v_off := v_own.off_waiver;
  if v_off is not null and v_off <= (now() at time zone 'Asia/Taipei')::date then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '今天是這位球員的 Waiver 處理日，已不能再申請');
  end if;
  if p_off_waiver is not null and p_off_waiver is distinct from v_off then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員的解凍日已經更新，請重新整理頁面後再申請');
  end if;

  select coalesce(max(personal_priority), 0) + 1 into v_next
  from waiver_claims
  where league_id = p_league_id and manager_id = p_manager_id
    and off_waiver is not distinct from v_off;

  begin
    insert into waiver_claims (league_id, manager_id, player_id, drop_player_id, off_waiver, personal_priority)
    values (p_league_id, p_manager_id, p_player_id, p_drop_player_id, v_off, v_next)
    returning * into v_row;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'status', 400,
      'error', '你已經對這位球員送出過完全相同的 Waiver 申請。請更換要 Drop 的球員，或先取消現有的待處理 Waiver 申請。');
  end;

  return jsonb_build_object('ok', true, 'claim', to_jsonb(v_row));
end;
$$;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270132_add_waiver_claim_db_unfreeze') on conflict do nothing;
