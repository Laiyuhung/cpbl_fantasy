-- 還原意見反映（會刪除所有反映與回覆內容！）
drop trigger if exists notify_feedback_reply on public.feedback_tickets;
drop trigger if exists notify_feedback_new on public.feedback_tickets;
drop trigger if exists feedback_daily_limit on public.feedback_tickets;
drop function if exists public.trg_notify_feedback_reply();
drop function if exists public.trg_notify_feedback_new();
drop function if exists public.trg_feedback_daily_limit();
drop table if exists public.feedback_tickets;
