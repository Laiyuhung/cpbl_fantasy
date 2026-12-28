-- #484（PR 4b-2）：戰績分歷史表加「聯盟強度 K 倍率」與「錨點拉回量」兩欄，rating_apply_replay 跟著帶這兩欄。可重複執行。
-- 還原：supabase/rollbacks/rollback_rating_history_skill_columns.sql
--
-- 為什麼：PR 4b 起結算會用實力分算聯盟強度（LSI → K 倍率）與錨點拉回量，每一列歷史都要能說明「這場的 K 乘了多少」與「這位玩家這天被拉回多少」，
-- 之後的個人積分頁（顯示每週變動的原因）與整批重放的比對（sameRow）都要用到：
--   · lsi_multiplier  這場套用的聯盟強度 K 倍率（k 欄已經包含它；沒有實力分資料時是 1）。
--   · anchor_pull     錨點拉回量。一位玩家在一個結算日若被拉回，只記在他當天的第一列，其餘列是 0（同一位玩家的列加總不會重複）。
--                     rating_after 仍只含這場對戰的變動，不含錨點拉回；玩家目前的分數以 manager_ratings 為準。
-- 舊資料（20270166 起已存在的列，目前正式庫沒有任何列）預設 1 與 0，與「沒有實力分」的結算結果相同。
-- rating_apply_replay 的參數與回傳完全不變，只是 p_history 的每個元素多兩個可省略的欄位（省略時 lsi_multiplier = 1、anchor_pull = 0，
-- 舊的網站程式照樣能呼叫）。權限與 20270169 相同：SECURITY DEFINER、固定 search_path、只有 service_role 能執行。
-- 套用順序：這支 migration 必須在開啟 rating_enabled 之前套用（網站新版讀取歷史時會選這兩欄；開關關閉時網站什麼都不讀）。

alter table public.manager_rating_history
  add column if not exists lsi_multiplier double precision not null default 1,
  add column if not exists anchor_pull double precision not null default 0;

comment on column public.manager_rating_history.lsi_multiplier is '這場套用的聯盟強度 K 倍率（k 已包含；沒有實力分資料時為 1）（#484 PR 4b）';
comment on column public.manager_rating_history.anchor_pull is '錨點拉回量；玩家在一個結算日被拉回時只記在他當天的第一列，其餘列為 0（#484 PR 4b）';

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
      expected, score, k, delta, playoff, scoring_type, result, fingerprint, lsi_multiplier, anchor_pull
    )
    select x.matchup_id, x.manager_id, x.opponent_id, x.league_id, x.week_number, x.batch_date, x.rating_before, x.rating_after, x.games_before,
           x.expected, x.score, x.k, x.delta, coalesce(x.playoff, false), x.scoring_type, x.result, x.fingerprint,
           coalesce(x.lsi_multiplier, 1), coalesce(x.anchor_pull, 0)
    from jsonb_to_recordset(coalesce(p_history, '[]'::jsonb)) as x(
      matchup_id uuid, manager_id uuid, opponent_id uuid, league_id uuid, week_number integer, batch_date date,
      rating_before double precision, rating_after double precision, games_before integer,
      expected double precision, score double precision, k double precision, delta double precision,
      playoff boolean, scoring_type text, result text, fingerprint text, lsi_multiplier double precision, anchor_pull double precision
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
comment on function public.rating_apply_replay(bigint, bigint, date, jsonb, jsonb, jsonb) is '玩家戰績分整批重寫：同一個交易內刪除歷史、寫回、更新、移除，並用 advisory lock 與讀取指紋避免交錯（#491）；歷史列帶 lsi_multiplier、anchor_pull（#484 PR 4b）';

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270170_rating_history_skill_columns') on conflict do nothing;
