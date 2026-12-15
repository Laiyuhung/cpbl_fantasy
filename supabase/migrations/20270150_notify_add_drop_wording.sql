-- 球員異動通知用語：「新增了／釋出了」改成「Add 了／Drop 了」（Waiver 釋出同理）。只換文字；已經寄出的舊通知不變。可重複執行。還原：rollback_notify_add_drop_wording.sql

CREATE OR REPLACE FUNCTION public.trg_notify_transaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_nick text; v_player text; v_lg text; v_text text; v_link text;
begin
  begin
    if new.transaction_type not in ('ADD', 'DROP', 'WAIVER ADD', 'WAIVER DROP') or new.league_id is null then return new; end if;
    v_nick := public.notify_nick(new.league_id, new.manager_id);
    select coalesce(name, '未知球員') into v_player from public.player_list where player_id = new.player_id;
    v_player := coalesce(v_player, '未知球員');
    v_lg := public.notify_league_name(new.league_id);
    v_text := case new.transaction_type
      when 'ADD' then v_nick || ' Add 了 ' || v_player
      when 'DROP' then v_nick || ' Drop 了 ' || v_player
      when 'WAIVER ADD' then v_nick || ' 透過 Waiver 取得 ' || v_player
      else v_nick || ' 因 Waiver Drop 了 ' || v_player end;
    v_link := '/league/' || new.league_id::text;
    perform public.notify_league_members(new.league_id, new.manager_id, 'move', v_lg || '：球員異動', v_text, v_link,
      'tx:' || new.transaction_id::text);
  exception when others then null;
  end;
  return new;
end $function$
;

insert into public.schema_migrations (version) values ('20270150_notify_add_drop_wording') on conflict do nothing;
