-- #175：移轉隊伍要「被加入的人」同意。
--
-- 舊做法：聯盟管理員輸入對方的使用者 ID，按下確認就直接把隊伍交給對方，對方完全不知情。
-- 新做法：管理員送出「接手隊伍請求」，對方登入後在 /transfer/<請求編號> 按「接受」，移轉才會發生；按「婉拒」就結束。
--   · 一個成員（原隊伍）同時只能有一筆等待中的請求；管理員重新送出時，舊的那筆改成「已取消」（由應用程式處理）。
--   · 請求 7 天後過期。
--   · 接受時，在同一個交易內：鎖住請求 → 確認還在等待、沒過期、接受的人就是請求的對象 → 呼叫 transfer_league_manager → 標記結果。
--     移轉失敗（例如原成員已經離開、新玩家已經加入）時請求改成 failed，並記下原因，管理員看得到。
--   · 季中也能用（不經過邀請／加入申請，所以不受「選秀後不能邀請」的限制）。
--   · 網站管理員協助時可以直接移轉，不經過這張表（權限在應用程式檢查）。
--
-- 只新增資料表與函式；可重複執行。不改 transfer_league_manager。
-- 執行方式：在 Supabase SQL Editor 執行這個檔案。

create table if not exists public.league_transfer_requests (
  id              uuid primary key default gen_random_uuid(),
  league_id       uuid not null references public.league_settings(league_id) on delete cascade,
  old_manager_id  uuid not null references public.managers(manager_id) on delete cascade,
  new_manager_id  uuid not null references public.managers(manager_id) on delete cascade,
  requested_by    uuid references public.managers(manager_id) on delete set null,
  status          text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired', 'failed')),
  failure_reason  text,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '7 days',
  responded_at    timestamptz
);
-- 同一支隊伍同時只能有一筆等待中的請求；同一位新玩家在同一個聯盟也只能有一筆
create unique index if not exists league_transfer_requests_one_pending_team on public.league_transfer_requests (league_id, old_manager_id) where status = 'pending';
create unique index if not exists league_transfer_requests_one_pending_target on public.league_transfer_requests (league_id, new_manager_id) where status = 'pending';
create index if not exists league_transfer_requests_target_status on public.league_transfer_requests (new_manager_id, status);
alter table public.league_transfer_requests enable row level security;
revoke all on public.league_transfer_requests from anon, authenticated;
grant all on public.league_transfer_requests to service_role;

-- 接受一筆請求。p_manager_id：按下接受的人（必須是請求的對象）。
-- 回傳 jsonb：成功 { ok: true, league_id, updated_tables }；失敗 { ok: false, status, error, request_status? }。
create or replace function public.accept_league_transfer_request(p_request_id uuid, p_manager_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req league_transfer_requests%rowtype;
  v_res jsonb;
begin
  select * into v_req from league_transfer_requests where id = p_request_id for update;
  if not found or v_req.new_manager_id is distinct from p_manager_id then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這個移轉請求');
  end if;
  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這個移轉請求已經處理過了', 'request_status', v_req.status);
  end if;
  if v_req.expires_at <= now() then
    update league_transfer_requests set status = 'expired', responded_at = now() where id = p_request_id;
    return jsonb_build_object('ok', false, 'status', 410, 'error', '這個移轉請求已經過期，請聯盟管理員重新送出', 'request_status', 'expired');
  end if;

  v_res := public.transfer_league_manager(v_req.league_id, v_req.old_manager_id, v_req.new_manager_id);

  if coalesce((v_res ->> 'ok')::boolean, false) then
    update league_transfer_requests set status = 'accepted', responded_at = now() where id = p_request_id;
    return v_res || jsonb_build_object('league_id', v_req.league_id);
  end if;

  -- 移轉的檢查沒過（transfer_league_manager 回 ok:false 時沒有寫入任何資料）：這筆請求已經無法完成
  update league_transfer_requests
     set status = 'failed', responded_at = now(), failure_reason = left(coalesce(v_res ->> 'error', '移轉失敗'), 500)
   where id = p_request_id;
  return v_res || jsonb_build_object('request_status', 'failed');
end;
$$;

revoke all on function public.accept_league_transfer_request(uuid, uuid) from public, anon, authenticated;
grant execute on function public.accept_league_transfer_request(uuid, uuid) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270155_league_transfer_requests') on conflict do nothing;
