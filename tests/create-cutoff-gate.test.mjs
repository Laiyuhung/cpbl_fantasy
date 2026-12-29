import test, { after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, requestScope, sessionCookies, quiet } from './fake-postgrest.mjs'

// #507：最晚開始計分日的前 5 天起，停止建立聯盟與續開聯盟（伺服器端把關）。
// 2027 賽季：最晚可選日 2027-04-17、截止日 2027-04-12。網站管理員不受限。用假資料庫（tests/fake-postgrest.mjs）。
const db = installFakeDb()
after(() => db.restore())
const { checkCreateLeagueOpen } = await import('../src/lib/server/createLeagueGate.js')
const { checkRenewable } = await import('../src/lib/server/domains/membership/renew.js')
const { _clearAdminCache } = await import('../src/lib/server/auth.js')
const { POST } = await import('../src/app/api/league-settings/route.js')
const { GET: startDates } = await import('../src/app/api/league-settings/start-dates/route.js')

const U = '00000000-0000-4000-8000-0000000000b1'
const OLD = '00000000-0000-4000-8000-0000000000c1'
const SEASON_ROWS = Array.from({ length: 24 }, (_, i) => ({
  season: 2027, week_id: i + 1, label: '2027', kind: 'matchup',
  week_start: new Date(Date.UTC(2027, 2, 27) + i * 7 * 86400000).toISOString().slice(0, 10),
}))
// 三個階段
const BEFORE = '2027-04-11' // 截止前
const CUTOFF = '2027-04-12' // 截止日當天起
const LAST = '2027-04-17' // 最晚可選日當天
const AFTER = '2027-04-18' // 過了最晚可選日

function world(extra = {}) {
  _clearAdminCache()
  db.calls.length = 0
  db.tables = {
    schedule_week: SEASON_ROWS,
    system_settings: [{ key: 'renew_enabled', value_bool: true }],
    admin: [],
    league_statuses: [{ league_id: OLD, status: 'finished' }],
    league_settings: [],
    managers: [{ manager_id: U, password: 'pw', email_verified: true, name: 'ZZ玩家', email_address: 'zz@example.test' }],
    league_members: [{ league_id: OLD, manager_id: U, role: 'Commissioner' }],
    ...extra,
  }
}
const writes = () => db.calls.filter((c) => c.method !== 'GET' && c.method !== 'HEAD')

test('建立新聯盟：截止前允許；截止日當天起擋下（403、season-closed、說明截止日）', async () => {
  world()
  assert.deepEqual(await checkCreateLeagueOpen({ userId: U, today: BEFORE }), { ok: true })
  for (const today of [CUTOFF, LAST, AFTER]) {
    const r = await checkCreateLeagueOpen({ userId: U, today })
    assert.deepEqual([r.ok, r.status, r.reason], [false, 403, 'season-closed'], today)
    assert.match(r.error, /已停止建立聯盟/)
    assert.match(r.error, /2027\.4\.12/)
  }
})

test('續開（renewFrom）也要過日期截止：截止前允許、截止日起擋下', async () => {
  world()
  assert.deepEqual(await checkCreateLeagueOpen({ userId: U, renewFrom: OLD, today: BEFORE }), { ok: true })
  const r = await checkCreateLeagueOpen({ userId: U, renewFrom: OLD, today: CUTOFF })
  assert.deepEqual([r.ok, r.status, r.reason], [false, 403, 'season-closed'])
  assert.match(r.error, /已停止續開聯盟/)
})

test('網站管理員不受日期截止限制（建立與續開都放行）', async () => {
  world({ admin: [{ manager_id: U }] })
  assert.deepEqual(await checkCreateLeagueOpen({ userId: U, today: AFTER }), { ok: true })
  assert.deepEqual(await checkCreateLeagueOpen({ userId: U, renewFrom: OLD, today: AFTER }), { ok: true })
})

test('沒有可選開始計分日（賽季週次表還沒建）：關閉建立與續開，管理員除外', async () => {
  world({ schedule_week: [] })
  const r = await checkCreateLeagueOpen({ userId: U, today: BEFORE })
  assert.deepEqual([r.ok, r.status], [false, 403])
  assert.match(r.error, /沒有可選的開始計分日/)
  world({ schedule_week: [], admin: [{ manager_id: U }] })
  assert.deepEqual(await checkCreateLeagueOpen({ userId: U, today: BEFORE }), { ok: true })
})

test('讀取賽季日期失敗：500，不放行也不假裝已截止', async () => {
  world({ schedule_week: 'ERROR' })
  const r = await quiet(() => checkCreateLeagueOpen({ userId: U, today: BEFORE }))
  assert.deepEqual([r.ok, r.status], [false, 500])
  assert.match(r.error, /無法確認是否開放建立聯盟/)
  const r2 = await quiet(() => checkCreateLeagueOpen({ userId: U, renewFrom: OLD, today: BEFORE }))
  assert.deepEqual([r2.ok, r2.status], [false, 500])
})

test('已截止且查管理員失敗：500，不放行', async () => {
  world({ admin: 'ERROR' })
  const r = await quiet(() => checkCreateLeagueOpen({ userId: U, today: CUTOFF }))
  assert.deepEqual([r.ok, r.status], [false, 500])
})

