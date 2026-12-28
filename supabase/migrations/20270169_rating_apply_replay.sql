-- #491（#484 PR 3 的後續）：玩家戰績分「重寫」改成單一資料庫交易，並避免兩次結算同時進行。可重複執行。
-- 還原：supabase/rollbacks/rollback_rating_apply_replay.sql
--
-- 為什麼：原本結算是「刪除自某日起的歷史」與「寫回歷史」「更新 manager_ratings」好幾個獨立請求，中途失敗或兩次結算同時跑時，
-- 歷史表會暫時缺列（下一次結算會補齊，但之後的排行頁若直接讀這張表，可能在那段時間看到缺列）。
-- 現在網站端先在記憶體重放、算出要改什麼，再呼叫 rating_apply_replay() 一次寫完：刪除、寫回、更新、移除在同一個交易內，
-- 失敗就整個還原，不會留下缺列。
--
-- 保護：
--   · pg_try_advisory_xact_lock：同一時間只有一個結算在寫；拿不到鎖就回傳 busy（不排隊，網站端記錄並等下一次）。
--   · 讀取當時的指紋（歷史表的列數與最大 id）：網站端讀取歷史時記下，寫入前在鎖內再算一次，不一樣代表別的結算已經在這段時間改過，
--     回傳 stale（網站端會重新讀取、重放一次），避免用過時的重放結果蓋掉較新的結果。
--   · 沒有任何 Elo 運算：公式只在 src/lib/shared/rating.js，這裡只做搬運。
-- 只有 service_role（網站後端）能執行。
--
-- 參數
--   p_expected_count／p_expected_max_id  網站端讀歷史時記下的 count(*)、max(id)（空表為 0、0）
--   p_from_date  要重寫的起始結算日（含）；null 表示不動歷史，只更新 manager_ratings
--   p_history    自 p_from_date 起要寫入的歷史列（jsonb 陣列，欄位同 manager_rating_history）
--   p_upsert     要新增或更新的 manager_ratings 列（jsonb 陣列：manager_id、rating、games、last_batch_date）
--   p_remove     要移除的 manager_ratings 玩家（jsonb 陣列，元素是 manager_id）
-- 回傳 jsonb：{ status: 'applied' | 'busy' | 'stale', deleted, inserted, upserted, removed }

create or replace function public.rating_apply_replay(
  p_expected_count bigint,
  p_expected_max_id bigint,
  p_from_date date,
  p_history jsonb,
  p_upsert jsonb,
  p_remove jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count bigint;
  v_max bigint;
  v_deleted integer := 0;
  v_inserted integer := 0;
  v_upserted integer := 0;
  v_removed integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('rating-settle')::bigint) then
    return jsonb_build_object('status', 'busy');
  end if;

  select count(*), coalesce(max(id), 0) into v_count, v_max from public.manager_rating_history;
  if v_count <> p_expected_count or v_max <> p_expected_max_id then
    return jsonb_build_object('status', 'stale');
  end if;

  if p_from_date is not null then
    if exists (
      select 1 from jsonb_to_recordset(coalesce(p_history, '[]'::jsonb)) as x(batch_date date) where x.batch_date < p_from_date
    ) then
      raise exception 'rating_apply_replay：歷史列的結算日早於起始日 %', p_from_date;
    end if;

    delete from public.manager_rating_history where batch_date >= p_from_date;
    get diagnostics v_deleted = row_count;

    insert into public.manager_rating_history (
      matchup_id, manager_id, opponent_id, league_id, week_number, batch_date, rating_before, rating_after, games_before,
      expected, score, k, delta, playoff, scoring_type, result, fingerprint
    )
    select x.matchup_id, x.manager_id, x.opponent_id, x.league_id, x.week_number, x.batch_date, x.rating_before, x.rating_after, x.games_before,
           x.expected, x.score, x.k, x.delta, coalesce(x.playoff, false), x.scoring_type, x.result, x.fingerprint
    from jsonb_to_recordset(coalesce(p_history, '[]'::jsonb)) as x(
      matchup_id uuid, manager_id uuid, opponent_id uuid, league_id uuid, week_number integer, batch_date date,
      rating_before double precision, rating_after double precision, games_before integer,
      expected double precision, score double precision, k double precision, delta double precision,
      playoff boolean, scoring_type text, result text, fingerprint text
    );
    get diagnostics v_inserted = row_count;
  end if;

  insert into public.manager_ratings (manager_id, rating, games, last_batch_date, updated_at)
  select x.manager_id, x.rating, x.games, x.last_batch_date, now()
  from jsonb_to_recordset(coalesce(p_upsert, '[]'::jsonb)) as x(manager_id uuid, rating double precision, games integer, last_batch_date date)
  on conflict (manager_id) do update
    set rating = excluded.rating, games = excluded.games, last_batch_date = excluded.last_batch_date, updated_at = now();
  get diagnostics v_upserted = row_count;

  delete from public.manager_ratings
  where manager_id in (select (e.value)::uuid from jsonb_array_elements_text(coalesce(p_remove, '[]'::jsonb)) as e(value));
  get diagnostics v_removed = row_count;

  return jsonb_build_object('status', 'applied', 'deleted', v_deleted, 'inserted', v_inserted, 'upserted', v_upserted, 'removed', v_removed);
end;
$$;
revoke all on function public.rating_apply_replay(bigint, bigint, date, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.rating_apply_replay(bigint, bigint, date, jsonb, jsonb, jsonb) to service_role;
comment on function public.rating_apply_replay(bigint, bigint, date, jsonb, jsonb, jsonb) is '玩家戰績分整批重寫：同一個交易內刪除歷史、寫回、更新、移除，並用 advisory lock 與讀取指紋避免交錯（#491）';

-- 意見項（#491 第 4 點）：排程入口函式與續聯盟觸發器函式只有 postgres（擁有者）需要執行，
-- 與 purge_unverified_accounts 一致，連 service_role 也收回。
--   · pg_cron 以排程建立者（postgres）的身分執行 rating_settle_tick，不需要 service_role 的權限。
--   · 觸發器函式在觸發時不檢查「引發觸發的人」的 EXECUTE 權限（只在建立觸發器時檢查），所以續聯盟照常運作；
--     本機 Postgres 已用「只有 insert 權限的非擁有者角色」驗證過。
revoke all on function public.rating_settle_tick() from service_role;
revoke all on function public.trg_test_league_inherit_renewal() from service_role;

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270169_rating_apply_replay') on conflict do nothing;
