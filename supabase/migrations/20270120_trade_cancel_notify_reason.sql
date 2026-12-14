-- 交易自動取消通知：依取消原因顯示正確文字。
-- 原本只分「陣容超過上限」與「已過交易截止日」，新增的 'cancelled - ownership changed'（#166）與 'cancelled - Major on NA' 會被誤寫成「已過交易截止日」。
-- 只換函式本體，觸發器不動；可重複執行。

create or replace function public.trg_notify_trade()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lg text; v_init text; v_recv text; v_give text; v_get text; v_link text; v_k text; m record;
begin
  begin
    if new.league_id is null then return new; end if;
    if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
    v_lg := public.notify_league_name(new.league_id);
    v_init := public.notify_nick(new.league_id, new.initiator_manager_id);
    v_recv := public.notify_nick(new.league_id, new.recipient_manager_id);
    v_give := public.notify_players(new.initiator_player_ids);
    v_get := public.notify_players(new.recipient_player_ids);
    v_link := '/league/' || new.league_id::text || '/roster';
    v_k := 'trade:' || new.id::text || ':' || coalesce(new.status, '');

    if tg_op = 'INSERT' then
      if new.status = 'pending' then
        perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：收到交易提案',
          v_init || ' 想用 ' || v_give || ' 換你的 ' || v_get, v_link, v_k || ':r');
      end if;
      return new;
    end if;

    if new.status = 'accepted' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：對方接受了交易',
        v_recv || ' 接受了你的交易（' || v_give || ' ⇄ ' || v_get || '），等待審核期結束後生效', v_link, v_k || ':i');
    elsif new.status = 'rejected' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：交易被拒絕',
        v_recv || ' 拒絕了你的交易（' || v_give || ' ⇄ ' || v_get || '）', v_link, v_k || ':i');
    elsif new.status = 'cancelled' then
      perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：交易提案已撤回',
        v_init || ' 撤回了交易提案（' || v_give || ' ⇄ ' || v_get || '）', v_link, v_k || ':r');
    elsif new.status = 'vetoed' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：交易被否決',
        '聯盟否決了這筆交易（' || v_give || ' ⇄ ' || v_get || '）', v_link, v_k || ':i');
      perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：交易被否決',
        '聯盟否決了這筆交易（' || v_give || ' ⇄ ' || v_get || '）', v_link, v_k || ':r');
    elsif new.status like 'cancelled -%' or new.status like 'auto canceled%' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：交易已自動取消',
        '交易（' || v_give || ' ⇄ ' || v_get || '）因' || case when new.status like '%roster limit%' then '陣容超過上限' when new.status like '%ownership changed%' then '球員已不在原球隊（陣容有異動）' when new.status like '%Major on NA%' then '球員在 NA 名單上' else '已過交易截止日' end || '而取消', v_link, v_k || ':i');
      perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：交易已自動取消',
        '交易（' || v_give || ' ⇄ ' || v_get || '）因' || case when new.status like '%roster limit%' then '陣容超過上限' when new.status like '%ownership changed%' then '球員已不在原球隊（陣容有異動）' when new.status like '%Major on NA%' then '球員在 NA 名單上' else '已過交易截止日' end || '而取消', v_link, v_k || ':r');
    elsif new.status = 'processed' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：交易成立',
        '你與 ' || v_recv || ' 的交易已完成：送出 ' || v_give || '，換得 ' || v_get, v_link, v_k || ':i');
      perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：交易成立',
        '你與 ' || v_init || ' 的交易已完成：送出 ' || v_get || '，換得 ' || v_give, v_link, v_k || ':r');
      -- 其他成員（種類 move：不想收別人的異動就關掉這個）
      for m in select manager_id from public.league_members
                where league_id = new.league_id and manager_id not in (new.initiator_manager_id, new.recipient_manager_id) loop
        perform public.notify_one(m.manager_id, new.league_id, 'move', v_lg || '：交易成立',
          v_init || ' 與 ' || v_recv || ' 完成交易：' || v_give || ' ⇄ ' || v_get, '/league/' || new.league_id::text, v_k || ':o:' || m.manager_id::text);
      end loop;
    end if;
  exception when others then null;
  end;
  return new;
end $$;
