-- #122：記錄「哪些 migration 已經在這個資料庫執行過」。
--
-- 以前 migration 是手動貼到 SQL Editor 執行，沒有任何紀錄，只能靠 CHECKLIST.md 與記憶。
-- 新增 schema_migrations 表：version = 檔名（不含 .sql），每份新的 migration 最後一行會自己登記。
-- 這份只新增資料表；可重複執行。已經套用過的舊 migration 可用 supabase/baseline/seed_schema_migrations.sql 一次補登記。
-- 只有伺服器（service_role）能讀寫；anon／一般登入者看不到。

create table if not exists public.schema_migrations (
  version     text primary key,
  applied_at  timestamptz not null default now(),
  note        text
);

alter table public.schema_migrations enable row level security;
revoke all on public.schema_migrations from public, anon, authenticated;
grant select, insert on public.schema_migrations to service_role;

comment on table public.schema_migrations is '已執行的 migration 清單（version = 檔名，不含 .sql）';

insert into public.schema_migrations (version, note) values ('20270121_schema_migrations', '自己') on conflict do nothing;
