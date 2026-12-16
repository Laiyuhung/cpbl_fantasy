import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('./relative-resolver.mjs', import.meta.url) // 領域內的 './repo' 這種不帶副檔名的相對路徑

// /api/draft-timeline 移進 domains/draft（withApi，access: session）：回應內容與原本的 route 相同。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'

let dbRows = { league_settings: [], draft_reschedule_slots: [] }
let dbStatus = 200
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  const table = new URL(String(url)).pathname.split('/').pop()
  if (dbStatus !== 200) return new Response(JSON.stringify({ message: 'boom' }), { status: dbStatus, headers: { 'content-type': 'application/json' } })
  return new Response(JSON.stringify(dbRows[table] || []), { status: 200, headers: { 'content-type': 'application/json' } })
}
after(() => { globalThis.fetch = realFetch })

const { buildDraftTimeline } = await import('../src/lib/server/domains/draft/service.js')
const { GET } = await import('../src/app/api/draft-timeline/route.js')
const { _auth } = await import('../src/lib/server/handler.js')

const H = 3600e3
const NOW = Date.UTC(2027, 2, 1, 0, 0) // 整點
const lg = (id, ms, extra = {}) => ({ league_id: id, league_name: `聯盟${id}`, draft_time: new Date(ms).toISOString(), draft_ms: ms, queue_number: null, ...extra })

async function call(qs = '', userId = 'me') {
  const saved = _auth.getSessionUserId
  _auth.getSessionUserId = async () => userId
  try {
    const res = await GET(new Request(`http://x/api/draft-timeline${qs}`))
    return { status: res.status, body: await res.json() }
  } finally { _auth.getSessionUserId = saved }
}

test('時間線：同一時段第 1 個放 A 線、第 2 個放 B 線；只畫 7 天內', () => {
  const t = NOW + 50 * H
  const out = buildDraftTimeline([lg('a', t), lg('b', t), lg('c', NOW + 60 * H), lg('old', NOW - H), lg('far', NOW + 8 * 24 * H)], { now: NOW })
  assert.deepEqual(out.timeline.lineA.map((e) => e.league_id), ['a', 'c'])
  assert.deepEqual(out.timeline.lineB.map((e) => e.league_id), ['b'])
  assert.equal(out.allLeaguesCount, 3)
  assert.equal(out.scheduledLeaguesCount, 3)
  assert.deepEqual(Object.keys(out.timeline.lineA[0]), ['league_id', 'league_name', 'draft_time', 'draft_start_ms', 'queue_number'])
  assert.equal(out.slotMinutes, 30)
  assert.equal(out.maxLeaguesPerSlot, 2)
  assert.equal(out.timelineDays, 7)
})

test('提議時間：滿 2 個是衝突、不是整點半點是不合規；排除自己的聯盟', () => {
  const t = NOW + 50 * H
  const schedule = [lg('a', t), lg('b', t)]
  const full = buildDraftTimeline(schedule, { proposedTime: new Date(t).toISOString(), now: NOW })
  assert.deepEqual(full.conflicts, [{ league_id: 'a', league_name: '聯盟a' }, { league_id: 'b', league_name: '聯盟b' }])
  assert.equal(full.invalidSlot, false)
  const mine = buildDraftTimeline(schedule, { proposedTime: new Date(t).toISOString(), excludeLeagueId: 'a', now: NOW })
  assert.deepEqual(mine.conflicts, [])
  const odd = buildDraftTimeline(schedule, { proposedTime: new Date(t + 60e3).toISOString(), now: NOW })
  assert.equal(odd.invalidSlot, true)
})

test('可用時段：最早 48 小時後、跳過已滿的時段、最多 15 個', () => {
  const first = NOW + 48 * H
  const out = buildDraftTimeline([lg('a', first), lg('b', first)], { now: NOW })
  assert.equal(out.availableSlots.length, 15)
  assert.equal(out.availableSlots[0].time, new Date(first + 30 * 60e3).toISOString())
  assert.equal(out.availableSlots[0].hourOffset, 48.5)
})

test('route：沒登入 401「請先登入」', async () => {
  const r = await call('', null)
  assert.equal(r.status, 401)
  assert.deepEqual(r.body, { success: false, error: '請先登入' })
})

test('route：讀資料庫成功回 success 與時間線欄位', async () => {
  dbRows = { league_settings: [{ league_id: 'x', league_name: 'X', live_draft_time: new Date(Date.now() + 72 * H).toISOString() }], draft_reschedule_slots: [] }
  const r = await call('?excludeLeagueId=y')
  assert.equal(r.status, 200)
  assert.equal(r.body.success, true)
  assert.equal(r.body.timeline.lineA[0].league_id, 'x')
  assert.deepEqual(r.body.conflicts, [])
})

test('route：讀選秀時程失敗回 500「讀取選秀時程失敗」', async () => {
  dbStatus = 500
  try {
    const r = await call()
    assert.equal(r.status, 500)
    assert.deepEqual(r.body, { success: false, error: '讀取選秀時程失敗' })
  } finally { dbStatus = 200 }
})
