-- #211：managers.email_address 加「不分大小寫」的唯一索引。
--
-- 之前「一個信箱只能有一個帳號」只靠應用程式「先查再寫」，兩個請求同時送出就能產生兩個相同信箱的帳號。
-- 約束放在資料庫；應用層的檢查只負責給友善訊息（註冊遇到 23505 回與「已註冊」相同的 201，換信箱回 409）。
--
-- ⚠️ 套用前不能有重複：已有不分大小寫相同的信箱時，這支會中止並列出重複的信箱（不會改動任何資料）。
--    先用下面這段查：
--      select lower(email_address) as email, count(*) from public.managers group by 1 having count(*) > 1;
--    處理方式由你決定（刪除沒有資料的重複帳號，或請對方換信箱）；處理完再套用。
-- 可重複執行。還原請用 supabase/rollbacks/rollback_managers_email_unique.sql。

do $$
declare
  dup text;
begin
  select string_agg(email || '（' || n || ' 筆）', '、') into dup
  from (
    select lower(email_address) as email, count(*) as n
    from public.managers
    group by 1
    having count(*) > 1
  ) d;
  if dup is not null then
    raise exception 'managers 仍有不分大小寫重複的信箱，請先處理再套用：%', dup;
  end if;
end $$;

-- 資料表很小，直接建（不用 concurrently，才能和下面的登記放在同一次執行）
create unique index if not exists managers_email_lower_uniq
  on public.managers (lower(email_address));

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270131_managers_email_unique') on conflict do nothing;
