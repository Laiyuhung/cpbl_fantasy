import test, { after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { installFakeDb, quiet, requestScope } from './fake-postgrest.mjs'

// #412：伺服器端的「今天」要用台灣日期。伺服器在 UTC，台灣 00:00–08:00 用 UTC 日期會差一天。
const db = installFakeDb()
after(() => db.restore())
const { createAdminPlayer } = await import('../src/lib/server/domains/adminCpbl/index.js')
const { GET } = await import('../src/app/api/cpbl-schedule/route.js')
const { loadRecentGames } = await import('../src/lib/server/loaders/recentGames.js')

// UTC 2026-12-24 18:30 ＝ 台灣 2026-12-25 02:30（台灣已經是 25 號，UTC 還是 24 號）
const TW_EARLY_MORNING = Date.UTC(2026, 11, 24, 18, 30)

function atTime(ms, fn) {
  mock.timers.enable({ apis: ['Date'], now: ms })
  return Promise.resolve().then(fn).finally(() => mock.timers.reset())
}

test('新增球員：add_date 是台灣的今天（台灣凌晨不會記成前一天）', async () => {
  db.calls.length = 0
  db.tables = { league_statuses: [] }
  // 假資料庫的 insert 回空陣列，新增流程後半段會丟錯；這裡只看送出去的資料
  await atTime(TW_EARLY_MORNING, () => quiet(() => createAdminPlayer({ name: '測試球員', batter_or_pitcher: 'Batter' }).catch(() => {})))
  const insert = db.calls.find((c) => c.table === 'player_list' && c.method === 'POST')
  assert.ok(insert, '有送出新增球員')
  assert.equal(insert.body[0].add_date, '2026-12-25')
})

test('賽程 API 沒帶日期：預設回台灣的今天', async () => {
  db.calls.length = 0
  db.tables = { cpbl_schedule: [] }
  const res = await atTime(TW_EARLY_MORNING, () => quiet(() => requestScope(() => GET(new Request('http://x.test/api/cpbl-schedule')))))
  assert.equal(res.status, 200)
  const q = db.calls.find((c) => c.table === 'cpbl_schedule')
  assert.ok(q.params.some(([k, v]) => k === 'date' && v === 'eq.2026-12-25'), JSON.stringify(q.params))
})

test('近期比賽：用台灣今天分「已打過／未來」', async () => {
  db.calls.length = 0
  db.tables = { cpbl_schedule: [], cpbl_game_boxscores: [], league_settings: [] }
  await atTime(TW_EARLY_MORNING, () => quiet(() => requestScope(() => loadRecentGames({ playerId: '00000000-0000-4000-8000-000000000001', rawTeam: '中信兄弟', type: 'batter', leagueId: null }))))
  const dateParams = db.calls.filter((c) => c.table === 'cpbl_schedule').flatMap((c) => c.params.filter(([k]) => k === 'date').map(([, v]) => v))
  assert.ok(dateParams.includes('lte.2026-12-25'), JSON.stringify(dateParams))
  assert.ok(!dateParams.some((v) => /2026-12-24/.test(v)), '不該拿 UTC 日期（12-24）當今天：' + JSON.stringify(dateParams))
})

test('伺服器端程式碼不再用 UTC 日期字串當「今天」', () => {
  const hits = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(js|mjs)$/.test(name) && /new Date\(\)\.toISOString\(\)\.(slice|split)/.test(readFileSync(p, 'utf8'))) hits.push(p)
    }
  }
  for (const d of ['src/lib/server', 'src/lib/shared', 'src/app/api']) walk(new URL(`../${d}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  assert.deepEqual(hits, [], '請改用 getTaiwanDateString()／taiwanToday()')
})
