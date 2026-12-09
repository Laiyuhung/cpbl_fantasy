-- 徹底拔除聊天功能：刪除空的 league_chat 資料表（2026-12-10 檢查：0 筆資料、沒有任何函式／檢視表引用）。
-- 網站端的聊天元件（LeagueChat.js）與 /api/league-chat 都已移除。
-- 還原：rollback_drop_league_chat.sql（只能還原資料表結構，資料本來就是空的）
drop table if exists public.league_chat;
