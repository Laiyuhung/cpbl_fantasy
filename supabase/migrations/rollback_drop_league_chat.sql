-- 還原 20261229_drop_league_chat.sql：重建空的 league_chat 資料表（結構與刪除前相同）。
create table if not exists public.league_chat (
  id           serial primary key,
  league_id    uuid not null,
  manager_id   uuid not null,
  message      text not null,
  message_type varchar(20) default 'chat',
  created_at   timestamptz default now(),
  constraint fk_chat_league  foreign key (league_id)  references public.league_settings(league_id),
  constraint fk_chat_manager foreign key (manager_id) references public.managers(manager_id)
);
create index if not exists idx_league_chat_league_id   on public.league_chat (league_id);
create index if not exists idx_league_chat_created_at  on public.league_chat (league_id, created_at desc);
alter table public.league_chat enable row level security;
