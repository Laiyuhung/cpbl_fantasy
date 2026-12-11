do $$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'trg_notify_invite';
  if d is not null and d like '%''/invite/'' || new.id::text%' then
    execute replace(d, 'v_link := ''/invite/'' || new.id::text;', 'v_link := ''/league/'' || new.league_id::text || ''/join'';');
  end if;
end $$;
update public.notifications n
   set link = '/league/' || i.league_id::text || '/join'
  from public.league_invites i
 where n.link = '/invite/' || i.id::text and (n.dedupe_key like 'invite:%' or n.dedupe_key like 'invite-remind:%');
