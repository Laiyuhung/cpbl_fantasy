-- #503／#511 手動登錄選秀 P3：草稿、草稿內容與稽核三張資料表。可重複執行。
-- 設計：docs/design/offline-draft.md 2.3、2.4。函式在 20270180_offline_draft_functions.sql。
-- 還原：supabase/rollbacks/rollback_offline_draft_tables.sql（要先還原 20270180）
-- 前置：必須先套用 20270178_manual_draft_settings.sql。
--
--   league_offline_drafts          每個聯盟最多一列：state 'draft'（草稿）或 'submitted'（已送出）。
--                                   draft_id 每次「開始登錄」都是新的值；儲存、送出、放棄都要帶 draft_id 與 revision，兩者都相同才接受。
--   league_offline_draft_entries   草稿內容（哪一隊第幾位是哪位球員）；送出後保留供稽核。unique (league_id, player_id) 直接擋同聯盟重複球員。
--   league_offline_draft_audit     只增不改的稽核紀錄（start／save／submit／discard）；放棄草稿時不刪，所以 draft_id 不設外鍵。
--
-- 權限：三張表都開 RLS、不建任何 policy、revoke all from public／anon／authenticated，只給 service_role（與 manager_ratings 相同）。
--   所有寫入都經過 20270180 的 security definer 函式；網站讀取用 service_role。

do $$
begin
  if not exists (select 1 from public.schema_migrations where version = '20270178_manual_draft_settings') then
    raise exception '請先套用 20270178_manual_draft_settings.sql';
  end if;
end $$;

create table if not exists public.league_offline_drafts (
  draft_id uuid primary key default gen_random_uuid(),
  league_id uuid not null unique references public.league_settings (league_id) on delete cascade,
  state text not null check (state in ('draft', 'submitted')),
  rounds integer not null check (rounds > 0),
  revision integer not null default 1 check (revision > 0),
  started_by uuid not null,
  started_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz,
  submitted_by uuid,
  submitted_at timestamptz,
  check ((state = 'submitted') = (submitted_at is not null))
);

create table if not exists public.league_offline_draft_entries (
  draft_id uuid not null references public.league_offline_drafts (draft_id) on delete cascade,
  league_id uuid not null,
  manager_id uuid not null references public.managers (manager_id),
  slot integer not null check (slot >= 1),
  player_id uuid not null references public.player_list (player_id),
  primary key (draft_id, manager_id, slot),
  constraint league_offline_draft_entries_player_uniq unique (league_id, player_id)
);

create table if not exists public.league_offline_draft_audit (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.league_settings (league_id) on delete cascade,
  draft_id uuid not null,
  actor_id uuid,
  action text not null check (action in ('start', 'save', 'submit', 'discard', 'unlock_blocked')),
  revision integer,
  changes jsonb,
  created_at timestamptz not null default now()
);
create index if not exists league_offline_draft_audit_league_idx on public.league_offline_draft_audit (league_id, created_at);

alter table public.league_offline_drafts enable row level security;
alter table public.league_offline_draft_entries enable row level security;
alter table public.league_offline_draft_audit enable row level security;

revoke all on public.league_offline_drafts, public.league_offline_draft_entries, public.league_offline_draft_audit from public, anon, authenticated;
grant select, insert, update, delete on public.league_offline_drafts, public.league_offline_draft_entries, public.league_offline_draft_audit to service_role;

comment on table public.league_offline_drafts is '手動登錄選秀的草稿（每聯盟最多一列；#503）';
comment on table public.league_offline_draft_entries is '手動登錄選秀的草稿內容（#503）';
comment on table public.league_offline_draft_audit is '手動登錄選秀的稽核紀錄，只增不改（#503）';

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270179_offline_draft_tables') on conflict do nothing;
