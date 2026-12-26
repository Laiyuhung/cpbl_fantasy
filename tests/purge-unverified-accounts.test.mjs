import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// #417：每日清掉「未驗證 email 超過 30 天、沒有任何關聯」的帳號。
// 函式本體在資料庫（plpgsql），repo 的測試沒有資料庫可跑；這裡固定 migration 的關鍵保護條件，避免日後被改弱。
// 實際行為已用唯讀連線對正式庫逐項驗證（PR 描述有數字）。
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const sql = read('supabase/migrations/20270162_purge_unverified_accounts.sql')

test('只刪未驗證、超過天數、最近沒重寄驗證信的帳號，刪除時再確認一次未驗證', () => {
  assert.match(sql, /not m\.email_verified and m\.created_at < \$1 and coalesce\(m\.last_verification_email_sent_at, m\.created_at\) < \$1/)
  assert.match(sql, /delete from public\.managers where manager_id = any \(v_ids\) and not email_verified/)
})

test('有任何參照資料就不刪：外鍵由資料庫目錄動態列出，只有 notifications／notification_prefs 例外，多欄外鍵直接中止', () => {
  assert.match(sql, /from pg_constraint c/)
  assert.match(sql, /c\.confrelid = 'public\.managers'::regclass/)
  assert.match(sql, /not exists \(select 1 from %s x where x\.%I = m\.manager_id\)/)
  const excluded = /c\.conrelid not in \(([^)]*)\)/.exec(sql)?.[1]
  assert.deepEqual(excluded.match(/'public\.(\w+)'/g).sort(), ["'public.notification_prefs'", "'public.notifications'"])
  assert.match(sql, /array_length\(c\.conkey, 1\) <> 1/)
  assert.match(sql, /raise exception '有多欄位外鍵參照 managers/)
  for (const t of ['announcements', 'draft_reschedule_slots', 'archived_league_standings', 'archived_season_rankings', 'archived_weekly_manager_stats', 'standings_rank_legacy']) {
    assert.ok(sql.includes(`'${t}'`), `沒有外鍵但有 manager_id 的表 ${t} 也要檢查`)
  }
})

test('安全欄杆：天數不得小於 7、每次筆數有上限、可 dry-run、結果寫進 cron_business_runs、失敗記成 ok=false', () => {
  assert.match(sql, /p_days is null or p_days < 7/)
  assert.match(sql, /least\(greatest\(coalesce\(p_limit, 500\), 1\), 1000\)/)
  assert.match(sql, /if coalesce\(p_dry_run, false\) then\s+return v_result \|\| jsonb_build_object\('would_delete'/)
  assert.match(sql, /insert into public\.cron_business_runs \(jobname, ok, error, detail\)\s+values \('purge-unverified-accounts', true/)
  assert.match(sql, /values \('purge-unverified-accounts', false, left\(sqlerrm, 300\)\)/)
  assert.match(sql, /add column if not exists detail text/)
})

test('權限與排程：SECURITY DEFINER、固定 search_path、anon／authenticated 不能執行；每天一次、避開整點', () => {
  assert.match(sql, /security definer\s+set search_path = public, pg_temp/)
  assert.match(sql, /revoke all on function public\.purge_unverified_accounts\(int, boolean, int\) from public, anon, authenticated/)
  assert.doesNotMatch(sql, /grant execute on function public\.purge_unverified_accounts/)
  assert.match(sql, /cron\.schedule\('purge-unverified-accounts', '55 19 \* \* \*', 'select public\.purge_unverified_accounts\(\);'\)/)
  assert.match(sql, /perform cron\.unschedule\('purge-unverified-accounts'\)/, '可重複執行')
  assert.match(sql, /insert into public\.schema_migrations \(version\) values \('20270162_purge_unverified_accounts'\) on conflict do nothing/)
})

test('rollback 檔：取消排程、刪函式、拿掉 detail 欄、取消登記', () => {
  const rb = read('supabase/rollbacks/rollback_purge_unverified_accounts.sql')
  assert.match(rb, /perform cron\.unschedule\('purge-unverified-accounts'\)/)
  assert.match(rb, /drop function if exists public\.purge_unverified_accounts\(int, boolean, int\)/)
  assert.match(rb, /drop column if exists detail/)
  assert.match(rb, /delete from public\.schema_migrations where version = '20270162_purge_unverified_accounts'/)
})

test('文件：FUNCTIONS.md 有這支函式與排程；排程說明有登記（cron-health 測試也會檢查）', async () => {
  const fn = read('supabase/FUNCTIONS.md')
  assert.match(fn, /\| `purge_unverified_accounts` \|/)
  assert.match(fn, /\| purge-unverified-accounts \| `55 19 \* \* \*` \|/)
  const { cronJobInfo } = await import('../src/lib/shared/cronJobInfo.js')
  const info = cronJobInfo('purge-unverified-accounts')
  assert.ok(info && info.what && info.ifFails && info.when === '每天 03:55')
})

test('註冊流程不受影響：信箱已存在才寄「帳號已存在」；帳號被刪後同信箱走一般註冊（insert）', () => {
  const route = read('src/app/api/register/route.js')
  assert.match(route, /\.ilike\('email_address'/)
  assert.match(route, /\.insert\(\[/)
  assert.match(route, /error\.code === '23505'/, '唯一索引仍會擋住同信箱同時註冊')
})
