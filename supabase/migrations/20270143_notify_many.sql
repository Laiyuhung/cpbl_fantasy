-- 通知改成集合式寫入（#230 #235）
--  · notify_many(p_rows jsonb)：一次寫入多筆通知。總開關只判斷一次，個別偏好用 notify_pref_allows（與 notify_one 相同規則，
--    邀請類 dedupe 不看偏好），insert ... on conflict do nothing（dedupe_key 規則不變）。回傳實際新增的筆數。
--    列的格式：[{manager, league, kind, title, body, link, dedupe}, ...]
--  · trg_notify_announcement：公告發佈時不再「逐人呼叫 notify_one」（每人 3 個語句），改成單一 insert ... select；
--    例外保留「不影響公告本身」，但改成 raise warning（會進 Postgres log），不再默默吞掉。
--  · notify_league_members：同樣改成單一語句。
-- 行為等價：dedupe_key、標題、內文、連結都不變。可重複執行。還原：rollbacks/rollback_notify_many.sql。

create or replace function public.notify_many(p_rows jsonb)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n int;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then return 0; end if;
  if jsonb_array_length(p_rows) > 5000 then raise exception 'notify_many: 一次最多 5000 筆'; end if;
  -- 總開關：管理員關閉所有通知時不產生任何通知（整批只查一次）
  if not coalesce((select value_bool from system_settings where key = 'notifications_enabled'), true) then return 0; end if;

  insert into notifications (manager_id, league_id, kind, title, body, link, dedupe_key)
  select r.manager, r.league, r.kind, r.title, r.body, r.link, r.dedupe
    from jsonb_to_recordset(p_rows) as r(manager uuid, league uuid, kind text, title text, body text, link text, dedupe text)
   where r.manager is not null
     and (r.dedupe like 'invite:%' or r.dedupe like 'invite-remind:%' or notify_pref_allows(r.manager, r.league, r.kind))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.trg_notify_announcement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    if new.is_active is not true then return new; end if;
    if tg_op = 'UPDATE' and old.is_active is true then return new; end if;
    if not coalesce((select value_bool from system_settings where key = 'notifications_enabled'), true) then return new; end if;
    insert into notifications (manager_id, league_id, kind, title, body, link, dedupe_key)
    select m.manager_id, null, 'system',
           '公告：' || left(new.title, 80),
           left(regexp_replace(coalesce(new.content, ''), '\s+', ' ', 'g'), 120),
           '/announcements', 'announce:' || new.id::text
      from managers m
     where notify_pref_allows(m.manager_id, null, 'system')
    on conflict do nothing;
  exception when others then
    -- 不影響公告本身，但要留下紀錄（以前是 null，整批通知消失也沒人知道）
    raise warning '[trg_notify_announcement] 公告 % 的通知寫入失敗：%', new.id, sqlerrm;
  end;
  return new;
end $$;

create or replace function public.notify_league_members(p_league uuid, p_except uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce((select value_bool from system_settings where key = 'notifications_enabled'), true) then return; end if;
  insert into notifications (manager_id, league_id, kind, title, body, link, dedupe_key)
  select m.manager_id, p_league, p_kind, p_title, p_body, p_link,
         case when p_dedupe is null then null else p_dedupe || ':' || m.manager_id::text end
    from league_members m
   where m.league_id = p_league and m.manager_id is distinct from p_except
     and (p_dedupe like 'invite:%' or p_dedupe like 'invite-remind:%' or notify_pref_allows(m.manager_id, p_league, p_kind))
  on conflict do nothing;
end $$;

revoke all on function public.notify_many(jsonb) from public, anon, authenticated;
grant execute on function public.notify_many(jsonb) to service_role;

insert into public.schema_migrations (version) values ('20270143_notify_many') on conflict do nothing;
