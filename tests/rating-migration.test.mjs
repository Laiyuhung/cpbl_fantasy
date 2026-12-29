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
const apply = read('supabase/migrations/20270169_rating_apply_replay.sql')
const skillCols = read('supabase/migrations/20270170_rating_history_skill_columns.sql')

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

test('授權只能給 service_role：任何 grant 語句都不能出現 anon／authenticated／public（結尾錨定，避免 "to service_role, authenticated" 抵銷前面的 revoke）', () => {
  for (const [name, sql] of Object.entries({ tables, inherit, schedule, apply, skillCols })) {
    assert.doesNotMatch(sql, /grant[^;]*\bto\b[^;]*\b(anon|authenticated|public)\b/i, name)
    for (const stmt of sql.match(/^\s*grant\b[^;]*;/gim) || []) {
      assert.match(stmt, /\bto service_role;\s*$/i, `${name}：${stmt.trim()}`)
    }
  }
  // 反向確認這條規則真的抓得到：加一個授權給 authenticated 的語句就會被擋下
  const bad = tables.replace('to service_role;', 'to service_role, authenticated;')
  assert.match(bad, /grant[^;]*\bto\b[^;]*\b(anon|authenticated|public)\b/i)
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

test('整批重寫函式 rating_apply_replay：同一交易內刪除＋寫回＋更新＋移除；advisory lock 與讀取指紋；SECURITY DEFINER、只有 service_role 能執行', () => {
  assert.match(apply, /create or replace function public\.rating_apply_replay\(\s+p_expected_count bigint,\s+p_expected_max_id bigint,\s+p_from_date date,\s+p_history jsonb,\s+p_upsert jsonb,\s+p_remove jsonb\s+\) returns jsonb\s+language plpgsql\s+security definer\s+set search_path = public, pg_temp/)
  assert.match(apply, /pg_try_advisory_xact_lock\(hashtext\('rating-settle'\)::bigint\)/)
  assert.match(apply, /return jsonb_build_object\('status', 'busy'\)/)
  assert.match(apply, /select count\(\*\), coalesce\(max\(id\), 0\) into v_count, v_max from public\.manager_rating_history/)
  assert.match(apply, /if v_count <> p_expected_count or v_max <> p_expected_max_id then\s+return jsonb_build_object\('status', 'stale'\)/)
  assert.match(apply, /delete from public\.manager_rating_history where batch_date >= p_from_date/)
  assert.match(apply, /insert into public\.manager_rating_history \(/)
  assert.match(apply, /insert into public\.manager_ratings \(manager_id, rating, games, last_batch_date, updated_at\)[\s\S]*on conflict \(manager_id\) do update/)
  assert.match(apply, /delete from public\.manager_ratings\s+where manager_id in/)
  // 鎖要在任何讀寫之前
  assert.ok(apply.indexOf('pg_try_advisory_xact_lock') < apply.indexOf('delete from public.manager_rating_history'))
  assert.ok(apply.indexOf("'stale'") < apply.indexOf('delete from public.manager_rating_history'))
  assert.match(apply, /revoke all on function public\.rating_apply_replay\(bigint, bigint, date, jsonb, jsonb, jsonb\) from public, anon, authenticated/)
  assert.match(apply, /grant execute on function public\.rating_apply_replay\(bigint, bigint, date, jsonb, jsonb, jsonb\) to service_role/)
  assert.match(apply, /insert into public\.schema_migrations \(version\) values \('20270169_rating_apply_replay'\) on conflict do nothing/)
  assert.doesNotMatch(apply, /power\(|\^\s*\(/i, '沒有 Elo 數學')
})

test('排程入口函式與續聯盟觸發器函式：EXECUTE 只留給擁有者（與 purge_unverified_accounts 一致），service_role 也收回', () => {
  assert.match(apply, /revoke all on function public\.rating_settle_tick\(\) from service_role/)
  assert.match(apply, /revoke all on function public\.trg_test_league_inherit_renewal\(\) from service_role/)
})

test('公式只有 src/lib/shared/rating.js 一份：SQL 與結算服務／repo／route 都沒有 Elo 的數學', () => {
  for (const sql of [tables, inherit, schedule, apply, skillCols]) {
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
  const d = read('supabase/rollbacks/rollback_rating_apply_replay.sql')
  assert.match(d, /drop function if exists public\.rating_apply_replay\(bigint, bigint, date, jsonb, jsonb, jsonb\)/)
  assert.match(d, /grant execute on function public\.rating_settle_tick\(\) to service_role/)
  assert.match(d, /grant execute on function public\.trg_test_league_inherit_renewal\(\) to service_role/)
  assert.match(d, /delete from public\.schema_migrations where version = '20270169_rating_apply_replay'/)
  assert.match(d, /notify pgrst, 'reload schema';/)
})

test('總開關 rating_enabled 預設關閉；排程與函式有登記在文件與排程健康頁', async () => {
  const flags = read('src/lib/server/systemFlags.js')
  assert.match(flags, /rating: \{ key: 'rating_enabled', default: false \}/)
  const fn = read('supabase/FUNCTIONS.md')
  assert.match(fn, /\| `rating_settle_tick` \|/)
  assert.match(fn, /\| `trg_test_league_inherit_renewal` \|/)
  assert.match(fn, /\| `rating_apply_replay` \|/)
  assert.match(fn, /\| rating-settle \| `10 17 \* \* \*` \|/)
  const { cronJobInfo } = await import('../src/lib/shared/cronJobInfo.js')
  const info = cronJobInfo('rating-settle')
  assert.ok(info?.title && info.what && info.ifFails && info.when, 'rating-settle 要有完整說明')
})

test('20270170（#484 PR 4b-2）：歷史表加 lsi_multiplier、anchor_pull 兩欄（預設 1／0、不可為 null）；rating_apply_replay 帶這兩欄、舊呼叫端省略時用預設；權限與 20270169 相同', () => {
  assert.match(skillCols, /add column if not exists lsi_multiplier double precision not null default 1/)
  assert.match(skillCols, /add column if not exists anchor_pull double precision not null default 0/)
  // 函式：參數與回傳不變，p_history 的每個元素多兩個可省略的欄位（省略時 1／0）
  assert.match(skillCols, /create or replace function public\.rating_apply_replay\(\s+p_expected_count bigint,\s+p_expected_max_id bigint,\s+p_from_date date,\s+p_history jsonb,\s+p_upsert jsonb,\s+p_remove jsonb\s+\) returns jsonb\s+language plpgsql\s+security definer\s+set search_path = public, pg_temp/)
  assert.match(skillCols, /fingerprint text, lsi_multiplier double precision, anchor_pull double precision\s+\)/)
  assert.match(skillCols, /coalesce\(x\.lsi_multiplier, 1\), coalesce\(x\.anchor_pull, 0\)/)
  assert.match(skillCols, /fingerprint, lsi_multiplier, anchor_pull\s+\)/)
  // 保護沒有被改弱：鎖、讀取指紋比對都在任何讀寫之前
  assert.match(skillCols, /pg_try_advisory_xact_lock\(hashtext\('rating-settle'\)::bigint\)/)
  assert.match(skillCols, /if v_count <> p_expected_count or v_max <> p_expected_max_id then\s+return jsonb_build_object\('status', 'stale'\)/)
  assert.ok(skillCols.indexOf('pg_try_advisory_xact_lock') < skillCols.indexOf('delete from public.manager_rating_history'))
  assert.ok(skillCols.indexOf("'stale'") < skillCols.indexOf('delete from public.manager_rating_history'))
  assert.match(skillCols, /revoke all on function public\.rating_apply_replay\(bigint, bigint, date, jsonb, jsonb, jsonb\) from public, anon, authenticated/)
  assert.match(skillCols, /grant execute on function public\.rating_apply_replay\(bigint, bigint, date, jsonb, jsonb, jsonb\) to service_role/)
  assert.match(skillCols, /notify pgrst, 'reload schema';/)
  assert.match(skillCols, /insert into public\.schema_migrations \(version\) values \('20270170_rating_history_skill_columns'\) on conflict do nothing/)
  // 不能再收回 service_role 對 rating_apply_replay 的權限，也不能動 20270169 已經收回的兩個函式
  assert.doesNotMatch(skillCols, /revoke[^;]*rating_apply_replay[^;]*from[^;]*service_role/i)
})

test('20270170 的 rollback：先把函式還原成 20270169（不帶兩欄）、再刪欄位（順序不能反）；取消登記並重新載入 schema', () => {
  const r = read('supabase/rollbacks/rollback_rating_history_skill_columns.sql')
  assert.match(r, /create or replace function public\.rating_apply_replay\(/)
  assert.doesNotMatch(r.slice(r.indexOf('create or replace function'), r.indexOf('alter table')), /lsi_multiplier|anchor_pull/, '還原的函式不能再碰兩個欄位')
  assert.ok(r.indexOf('create or replace function') < r.indexOf('drop column if exists lsi_multiplier'), '先還原函式、再刪欄位')
  assert.match(r, /drop column if exists lsi_multiplier,\s+drop column if exists anchor_pull/)
  assert.match(r, /delete from public\.schema_migrations where version = '20270170_rating_history_skill_columns'/)
  assert.match(r, /notify pgrst, 'reload schema';/)
  assert.match(r, /grant execute on function public\.rating_apply_replay\(bigint, bigint, date, jsonb, jsonb, jsonb\) to service_role/)
  // 還原的函式本體與 20270169 完全相同
  const body = (sql) => sql.slice(sql.indexOf('create or replace function public.rating_apply_replay('), sql.indexOf('revoke all on function public.rating_apply_replay')).trim()
  assert.equal(body(r), body(apply))
  // 函式註解也要還原成 20270169 的版本（#501：20270170 把它改成提到 PR 4b，還原後不該再出現）
  const commentOf = (sql) => sql.match(/comment on function public\.rating_apply_replay\([^)]*\) is '[^']*';/)?.[0]
  assert.ok(commentOf(apply), '20270169 有函式註解')
  assert.equal(commentOf(r), commentOf(apply))
  assert.doesNotMatch(commentOf(r), /PR 4b|lsi_multiplier|anchor_pull/)
  assert.ok(r.indexOf(commentOf(r)) < r.indexOf('drop column if exists lsi_multiplier'), '註解在刪欄位之前還原')
})

test('結算服務與 repo 讀寫新欄位、實力分資料；實力分的資料讀取只有在開關開啟且有可結算對戰時才發生（讀取欄位來自標準類別，不另寫一份）', () => {
  const repo = read('src/lib/server/domains/rating/repo.js')
  assert.match(repo, /fingerprint, lsi_multiplier, anchor_pull'/)
  assert.match(repo, /from\('v_weekly_manager_stats'\)/)
  assert.match(repo, /WEEKLY_STAT_COLUMNS/)
  assert.match(repo, /\.order\('week_start'[\s\S]*\.order\('league_id'[\s\S]*\.order\('manager_id'/)
  const svc = read('src/lib/server/domains/rating/service.js')
  assert.match(svc, /lsi_multiplier: r\.lsiMultiplier \?\? 1, anchor_pull: r\.anchorPull \?\? 0/)
  assert.match(svc, /lsiMultiplier: r\.lsi_multiplier \?\? 1, anchorPull: r\.anchor_pull \?\? 0/)
  assert.match(svc, /if \(settleable\.length > 0\) \{[\s\S]*repo\.listWeeklyStats\(seasonStart\)[\s\S]*repo\.listLeagueMembers\(\)/)
  const fn = read('supabase/FUNCTIONS.md')
  assert.match(fn, /lsi_multiplier/)
})