test('停用開關與日期截止疊加：停用中的一般使用者先被開關擋下；網站管理員不受開關與日期限制', async () => {
  world({ system_settings: [{ key: 'disable_create_league', value_bool: true }] })
  const r = await checkCreateLeagueOpen({ userId: U, today: BEFORE })
  assert.deepEqual([r.ok, r.status], [false, 403])
  assert.match(r.error, /暫停建立新聯盟/)
  world({ system_settings: [{ key: 'disable_create_league', value_bool: true }], admin: [{ manager_id: U }] })
  assert.deepEqual(await checkCreateLeagueOpen({ userId: U, today: AFTER }), { ok: true })
})

test('checkRenewable：截止前可續開；截止日起 season-closed（403）；網站管理員不受限', async () => {
  world()
  assert.deepEqual(await checkRenewable(OLD, { today: BEFORE }), { ok: true })
  for (const today of [CUTOFF, LAST, AFTER]) {
    const r = await checkRenewable(OLD, { today })
    assert.deepEqual([r.ok, r.reason, r.status], [false, 'season-closed', 403], today)
    assert.match(r.error, /已停止續開聯盟/)
  }
  assert.deepEqual(await checkRenewable(OLD, { isSiteAdmin: true, today: AFTER }), { ok: true })
})

test('checkRenewable：既有的原因優先（還沒結束、已續開、後台未開放續開）；讀取賽季日期失敗 → 500 不放行', async () => {
  world({ league_statuses: [{ league_id: OLD, status: 'in season' }] })
  assert.equal((await checkRenewable(OLD, { today: AFTER })).reason, 'not-finished')
  world({ system_settings: [] })
  assert.equal((await checkRenewable(OLD, { today: AFTER })).reason, 'closed')
  world({ schedule_week: 'ERROR' })
  const r = await quiet(() => checkRenewable(OLD, { today: BEFORE }))
  assert.deepEqual([r.ok, r.reason, r.status], [false, 'error', 500])
})

// ── 路由：被擋時不能扣額度、不能寫入任何東西 ──
async function post(day, { renew = false, body = {} } = {}) {
  mock.timers.enable({ apis: ['Date'], now: new Date(`${day}T04:00:00Z`) }) // 台灣中午
  try {
    const cookies = await sessionCookies(U, 'pw')
    const req = new Request('http://x.test/api/league-settings', {
      method: 'POST',
      body: JSON.stringify({ manager_id: U, settings: { general: {}, scoring: {}, playoffs: {} }, ...(renew ? { renew_from: OLD } : {}), ...body }),
    })
    const res = await quiet(() => requestScope(() => POST(req), cookies))
    return { res, body: await res.json().catch(() => ({})) }
  } finally {
    mock.timers.reset()
  }
}

test('POST /api/league-settings：截止後建立 → 403 season-closed；沒有扣額度、沒有寫入任何資料', async () => {
  world()
  const { res, body } = await post(CUTOFF)
  assert.equal(res.status, 403)
  assert.equal(body.reason, 'season-closed')
  assert.match(body.error, /已停止建立聯盟/)
  assert.deepEqual(writes(), [], '擋在扣額度與寫入之前')
  assert.equal(db.calls.some((c) => /quota/.test(c.table)), false, '沒有碰額度相關的表或函式')
})

test('POST /api/league-settings：截止後續開 → 403 season-closed，不寫入、不扣額度', async () => {
  world()
  const { res, body } = await post(AFTER, { renew: true })
  assert.equal(res.status, 403)
  assert.equal(body.reason, 'season-closed')
  assert.match(body.error, /已停止續開聯盟/)
  assert.deepEqual(writes(), [])
})

test('POST /api/league-settings：截止前不會被日期擋（會往下做其他檢查）；網站管理員截止後也不會被日期擋', async () => {
  world()
  const before = await post(BEFORE)
  assert.notEqual(before.body.reason, 'season-closed')
  world({ admin: [{ manager_id: U }] })
  const admin = await post(AFTER)
  assert.notEqual(admin.body.reason, 'season-closed')
})

// ── 公開的 start-dates：回傳截止資訊（前端用同一份資料決定入口要不要顯示）──
async function startDatesOn(day) {
  mock.timers.enable({ apis: ['Date'], now: new Date(`${day}T04:00:00Z`) })
  try {
    const res = await startDates()
    return await res.json()
  } finally {
    mock.timers.reset()
  }
}

test('GET /api/league-settings/start-dates：三個階段的 closed／pastLastOption／日期', async () => {
  world()
  const a = await startDatesOn(BEFORE)
  assert.deepEqual([a.closed, a.pastLastOption, a.cutoffDate, a.lastOptionDate, a.daysLeft], [false, false, '2027-04-12', '2027-04-17', 1])
  assert.equal(a.closedMessage, '')
  const b = await startDatesOn(CUTOFF)
  assert.deepEqual([b.closed, b.pastLastOption, b.daysLeft, b.closedReason], [true, false, 0, 'season-closed'])
  assert.match(b.closedMessage, /已停止建立與續開聯盟/)
  const b2 = await startDatesOn(LAST)
  assert.deepEqual([b2.closed, b2.pastLastOption], [true, false], '最晚可選日當天仍可加入')
  const c = await startDatesOn(AFTER)
  assert.deepEqual([c.closed, c.pastLastOption], [true, true])
  assert.deepEqual(a.options, ['2027.3.27', '2027.4.3', '2027.4.10', '2027.4.17'], '原本的欄位不變')
})
