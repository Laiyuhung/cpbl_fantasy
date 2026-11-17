-- 「建立聯盟額度」改用帳本（ledger）記錄。
--
-- 舊做法：額度 = portaly_payments 裡「還沒 verified_at」的付款筆數，用掉就把 verified_at 填起來。
--   問題：看不出誰、什麼時候、用在哪個聯盟；建立失敗時額度就白白消失；沒辦法手動補發或退回。
-- 新做法：每次增減都新增一列（+1 購買／補發／退回，-1 建立聯盟）；餘額 = 該玩家所有列的加總。
--
-- 只新增東西，不改動、不刪除任何既有資料表。可重複執行。

create table if not exists public.league_quota_ledger (
  id          uuid primary key default gen_random_uuid(),
  manager_id  uuid not null references public.managers(manager_id) on delete cascade,
  delta       integer not null check (delta <> 0),
  reason      text not null check (reason in ('purchase', 'create_league', 'refund', 'admin_adjust')),
  payment_id  uuid references public.portaly_payments(id) on delete set null,  -- 購買來源的付款紀錄
  league_id   uuid,                                                           -- 建立聯盟時綁定的聯盟（可為空）
  refund_of   uuid references public.league_quota_ledger(id) on delete set null, -- 退回的是哪一筆扣款
  note        text,
  created_at  timestamptz not null default now()
);

comment on table public.league_quota_ledger is '建立聯盟額度帳本：每次增減一列，餘額 = delta 加總';

-- 同一筆付款、同一種原因只能入帳一次（讓同步可以安全地重複執行）
create unique index if not exists league_quota_ledger_payment_reason_uidx
  on public.league_quota_ledger (payment_id, reason) where payment_id is not null;
-- 同一筆扣款只能退回一次
create unique index if not exists league_quota_ledger_refund_of_uidx
  on public.league_quota_ledger (refund_of) where refund_of is not null;
create index if not exists league_quota_ledger_manager_idx
  on public.league_quota_ledger (manager_id, created_at desc);

-- 只有後端（service role）能讀寫；anon／登入者的金鑰完全碰不到，避免有人自己發額度
alter table public.league_quota_ledger enable row level security;
revoke all on public.league_quota_ledger from anon, authenticated;

create or replace view public.league_quota_balance as
  select manager_id, sum(delta)::integer as balance
  from public.league_quota_ledger
  group by manager_id;
revoke all on public.league_quota_balance from anon, authenticated;

-- 把某位玩家 email 對應的「新增聯盟額度」付款入帳（只補還沒入帳的，可重複呼叫）
create or replace function public.sync_league_quota(p_manager_id uuid)
returns integer
language plpgsql
as $$
declare
  v_email text;
  v_added integer := 0;
begin
  select lower(btrim(email_address)) into v_email from public.managers where manager_id = p_manager_id;
  if v_email is null or v_email = '' then
    return 0;
  end if;

  insert into public.league_quota_ledger (manager_id, delta, reason, payment_id, note, created_at)
  select p_manager_id, 1, 'purchase', pp.id, '購買「新增聯盟額度」（訂單 ' || coalesce(pp.order_id, pp.id::text) || '）', coalesce(pp.created_at, now())
  from public.portaly_payments pp
  join public.protaly_product_id_match m
    on m.protaly_product_id = pp.product_id and m.product_name = '新增聯盟額度'
  where lower(btrim(pp.buyer_email)) = v_email
  on conflict (payment_id, reason) where payment_id is not null do nothing;

  get diagnostics v_added = row_count;
  return v_added;
end;
$$;

-- 原子地扣一點額度；餘額不足回傳 null，成功回傳這筆扣款的 id（之後可綁定聯盟或退回）
create or replace function public.consume_league_quota(p_manager_id uuid)
returns uuid
language plpgsql
as $$
declare
  v_balance integer;
  v_id uuid;
begin
  -- 同一位玩家同時送出兩次時，排隊處理，不會重複扣或超扣
  perform pg_advisory_xact_lock(hashtextextended('league_quota:' || p_manager_id::text, 0));
  perform public.sync_league_quota(p_manager_id);

  select coalesce(sum(delta), 0) into v_balance from public.league_quota_ledger where manager_id = p_manager_id;
  if v_balance <= 0 then
    return null;
  end if;

  insert into public.league_quota_ledger (manager_id, delta, reason, note)
  values (p_manager_id, -1, 'create_league', '建立聯盟')
  returning id into v_id;
  return v_id;
end;
$$;

-- 退回一筆扣款（建立聯盟失敗時用）；已退回過就不會重複退
create or replace function public.refund_league_quota(p_ledger_id uuid, p_note text default null)
returns boolean
language plpgsql
as $$
declare
  v_manager uuid;
  v_inserted integer;
begin
  select manager_id into v_manager
  from public.league_quota_ledger
  where id = p_ledger_id and delta < 0 and reason = 'create_league';
  if v_manager is null then
    return false;
  end if;

  insert into public.league_quota_ledger (manager_id, delta, reason, refund_of, note)
  values (v_manager, 1, 'refund', p_ledger_id, coalesce(p_note, '建立聯盟失敗，退回額度'))
  on conflict (refund_of) where refund_of is not null do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted > 0;
end;
$$;

revoke all on function public.sync_league_quota(uuid), public.consume_league_quota(uuid), public.refund_league_quota(uuid, text)
  from public, anon, authenticated;
grant execute on function public.sync_league_quota(uuid), public.consume_league_quota(uuid), public.refund_league_quota(uuid, text)
  to service_role;

-- ── 一次性匯入舊資料 ─────────────────────────────────────────────
-- 1) 把既有的「新增聯盟額度」付款全部入帳（+1）
do $$
declare r record;
begin
  for r in select manager_id from public.managers where email_address is not null loop
    perform public.sync_league_quota(r.manager_id);
  end loop;
end $$;

-- 2) 舊制已經用掉的（verified_at 有值）補上對應的扣款（-1），餘額才會和舊算法一致
insert into public.league_quota_ledger (manager_id, delta, reason, payment_id, note, created_at)
select l.manager_id, -1, 'create_league', l.payment_id, '舊制已使用（匯入）', coalesce(pp.verified_at, now())
from public.league_quota_ledger l
join public.portaly_payments pp on pp.id = l.payment_id
where l.reason = 'purchase' and pp.verified_at is not null
on conflict (payment_id, reason) where payment_id is not null do nothing;
