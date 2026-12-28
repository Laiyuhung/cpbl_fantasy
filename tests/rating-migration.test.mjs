import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// #484 PR 3：資料表、續聯盟觸發器、排程的 migration 與文件登記。函式本體在資料庫，repo 的測試沒有資料庫可跑；
// 這裡固定 migration 的關鍵保護條件，避免日後被改弱。實際行為已用本機 Postgres（PGlite）逐項驗證過（PR 描述有步驟），
// 正式庫套用後請依 PR 描述的唯讀查詢確認。
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const tables = read('supabase/migrations/20270166_rating_tables.sql')
const inherit = read('supabase/migrations/20270167_test_league_inherit_renewal.sql')
const schedule = read('supabase/migrations/20270168_rating_settle_schedule.sql')

test('資料表：manager_ratings 主鍵是玩家、起點 500；歷史表對 (matchup_id, manager_id) 唯一，結果只能是 win／tie／loss', () => {
  assert.match(tables, /create table if not exists public\.manager_ratings \(\s+manager_id uuid primary key references public\.managers\(manager_id\) on delete cascade,\s+rating double precision not null default 500/)
  assert.match(tables, /constraint manager_rating_history_matchup_manager_key unique \(matchup_id, manager_id\)/)
  assert.match(tables, /result text not null check \(result in \('win', 'tie', 'loss'\)\)/)
  assert.match(tables, /fingerprint text not null/)
  assert.match(tables, /batch_date date not null/)
  assert.match(tables, /create index if not exists manager_rating_history_batch on public\.manager_rating_history \(batch_date\)/)
})

test('資料表只有 service_role 能讀寫（RLS 開啟、anon／authenticated 全拒絕），而且可重複執行、只建表不寫資料', () => {
  for (const t of ['manager_ratings', 'manager_rating_history']) {
    assert.match(tables, new RegExp(`alter table public\\.${t} enable row level security`))
    assert.match(tables, new RegExp(`revoke all on public\\.${t} from public, anon, authenticated`))
    assert.match(tables, new RegExp(`grant select, insert, update, delete on public\\.${t} to service_role`))
  }
  assert.doesNotMatch(tables, /create policy/)
  assert.doesNotMatch(tables, /^\s*(insert into public\.manager_|update |delete from public\.manager_)/m)
  assert.match(tables, /insert into public\.schema_migrations \(version\) values \('20270166_rating_tables'\) on conflict do nothing/)
})

test('續聯盟觸發器：新增續聯盟時繼承測試標記；SECURITY DEFINER、固定 search_path；失敗不擋建立聯盟；可重複執行', () => {
  assert.match(inherit, /after insert on public\.league_settings\s+for each row\s+when \(new\.renewed_from is not null\)/)
  assert.match(inherit, /exists \(select 1 from public\.test_league t where t\.league_id = new\.renewed_from\)/)
  assert.match(inherit, /insert into public\.test_league \(league_id\) values \(new\.league_id\) on conflict \(league_id\) do nothing/)
  assert.match(inherit, /security definer\s+set search_path = public, pg_temp/)
  assert.match(inherit, /exception when others then\s+raise warning/)
  assert.match(inherit, /drop trigger if exists test_league_inherit_renewal on public\.league_settings/)
  assert.match(inherit, /revoke all on function public\.trg_test_league_inherit_renewal\(\) from public, anon, authenticated/)
})

test('排程：每天台灣 01:10、只呼叫網站（不在資料庫重複實作公式）、用 Vault 的網址與密鑰、可重複執行；不會自己打開總開關', () => {
  assert.match(schedule, /cron\.schedule\('rating-settle', '10 17 \* \* \*', 'select public\.rating_settle_tick\(\);'\)/)
  assert.match(schedule, /perform cron\.unschedule\('rating-settle'\)/)
  assert.match(schedule, /v_url \|\| '\/api\/cron\/rating-settle'/)
  assert.match(schedule, /name = 'cpbl_app_url'/)
  assert.match(schedule, /name = 'cpbl_cron_secret'/)
  assert.match(schedule, /security definer\s+set search_path = public, pg_temp/)
  assert.match(schedule, /revoke all on function public\.rating_settle_tick\(\) from public, anon, authenticated/)
  // 啟用語句只能出現在註解（--）裡，migration 本身不寫 system_settings
  const code = schedule.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
  assert.doesNotMatch(code, /system_settings/)
  assert.doesNotMatch(code, /rating_enabled/)
})

test('公式只有 src/lib/shared/rating.js 一份：SQL 與結算服務／repo／route 都沒有 Elo 的數學', () => {
  for (const sql of [tables, inherit, schedule]) {
    assert.doesNotMatch(sql, /power\(|\^\s*\(/i)
  }
  for (const f of ['src/lib/server/domains/rating/service.js', 'src/lib/server/domains/rating/repo.js', 'src/app/api/cron/rating-settle/route.js']) {
    const src = read(f)
    assert.doesNotMatch(src, /\*\*\s*\(|Math\.pow|Math\.exp/, f)
  }
  assert.match(read('src/lib/shared/ratingReplay.js'), /from '\.\/rating\.js'/)
})

test('rollback 檔：取消排程、刪函式與觸發器、刪資料表、取消登記', () => {
  const a = read('supabase/rollbacks/rollback_rating_tables.sql')
  assert.match(a, /drop table if exists public\.manager_rating_history/)
  assert.match(a, /drop table if exists public\.manager_ratings/)
  assert.match(a, /delete from public\.schema_migrations where version = '20270166_rating_tables'/)
  const b = read('supabase/rollbacks/rollback_test_league_inherit_renewal.sql')
  assert.match(b, /drop trigger if exists test_league_inherit_renewal on public\.league_settings/)
  assert.match(b, /drop function if exists public\.trg_test_league_inherit_renewal\(\)/)
  assert.match(b, /delete from public\.schema_migrations where version = '20270167_test_league_inherit_renewal'/)
  const c = read('supabase/rollbacks/rollback_rating_settle_schedule.sql')
  assert.match(c, /perform cron\.unschedule\('rating-settle'\)/)
  assert.match(c, /drop function if exists public\.rating_settle_tick\(\)/)
  assert.match(c, /delete from public\.schema_migrations where version = '20270168_rating_settle_schedule'/)
})

test('總開關 rating_enabled 預設關閉；排程與函式有登記在文件與排程健康頁', async () => {
  const flags = read('src/lib/server/systemFlags.js')
  assert.match(flags, /rating: \{ key: 'rating_enabled', default: false \}/)
  const fn = read('supabase/FUNCTIONS.md')
  assert.match(fn, /\| `rating_settle_tick` \|/)
  assert.match(fn, /\| `trg_test_league_inherit_renewal` \|/)
  assert.match(fn, /\| rating-settle \| `10 17 \* \* \*` \|/)
  const { cronJobInfo } = await import('../src/lib/shared/cronJobInfo.js')
  const info = cronJobInfo('rating-settle')
  assert.ok(info?.title && info.what && info.ifFails && info.when, 'rating-settle 要有完整說明')
})
