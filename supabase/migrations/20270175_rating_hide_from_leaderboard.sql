-- #484（PR 7）：玩家可以選擇「不在全站積分排行顯示我」。可重複執行；不動任何既有資料。
-- 還原：supabase/rollbacks/rollback_rating_hide_from_leaderboard.sql
--
-- managers.hide_from_leaderboard boolean not null default false
--   · false（預設，所有現有帳號）：照常出現在全站積分排行。
--   · true：不出現在榜單列表；但自己看得到自己的名次與前 N%，名次與「前 N%」仍以所有上榜玩家（含隱藏者）計算。
--   · 只影響「全站積分排行」的列表；聯盟內的積分排行（同一聯盟的成員本來就彼此看得到）、積分結算本身都不受影響。
--
-- 為什麼放在 managers，不放在 manager_ratings：manager_ratings 是「可由對戰整批重放出來的衍生資料」（每天的結算會比對、重寫、
--   移除不存在的玩家），使用者的偏好不能放在會被重寫的表裡；managers 是帳號本身的資料，與 onboarding_seen_at（20270164）同一類。
-- 權限與 RLS：沿用 managers 既有的設定（RLS 已開啟、只有 service_role 能讀寫；anon／authenticated 不能直接改任何人的列）。
--   這支 migration 不改任何授權；網站只透過後端（登入 session 取得的玩家 id）讀寫自己的那一列：GET／PATCH /api/user/rating-privacy。
-- 不另建索引：managers 只有約一千多列，「where hide_from_leaderboard」的循序掃描是微秒等級（而且只有排行 API 會讀，每分鐘一次以內）。
-- 部署順序（先部署網站或先套用這支都安全）：
--   · 先部署網站：排行 API 讀不到欄位時，把「沒有人隱藏」當成預設並只在 log 記一次；隱藏開關顯示「功能尚未啟用」，寫入回 503。
--   · 先套用 migration：舊版網站完全不讀這個欄位，不受影響。

alter table public.managers add column if not exists hide_from_leaderboard boolean not null default false;

comment on column public.managers.hide_from_leaderboard is '玩家選擇不在全站積分排行顯示（#484 PR 7）；true 時不出現在榜單列表，但自己看得到自己的名次';

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270175_rating_hide_from_leaderboard') on conflict do nothing;
