-- 還原 20270185_draft_notify_wording.sql：draft_notify_progress 還原成 20270112 的文字（「再 3 手就輪到你選秀」「第 R 輪（總第 P 順位），每手 N 分鐘，時間到會自動幫你選」）。可重複執行。
-- 觸發器、通知種類、已經發出的通知都不動。要連選秀通知一起拿掉請用 rollback_draft_notify.sql。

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
  v_limit := case when v_dur is null then '' when v_dur >= 60 then '，每手 ' || (v_dur / 60)::text || ' 分鐘' else '，每手 ' || v_dur::text || ' 秒' end;

  perform public.notify_one(v_cur.manager_id, p_league, 'draft', v_lg || '：輪到你選秀了',
    '第 ' || v_cur.round_number::text || ' 輪（總第 ' || v_cur.pick_number::text || ' 順位）' || v_limit || '，時間到會自動幫你選',
    '/league/' || p_league::text || '/draft', 'draft-turn:' || v_cur.pick_id::text);

  -- 往後數第 3 手（中間還有 2 位，加上現在這位，共 3 手之後輪到）
  select * into v_soon from public.draft_picks
   where league_id = p_league and player_id is null
   order by pick_number asc offset 3 limit 1;
  if found and v_soon.manager_id is distinct from v_cur.manager_id then
    perform public.notify_one(v_soon.manager_id, p_league, 'draft', v_lg || '：再 3 手就輪到你選秀',
      '你是第 ' || v_soon.round_number::text || ' 輪（總第 ' || v_soon.pick_number::text || ' 順位），現在輪到第 ' || v_cur.pick_number::text || ' 順位，可以先準備',
      '/league/' || p_league::text || '/draft', 'draft-soon:' || v_soon.pick_id::text);
  end if;
end $$;

revoke all on function public.draft_notify_progress(uuid) from public, anon, authenticated;

delete from public.schema_migrations where version = '20270185_draft_notify_wording';
