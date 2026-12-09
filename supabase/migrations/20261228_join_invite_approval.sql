-- 邀請碼＋公開加入審核
--   1. league_settings.public_join_requires_approval：公開加入（從公開聯盟頁加入）要不要經過聯盟管理員審核，'Yes'／'No'，預設 'No'（舊聯盟行為不變）。
--      用邀請連結加入的人不受影響（不需要審核）。
--   2. league_join_requests：公開加入需要審核時，申請會先存在這裡（pending），管理員／共同管理員核准後才寫入 league_members。
--      同一個人在同一個聯盟同時只能有一筆 pending。表開 RLS 且沒有任何政策（公開金鑰讀寫不到，網站只用 service role）。
--   · 邀請碼本身（每天依台灣日期自動換）不存資料庫，由伺服器用密鑰＋聯盟＋日期算出，所以不需要任何資料表。
-- 可重複執行。還原：rollback_join_invite_approval.sql

alter table public.league_settings
  add column if not exists public_join_requires_approval text not null default 'No';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'league_settings_public_join_approval_check') then
    alter table public.league_settings
      add constraint league_settings_public_join_approval_check check (public_join_requires_approval in ('Yes', 'No'));
  end if;
end $$;

create table if not exists public.league_join_requests (
  id          uuid primary key default gen_random_uuid(),
  league_id   uuid not null references public.league_settings(league_id) on delete cascade,
  manager_id  uuid not null references public.managers(manager_id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  decided_by  uuid references public.managers(manager_id) on delete set null
);
create unique index if not exists league_join_requests_one_pending
  on public.league_join_requests (league_id, manager_id) where status = 'pending';
create index if not exists league_join_requests_league_status
  on public.league_join_requests (league_id, status);
alter table public.league_join_requests enable row level security;
