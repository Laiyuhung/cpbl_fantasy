import test from 'node:test'
import assert from 'node:assert/strict'
import { planGame, validateConfig, DEFAULT_CONFIG } from '../src/lib/server/domains/adminCpbl/cpblLiveSync.js'

const MIN = 60_000
const cfg = { ...DEFAULT_CONFIG, enabled: true }
const start = new Date('2027-05-01T10:35:00.000Z') // 開賽時間
const at = (minFromStart) => new Date(start.getTime() + minFromStart * MIN)
const game = { kindCode: 'A', start }
const iso = (minFromStart) => at(minFromStart).toISOString()

test('planGame：沒有開賽時間 → skip', () => {
  assert.equal(planGame({ kindCode: 'A', start: null }, undefined, cfg, at(0)).phase, 'skip')
})

test('planGame：賽前窗口之前 waiting，窗口開始時 pre 並到期', () => {
  const early = planGame(game, undefined, cfg, at(-41))
  assert.equal(early.phase, 'waiting')
  assert.equal(early.due, false)
  assert.equal(early.nextAt, iso(-40))
  const pre = planGame(game, undefined, cfg, at(-40))
  assert.equal(pre.phase, 'pre')
  assert.equal(pre.due, true)
})

test('planGame：賽前依間隔；25 秒內的誤差算到期', () => {
  const row = { fetched_at: iso(-30) }
  assert.equal(planGame(game, row, cfg, at(-27)).due, false) // 才 3 分鐘，間隔 5 分鐘
  assert.equal(planGame(game, row, cfg, at(-25)).due, true)
  const slack = new Date(at(-25).getTime() - 20_000) // 差 20 秒：仍視為到期
  assert.equal(planGame(game, row, cfg, slack).due, true)
  const tooEarly = new Date(at(-25).getTime() - 30_000) // 差 30 秒：還沒
  assert.equal(planGame(game, row, cfg, tooEarly).due, false)
})

test('planGame：開賽後 live，間隔 3 分鐘', () => {
  const row = { fetched_at: iso(10), progress_at: iso(10) }
  const p = planGame(game, row, cfg, at(12))
  assert.equal(p.phase, 'live')
  assert.equal(p.due, false)
  assert.equal(planGame(game, row, cfg, at(13)).due, true)
})

test('planGame：很久沒有進度 → stalled，間隔拉長', () => {
  const row = { fetched_at: iso(50), progress_at: iso(5) }
  const p = planGame(game, row, cfg, at(50))
  assert.equal(p.phase, 'stalled')
  assert.equal(p.due, false) // 15 分鐘間隔
  assert.equal(planGame(game, row, cfg, at(66)).due, true)
  // stall_minutes = 0 → 不判定卡住
  assert.equal(planGame(game, row, { ...cfg, stall_minutes: 0 }, at(50)).phase, 'live')
})

test('planGame：超過 8 小時還沒結束 → stale（不再抓）', () => {
  const p = planGame(game, { fetched_at: iso(60) }, cfg, at(8 * 60 + 1))
  assert.equal(p.phase, 'stale')
  assert.equal(p.due, false)
})

test('planGame：比賽結束後 post 窗口內抓、窗口過了 done', () => {
  const row = { finished: true, finished_at: iso(180), fetched_at: iso(180) }
  assert.equal(planGame(game, row, cfg, at(182)).phase, 'post')
  assert.equal(planGame(game, row, cfg, at(182)).due, false)
  assert.equal(planGame(game, row, cfg, at(185)).due, true)
  assert.equal(planGame(game, row, cfg, at(180 + 31)).phase, 'done')
  // 沒有 finished_at 的結束場次不再抓
  assert.equal(planGame(game, { finished: true }, cfg, at(200)).phase, 'done')
})

test('planGame：官網顯示延賽／取消 → postponed 不抓（已結束的除外）', () => {
  assert.equal(planGame(game, { status_text: '雨天延賽' }, cfg, at(5)).phase, 'postponed')
  assert.notEqual(planGame(game, { finished: true, finished_at: iso(100), status_text: '取消' }, cfg, at(101)).phase, 'postponed')
})

test('planGame：二軍預設不抓；啟用後開賽 3 小時才開始，間隔 30 分鐘', () => {
  const minor = { kindCode: 'D', start }
  assert.equal(planGame(minor, undefined, cfg, at(10)).phase, 'skip')
  const on = { ...cfg, include_minor: true }
  assert.equal(planGame(minor, undefined, on, at(100)).phase, 'waiting')
  assert.equal(planGame(minor, undefined, on, at(181)).phase, 'minor')
  assert.equal(planGame(minor, { finished: true }, on, at(200)).phase, 'done')
  assert.equal(planGame(minor, undefined, on, at(8 * 60 + 1)).phase, 'stale')
})

test('planGame：最近出錯也算「剛抓過」，要等間隔', () => {
  const row = { last_error_at: iso(10) }
  assert.equal(planGame(game, row, cfg, at(11)).due, false)
  assert.equal(planGame(game, row, cfg, at(13)).due, true)
})

test('validateConfig：只收已知欄位、型別與範圍錯誤給中文訊息', () => {
  assert.deepEqual(validateConfig({ enabled: true, live_interval_min: 3, evil: 1 }), { value: { enabled: true, live_interval_min: 3 } })
  assert.match(validateConfig({ enabled: 'yes' }).error, /總開關/)
  assert.match(validateConfig({ live_interval_min: 0 }).error, /1～60/)
  assert.match(validateConfig({ live_interval_min: 2.5 }).error, /整數/)
  assert.match(validateConfig({ max_games_per_run: 21 }).error, /1～20/)
  assert.deepEqual(validateConfig({}), { value: {} })
})
