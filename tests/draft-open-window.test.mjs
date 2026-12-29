// #502（資料庫端）：選秀室改成「選秀前 30 分鐘」開放、聯盟狀態檢查改成每分鐘。
// 這裡用文字檢查鎖住：函式本體只差一行、舊定義可還原、排程名稱與表示法同步、畫面與教學文字同步。
// 行為（視窗邊界、冪等）另外用 PGlite 在本機實跑驗證（見 PR 描述），repo 的測試不連資料庫。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
const BASELINE = 'supabase/migrations/20261206_draft_roster_layout.sql' // 與 2026-12-29 正式庫 pg_get_functiondef 逐字相同
const MIGRATION = 'supabase/migrations/20270171_draft_room_open_30min.sql'
const ROLLBACK = 'supabase/rollbacks/rollback_draft_room_open_30min.sql'

const OLD_LINE = "    AND lset.live_draft_time - INTERVAL '1 hour' <= NOW()\n"
const NEW_LINE = "    AND lset.live_draft_time - INTERVAL '30 minutes' <= NOW()\n"

function lifecycleBody(file) {
  const text = read(file)
  const start = text.search(/CREATE OR REPLACE FUNCTION public\.update_league_lifecycle\(\)/i)
  assert.ok(start >= 0, `${file} 找不到 update_league_lifecycle 定義`)
  const m = /\$function\$([\s\S]*?)\$function\$/.exec(text.slice(start))
  assert.ok(m, `${file} 的函式本體格式不對`)
  return m[1]
}

test('新函式本體與正式庫定義只差「選秀開放視窗」那一行', () => {
  const base = lifecycleBody(BASELINE)
  assert.equal(base.split(OLD_LINE).length - 1, 1, '基準定義裡應該剛好有一處 1 hour 視窗')
  const expected = base.replace(OLD_LINE, NEW_LINE)
  assert.equal(lifecycleBody(MIGRATION), expected)
})

test('沒有動到「選秀後 30 分鐘內仍開放」的上界與「最後一手後 15 分鐘」的收尾門檻', () => {
  const body = lifecycleBody(MIGRATION)
  assert.match(body, /AND lset\.live_draft_time > NOW\(\) - INTERVAL '30 minutes'/)
  assert.match(body, /AND dp\.picked_at < \(NOW\(\) - INTERVAL '15 minutes'\)/)
  assert.doesNotMatch(body, /INTERVAL '1 hour'/)
})

test('rollback 的函式本體就是還原前的正式庫定義（視窗回到 1 小時）', () => {
  assert.equal(lifecycleBody(ROLLBACK), lifecycleBody(BASELINE))
  assert.match(lifecycleBody(ROLLBACK), /INTERVAL '1 hour' <= NOW\(\)/)
})

// 與 tests/cron-health.test.mjs 相同的做法：依檔名順序模擬 cron.schedule／cron.unschedule，得到目前有哪些排程。
function scheduledInSql() {
  const files = [
    ...fs.readdirSync('supabase/baseline').filter((f) => f.endsWith('.sql')).sort().map((f) => path.join('supabase/baseline', f)),
    ...fs.readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort().map((f) => path.join('supabase/migrations', f)),
  ]
  const current = new Map()
  for (const file of files) {
    const text = read(file).split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
    const events = []
    for (const m of text.matchAll(/cron\.schedule\(\s*'([^']+)'\s*,\s*'([^']+)'/g)) events.push({ at: m.index, name: m[1], expr: m[2] })
    for (const m of text.matchAll(/cron\.unschedule\(\s*'([^']+)'\s*\)/g)) events.push({ at: m.index, name: m[1], expr: null })
    events.sort((a, b) => a.at - b.at)
    for (const e of events) { if (e.expr) current.set(e.name, e.expr); else current.delete(e.name) }
  }
  return current
}

test('排程：舊名稱（每 15 分鐘）不再存在，新名稱每分鐘執行同一個函式', () => {
  const current = scheduledInSql()
  assert.equal(current.has('update-league-status-every-15-mins'), false)
  assert.equal(current.get('update-league-status-every-minute'), '* * * * *')
  const text = read(MIGRATION)
  assert.match(text, /perform cron\.schedule\('update-league-status-every-minute', '\* \* \* \* \*', 'select update_league_lifecycle\(\);'\)/)
})

test('排程 migration 可重複執行：舊的與新的排程存在時都先取消', () => {
  const text = read(MIGRATION)
  assert.match(text, /if exists \(select 1 from cron\.job where jobname = 'update-league-status-every-15-mins'\) then\s+perform cron\.unschedule\('update-league-status-every-15-mins'\);/)
  assert.match(text, /if exists \(select 1 from cron\.job where jobname = 'update-league-status-every-minute'\) then\s+perform cron\.unschedule\('update-league-status-every-minute'\);/)
  assert.match(text, /insert into public\.schema_migrations \(version\) values \('20270171_draft_room_open_30min'\) on conflict do nothing;/)
})

test('rollback：排程改回每 15 分鐘的舊名稱，新排程取消，登記刪除', () => {
  const text = read(ROLLBACK)
  assert.match(text, /perform cron\.unschedule\('update-league-status-every-minute'\)/)
  assert.match(text, /perform cron\.schedule\('update-league-status-every-15-mins', '\*\/15 \* \* \* \*', 'select update_league_lifecycle\(\);'\)/)
  assert.match(text, /delete from public\.schema_migrations where version = '20270171_draft_room_open_30min';/)
})

test('migration 不授權、不改擁有者（CREATE OR REPLACE 保留既有授權），也不開啟任何開關', () => {
  const text = read(MIGRATION).split('\n').map((l) => l.replace(/--.*$/, '')).join('\n')
  assert.doesNotMatch(text, /\bgrant\b/i)
  assert.doesNotMatch(text, /\bowner to\b/i)
  assert.doesNotMatch(text, /system_settings/i)
})

test('畫面、教學、排程說明、函式文件都同步成 30 分鐘與每分鐘', async () => {
  assert.match(read('src/app/league/[leagueId]/draft/page.js'), /選秀開始前約 30 分鐘會自動開放/)
  assert.doesNotMatch(read('src/app/league/[leagueId]/draft/page.js'), /選秀開始前約 1 小時/)
  const { GUIDE_FACTS } = await import('../src/lib/shared/guideContent.js')
  assert.equal(GUIDE_FACTS.draftRoomOpenHint, '選秀開始前約 30 分鐘')
  const phase3 = read('src/lib/shared/guideContentPhase3.js')
  assert.match(phase3, /選秀室只在開始前約 30 分鐘才開放/)
  assert.doesNotMatch(phase3, /選秀室只在開始前約 1 小時/)
  const { CRON_JOB_INFO } = await import('../src/lib/shared/cronJobInfo.js')
  assert.equal(Object.hasOwn(CRON_JOB_INFO, 'update-league-status-every-15-mins'), false)
  assert.equal(CRON_JOB_INFO['update-league-status-every-minute'].when, '每分鐘')
  assert.match(CRON_JOB_INFO['update-league-status-every-minute'].what, /選秀開始前 30 分鐘/)
  const fns = read('supabase/FUNCTIONS.md')
  assert.match(fns, /\| update-league-status-every-minute \| `\* \* \* \* \*` \| `select update_league_lifecycle\(\);` \|/)
  assert.doesNotMatch(fns, /update-league-status-every-15-mins/)
})
