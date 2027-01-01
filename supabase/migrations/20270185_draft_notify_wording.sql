-- 選秀推播文字改版：「輪到你」「快輪到你」兩種 draft 通知的標題與內文（維護者 2027-01-01 確認的文案）。可重複執行。
-- 還原：supabase/rollbacks/rollback_draft_notify_wording.sql（還原成 20270112 的文字）
-- 前置：20270112_draft_notify 已套用並登記在 schema_migrations（觸發器與 draft 通知種類已存在，這支只替換 draft_notify_progress 的函式本體）。
--   20270112 原檔沒有寫登記，是 baseline/seed_schema_migrations.sql 補登記的；若找不到登記，先確認函式與觸發器是否已存在，
--   已存在就只補登記，不要重跑 20270112（它也會改通知種類限制與偏好函式）。
--
-- 改了什麼（只有文字；簽章、觸發時機、收件人、連結、去重鍵 draft-turn:/draft-soon: 都不變）：
--   · 快輪到你：標題「{聯盟}：再 3 手就輪到你選秀」→「{聯盟}：再 3 順位就輪到你」
--               內文「你是第 R 輪（總第 P 順位），現在輪到第 C 順位，可以先準備」
--                 →「你是第 P 順位（第 R 輪），現在輪到第 C 順位，可以先準備」
--   · 輪到你：  標題「{聯盟}：輪到你選秀了」不變
--               內文「第 R 輪（總第 P 順位），每手 N 分鐘，時間到會自動幫你選」
--                 →「第 P 順位（第 R 輪），你有 N 分鐘可以選，時間到自動選秀」
--   · 時限的算法不變：draft_pick_duration_seconds 的秒數滿 60 秒顯示「N 分鐘」（整數除法），不滿 60 秒顯示「N 秒」，
--     算不出來時不顯示時限（內文變成「第 P 順位（第 R 輪），時間到自動選秀」）。
--   · 去重鍵不變：部署當下正在進行的選秀，已經發過的順位不會因為換文字而重發。

do $$
begin
  if not exists (select 1 from public.schema_migrations where version = '20270112_draft_notify') then
    raise exception '找不到 20270112_draft_notify 的登記：請先確認函式 draft_notify_progress 與觸發器 notify_draft_pick、notify_draft_start 是否已套用，再確認 schema_migrations 的登記（已套用就只補登記，不要重跑 20270112）';
  end if;
end $$;

create or replace function public.draft_notify_progress(p_league uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cur    public.draft_picks%rowtype;
  v_soon   public.draft_picks%rowtype;
  v_lg     text;
  v_pt     text;
  v_dur    integer;
  v_limit  text;
begin
  select * into v_cur from public.draft_picks
   where league_id = p_league and player_id is null
   order by pick_number asc limit 1;
  if not found then return; end if;

  v_lg := public.notify_league_name(p_league);
  select live_draft_pick_time into v_pt from public.league_settings where league_id = p_league;
  begin
    v_dur := public.draft_pick_duration_seconds(v_pt);
  exception when others then v_dur := null;
  end;
  v_limit := case when v_dur is null then '' when v_dur >= 60 then '，你有 ' || (v_dur / 60)::text || ' 分鐘可以選' else '，你有 ' || v_dur::text || ' 秒可以選' end;

  perform public.notify_one(v_cur.manager_id, p_league, 'draft', v_lg || '：輪到你選秀了',
    '第 ' || v_cur.pick_number::text || ' 順位（第 ' || v_cur.round_number::text || ' 輪）' || v_limit || '，時間到自動選秀',
    '/league/' || p_league::text || '/draft', 'draft-turn:' || v_cur.pick_id::text);

  -- 往後數第 3 順位（中間還有 2 位，加上現在這位，共 3 順位之後輪到）
  select * into v_soon from public.draft_picks
   where league_id = p_league and player_id is null
   order by pick_number asc offset 3 limit 1;
  if found and v_soon.manager_id is distinct from v_cur.manager_id then
    perform public.notify_one(v_soon.manager_id, p_league, 'draft', v_lg || '：再 3 順位就輪到你',
      '你是第 ' || v_soon.pick_number::text || ' 順位（第 ' || v_soon.round_number::text || ' 輪），現在輪到第 ' || v_cur.pick_number::text || ' 順位，可以先準備',
      '/league/' || p_league::text || '/draft', 'draft-soon:' || v_soon.pick_id::text);
  end if;
end $$;

revoke all on function public.draft_notify_progress(uuid) from public, anon, authenticated;

insert into public.schema_migrations (version) values ('20270185_draft_notify_wording') on conflict do nothing;
