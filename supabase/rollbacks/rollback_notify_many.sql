-- 還原 20270143：公告觸發器與 notify_league_members 回到逐人呼叫 notify_one 的版本，移除 notify_many
CREATE OR REPLACE FUNCTION public.trg_notify_announcement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  m record;
begin
  begin
    if new.is_active is not true then return new; end if;
    if tg_op = 'UPDATE' and old.is_active is true then return new; end if;
    for m in select manager_id from public.managers loop
      perform public.notify_one(m.manager_id, null, 'system',
        '公告：' || left(new.title, 80),
        left(regexp_replace(coalesce(new.content, ''), '\s+', ' ', 'g'), 120),
        '/announcements', 'announce:' || new.id::text);
    end loop;
  exception when others then null;
  end;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.notify_league_members(p_league uuid, p_except uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare m record;
begin
  for m in select manager_id from public.league_members where league_id = p_league and manager_id is distinct from p_except loop
    perform public.notify_one(m.manager_id, p_league, p_kind, p_title, p_body, p_link,
      case when p_dedupe is null then null else p_dedupe || ':' || m.manager_id::text end);
  end loop;
end $function$
;

drop function if exists public.notify_many(jsonb);
delete from public.schema_migrations where version = '20270143_notify_many';
