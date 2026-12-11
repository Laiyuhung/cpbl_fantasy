-- 續開聯盟（同一個盟繼續下一個賽季）
--   1. league_settings.renewed_from：新聯盟是由哪個舊聯盟續開的（舊聯盟被刪掉時設為空）。同一個舊聯盟只能被續開一次（唯一索引）。
--   2. league_invites：聯盟邀請（續開時邀請舊成員、之後管理員也能再邀）。狀態 pending／accepted／declined／cancelled；
--      同一個人在同一個聯盟同時只能有一筆 pending。表開 RLS 且沒有任何政策（公開金鑰讀寫不到，網站只用 service role）。
--   3. 通知（用 20270103 的通知系統，種類 league）：
--        · 邀請建立 → 通知被邀請的人（連結到加入頁）
--        · 對方接受／婉拒 → 通知聯盟的管理員與共同管理員
--        · 邀請被取消 → 把還沒讀的邀請通知刪掉（連結已經失效）
--      觸發器內任何錯誤都會被吞掉，不影響邀請本身。
--   4. 封存時的「同一個盟」（archived_leagues.series_id）：續開的聯盟沿用前一年聯盟的系列，歷年排名會自動接起來。
-- 不改任何既有資料。可重複執行。還原：rollback_league_renew.sql

-- ── 1. 續開來源 ─────────────────────────────────────────────────────
alter table public.league_settings add column if not exists renewed_from uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'league_settings_renewed_from_fkey') then
    alter table public.league_settings
      add constraint league_settings_renewed_from_fkey foreign key (renewed_from) references public.league_settings(league_id) on delete set null;
  end if;
end $$;
create unique index if not exists league_settings_renewed_from_uniq on public.league_settings (renewed_from) where renewed_from is not null;

-- ── 2. 聯盟邀請 ─────────────────────────────────────────────────────
create table if not exists public.league_invites (
  id          uuid primary key default gen_random_uuid(),
  league_id   uuid not null references public.league_settings(league_id) on delete cascade,
  manager_id  uuid not null references public.managers(manager_id) on delete cascade,
  invited_by  uuid references public.managers(manager_id) on delete set null,
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz
);
create unique index if not exists league_invites_one_pending on public.league_invites (league_id, manager_id) where status = 'pending';
create index if not exists league_invites_league_status on public.league_invites (league_id, status);
create index if not exists league_invites_manager_status on public.league_invites (manager_id, status);
alter table public.league_invites enable row level security;
revoke all on public.league_invites from anon, authenticated;
grant all on public.league_invites to service_role;

-- ── 3. 通知 ─────────────────────────────────────────────────────────
create or replace function public.trg_notify_invite()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lg text; v_year text; v_inviter text; v_who text; v_link text; m record;
begin
  begin
    v_lg := public.notify_league_name(new.league_id);
    v_link := '/league/' || new.league_id::text || '/join';
    if tg_op = 'INSERT' then
      if new.status <> 'pending' then return new; end if;
      select left(coalesce(start_scoring_on, ''), 4) into v_year from public.league_settings where league_id = new.league_id;
      select coalesce(name, '管理員') into v_inviter from public.managers where manager_id = new.invited_by;
      perform public.notify_one(new.manager_id, new.league_id, 'league',
        '「' || v_lg || '」邀請你加入' || case when coalesce(v_year, '') ~ '^\d{4}$' then ' ' || v_year || ' 賽季' else '' end,
        coalesce(v_inviter, '管理員') || ' 邀請你加入，點進去看規則並決定要不要加入', v_link, 'invite:' || new.id::text);
      return new;
    end if;

    if new.status is not distinct from old.status then return new; end if;
    if new.status = 'cancelled' then
      delete from public.notifications where manager_id = new.manager_id and dedupe_key = 'invite:' || new.id::text and read_at is null;
    elsif new.status in ('accepted', 'declined') then
      select coalesce(name, '某位玩家') into v_who from public.managers where manager_id = new.manager_id;
      for m in select manager_id from public.league_members
                where league_id = new.league_id and role in ('Commissioner', 'Co-Commissioner') and manager_id is distinct from new.manager_id loop
        perform public.notify_one(m.manager_id, new.league_id, 'league',
          v_lg || '：邀請' || case when new.status = 'accepted' then '已接受' else '被婉拒' end,
          coalesce(v_who, '某位玩家') || case when new.status = 'accepted' then ' 已加入聯盟' else ' 婉拒了邀請' end,
          '/league/' || new.league_id::text, 'invite-' || new.status || ':' || new.id::text || ':' || m.manager_id::text);
      end loop;
    end if;
  exception when others then null;
  end;
  return new;
end $$;

drop trigger if exists notify_invite on public.league_invites;
create trigger notify_invite after insert or update on public.league_invites
  for each row execute function public.trg_notify_invite();

-- ── 4. 封存時沿用前一年的系列 ─────────────────────────────────────────
create or replace function public.trg_archived_leagues_series()
returns trigger
language plpgsql
as $$
declare
  v uuid;
begin
  if new.series_id is null then
    -- 續開的聯盟：沿著 renewed_from 往前找，用最近一個已封存的前一年聯盟的系列；都還沒封存就用最早的那一個聯盟的編號
    with recursive chain as (
      select s.renewed_from as lid, 1 as depth from public.league_settings s where s.league_id = new.league_id and s.renewed_from is not null
      union all
      select s.renewed_from, c.depth + 1 from chain c join public.league_settings s on s.league_id = c.lid
       where s.renewed_from is not null and c.depth < 30
    )
    select coalesce(
             (select a.series_id from chain c join public.archived_leagues a on a.league_id = c.lid order by c.depth limit 1),
             (select c.lid from chain c order by c.depth desc limit 1))
      into v;
    new.series_id := coalesce(v, new.league_id);
  end if;
  return new;
end;
$$;
