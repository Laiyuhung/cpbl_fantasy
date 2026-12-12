-- 球員表現通知：你持有的球員在比賽中「投手三振達 7 次」或「打者打出全壘打」→ 只通知持有他的那位經理。
--   · 新的通知種類 'highlight'（通知設定多一個「球員表現」開關，預設開）。
--   · 資料來源是即時同步抓進來的官網 box（cpbl_game_boxscores），不是手動登錄；由網站的即時同步（src/lib/highlightNotify.js）呼叫 notify_one。
--   · 同一場、同一位球員、同一種事件、同一位經理只推一次（dedupe_key）；一樣經過 notify_one（總開關、個別開關、靜音聯盟都會生效）。
-- 可重複執行。還原：rollback_highlight_notify.sql
alter table public.notification_prefs add column if not exists draft boolean not null default true;
alter table public.notification_prefs add column if not exists highlight boolean not null default true;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('trade', 'waiver', 'move', 'league', 'draft', 'highlight', 'system'));

create or replace function public.notify_pref_allows(p_manager uuid, p_league uuid, p_kind text)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce((
    select case p_kind when 'trade' then p.trade when 'waiver' then p.waiver when 'move' then p.move when 'league' then p.league when 'draft' then p.draft when 'highlight' then p.highlight else true end
           and not (p_league is not null and p_league = any(p.muted_league_ids))
    from public.notification_prefs p where p.manager_id = p_manager
  ), true);
$$;
