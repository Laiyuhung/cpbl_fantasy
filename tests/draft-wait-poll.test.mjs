import test from 'node:test'
import assert from 'node:assert/strict'
import {
  nextPollDelay, msUntilPollWindow, draftPanelPhase, msUntilPanelChange, remainingMs, createDraftStatusWatcher,
  DRAFT_POLL_WINDOW_MIN, DRAFT_PREP_MIN, DRAFT_POLL_SLOW_MS, DRAFT_POLL_FAST_MS, DRAFT_POLL_GIVEUP_MIN, DRAFT_FAST_UNTIL_MIN,
} from '../src/lib/shared/draftWaitPoll.js'

// 總攬頁等選秀（#502）：輪詢節奏、面板階段、輪詢器（計時器與 document 注入，不碰瀏覽器）。
const MIN = 60 * 1000
const T0 = Date.parse('2027-03-06T12:00:00Z')
const base = { draftType: 'Live Draft', status: 'pre-draft', draftTime: new Date(T0).toISOString() }
const at = (offsetMs, extra = {}) => ({ ...base, ...extra, now: T0 + offsetMs }) // offsetMs：相對選秀時間（負數＝還沒到）

test('常數：30 分鐘界線、30 秒／5 秒、歸零後 2 分鐘內維持 5 秒', () => {
  assert.equal(DRAFT_POLL_WINDOW_MIN, 30)
  assert.equal(DRAFT_PREP_MIN, 30)
  assert.equal(DRAFT_POLL_SLOW_MS, 30000)
  assert.equal(DRAFT_POLL_FAST_MS, 5000)
  assert.equal(DRAFT_POLL_GIVEUP_MIN, 30)
  assert.equal(DRAFT_FAST_UNTIL_MIN, 2)
})

test('nextPollDelay：30 分鐘內每 30 秒，剩 1 分鐘到歸零後 2 分鐘每 5 秒，之後退回每 30 秒（#508）', () => {
  assert.equal(nextPollDelay(at(-31 * MIN)), null) // 還沒進窗口
  assert.equal(nextPollDelay(at(-30 * MIN - 1)), null) // 差 1 毫秒
  assert.equal(nextPollDelay(at(-30 * MIN)), 30000) // 剛好 30 分鐘
  assert.equal(nextPollDelay(at(-10 * MIN)), 30000)
  assert.equal(nextPollDelay(at(-1 * MIN - 1)), 30000) // 還差 1 分鐘多 1 毫秒
  assert.equal(nextPollDelay(at(-1 * MIN)), 5000) // 剛好 1 分鐘
  assert.equal(nextPollDelay(at(-1)), 5000)
  assert.equal(nextPollDelay(at(0)), 5000) // 歸零
  assert.equal(nextPollDelay(at(1 * MIN)), 5000) // 歸零後 1 分鐘
  assert.equal(nextPollDelay(at(2 * MIN)), 5000) // 歸零後剛好 2 分鐘還是快速
  assert.equal(nextPollDelay(at(2 * MIN + 1)), 30000) // 差 1 毫秒就退回慢速（選秀沒有正常開始時，不要每 5 秒打 30 分鐘）
  assert.equal(nextPollDelay(at(10 * MIN)), 30000) // 歸零後仍是 pre-draft
  assert.equal(nextPollDelay(at(29 * MIN)), 30000)
})

test('nextPollDelay：歸零後超過放棄時間就停止（選秀沒有正常開始，不要永遠打下去）', () => {
  assert.equal(nextPollDelay(at(30 * MIN)), 30000) // 剛好 30 分鐘還打（慢速）
  assert.equal(nextPollDelay(at(30 * MIN + 1)), null)
  assert.equal(nextPollDelay(at(3 * 60 * MIN)), null)
  assert.equal(nextPollDelay(at(45 * MIN), { giveUpMin: 60 }), 30000) // 可覆寫
})

test('nextPollDelay：不是 Live Draft、沒有選秀時間、狀態不是 pre-draft 一律不輪詢', () => {
  assert.equal(nextPollDelay(at(-5 * MIN, { status: 'drafting now' })), null) // 變成 drafting now 就停止
  assert.equal(nextPollDelay(at(-5 * MIN, { status: 'post-draft & pre-season' })), null)
  assert.equal(nextPollDelay(at(-5 * MIN, { status: 'in season' })), null)
  assert.equal(nextPollDelay(at(-5 * MIN, { status: '' })), null)
  assert.equal(nextPollDelay(at(-5 * MIN, { draftType: 'Auto Draft' })), null)
  assert.equal(nextPollDelay(at(-5 * MIN, { draftType: undefined })), null)
  assert.equal(nextPollDelay(at(-5 * MIN, { draftTime: null })), null)
  assert.equal(nextPollDelay(at(-5 * MIN, { draftTime: '' })), null)
  assert.equal(nextPollDelay(at(-5 * MIN, { draftTime: 'not a date' })), null)
  assert.equal(nextPollDelay({ ...base, now: undefined }), null)
})

test('nextPollDelay：窗口與間隔可覆寫；把窗口改 65 分鐘會提早輪詢（確認預設真的是 30）', () => {
  assert.equal(nextPollDelay(at(-60 * MIN)), null)
  assert.equal(nextPollDelay(at(-60 * MIN), { windowMin: 65 }), 30000)
  assert.equal(nextPollDelay(at(-10 * MIN), { slowMs: 1234 }), 1234)
  assert.equal(nextPollDelay(at(-10 * MIN), { fastFromMin: 15, fastMs: 777 }), 777)
  assert.equal(nextPollDelay(at(5 * MIN)), 30000)
  assert.equal(nextPollDelay(at(5 * MIN), { fastUntilMin: 10 }), 5000) // 歸零後快速輪詢的時間可覆寫
  assert.equal(nextPollDelay(at(5 * MIN), { fastUntilMin: 0 }), 30000)
})

test('nextPollDelay：選秀時間的時區寫法不影響（+08:00 與 Z 是同一個瞬間）、也吃 Date 與毫秒', () => {
  const instant = Date.parse('2027-03-06T20:00:00+08:00') // = 12:00Z
  assert.equal(instant, T0)
  assert.equal(nextPollDelay({ ...base, draftTime: '2027-03-06T20:00:00+08:00', now: T0 - 29 * MIN }), 30000)
  assert.equal(nextPollDelay({ ...base, draftTime: new Date(T0), now: T0 - 29 * MIN }), 30000)
  assert.equal(nextPollDelay({ ...base, draftTime: T0, now: new Date(T0 - 29 * MIN) }), 30000)
  assert.equal(nextPollDelay({ ...base, draftTime: '2027-03-06T20:00:00+08:00', now: T0 - 31 * MIN }), null)
})

test('nextPollDelay：管理員把選秀時間往後改，輪詢跟著重算', () => {
  const now = T0 - 10 * MIN
  assert.equal(nextPollDelay({ ...base, now }), 30000)
  const later = new Date(T0 + 48 * 60 * MIN).toISOString()
  assert.equal(nextPollDelay({ ...base, draftTime: later, now }), null)
})

test('msUntilPollWindow：還沒進窗口回「還要等多久」（最多 60 秒再檢查），已進窗口或不需要輪詢回 null', () => {
  assert.equal(msUntilPollWindow(at(-3 * 60 * MIN)), 60000) // 還很久：每分鐘檢查一次（時間被改過、電腦休眠醒來不會睡過頭）
  assert.equal(msUntilPollWindow(at(-30 * MIN - 5000)), 5000) // 5 秒後進窗口
  assert.equal(msUntilPollWindow(at(-30 * MIN - 1)), 1)
  assert.equal(msUntilPollWindow(at(-30 * MIN)), null) // 已在窗口
  assert.equal(msUntilPollWindow(at(0)), null)
  assert.equal(msUntilPollWindow(at(-3 * 60 * MIN, { status: 'drafting now' })), null)
  assert.equal(msUntilPollWindow(at(-3 * 60 * MIN, { draftType: 'Auto Draft' })), null)
  assert.equal(msUntilPollWindow(at(-3 * 60 * MIN, { draftTime: null })), null)
})

test('draftPanelPhase：倒數／準備中／正在開始／進行中／已結束', () => {
  const phase = (offset, status = 'pre-draft') => draftPanelPhase({ now: T0 + offset, draftTime: base.draftTime, status })
  assert.equal(phase(-48 * 60 * MIN), 'countdown')
  assert.equal(phase(-30 * MIN), 'countdown') // 剛好 30 分鐘還是倒數
  assert.equal(phase(-30 * MIN + 1), 'preparing') // 不到 30 分鐘 → 準備中
  assert.equal(phase(-1), 'preparing')
  assert.equal(phase(0), 'starting') // 歸零仍是 pre-draft
  assert.equal(phase(5 * MIN), 'starting')
  assert.equal(phase(30 * MIN), 'starting') // 放棄時間剛好到：輪詢還在打，還是「正在開始」
  assert.equal(phase(30 * MIN + 1), 'stalled') // 超過放棄時間：輪詢已停止，不能再說會自動更新（#508）
  assert.equal(phase(3 * 60 * MIN), 'stalled')
  assert.equal(phase(3 * 60 * MIN, 'drafting now'), 'open') // 變成進行中就不是 stalled
  assert.equal(phase(3 * 60 * MIN, 'post-draft & pre-season'), 'ended')
  assert.equal(phase(-10 * MIN, 'drafting now'), 'open')
  assert.equal(phase(5 * MIN, 'drafting now'), 'open')
  assert.equal(phase(0, 'post-draft & pre-season'), 'ended')
  assert.equal(phase(0, 'in season'), 'ended')
  assert.equal(phase(-10 * MIN, 'finished'), 'ended')
  assert.equal(draftPanelPhase({ now: T0, draftTime: 'x', status: 'pre-draft' }), 'unknown')
  assert.equal(draftPanelPhase({ now: T0, draftTime: null, status: 'pre-draft' }), 'unknown')
  assert.equal(draftPanelPhase({ now: T0 - 20 * MIN, draftTime: base.draftTime, status: 'pre-draft' }, { prepMin: 15 }), 'countdown') // 可覆寫
  assert.equal(draftPanelPhase({ now: T0 + 45 * MIN, draftTime: base.draftTime, status: 'pre-draft' }, { giveUpMin: 60 }), 'starting') // 放棄時間可覆寫
})

test('stalled 與輪詢放棄是同一條線：phase 是 stalled 的時候 nextPollDelay 一定是 null，不是 stalled 的時候（歸零後）一定還在輪詢', () => {
  for (const offset of [-1, 0, 1, 10 * MIN, 29 * MIN, 30 * MIN, 30 * MIN + 1, 31 * MIN, 5 * 60 * MIN]) {
    const p = at(offset)
    const stalled = draftPanelPhase(p) === 'stalled'
    assert.equal(nextPollDelay(p) === null, stalled, `offset ${offset}`)
  }
})

test('msUntilPanelChange：面板階段邊界（準備中 → 正在開始 → 沒有正常開始），最長 60 秒再檢查', () => {
  assert.equal(msUntilPanelChange(at(-3 * 60 * MIN)), 60000) // 還很久：每分鐘重算一次（時間被改過、電腦休眠醒來不會睡過頭）
  assert.equal(msUntilPanelChange(at(-30 * MIN - 5000)), 5001) // 5 秒後進入「準備中」（剩餘 < 30 分鐘）
  assert.equal(msUntilPanelChange(at(-30 * MIN)), 1) // 剛好 30 分鐘還是 countdown，差 1 毫秒就進入「準備中」
  assert.equal(msUntilPanelChange(at(-30 * MIN + 1)), 60000) // 已經是準備中：下一個邊界是歸零（還有 30 分鐘 → 最長 60 秒）
  assert.equal(msUntilPanelChange(at(-3000)), 3000) // 3 秒後歸零 → starting
  assert.equal(msUntilPanelChange(at(-1)), 1)
  assert.equal(msUntilPanelChange(at(0)), 60000) // 已是 starting：下一個邊界是放棄（30 分鐘後）→ 最長 60 秒
  assert.equal(msUntilPanelChange(at(30 * MIN - 2000)), 2001) // 2 秒後超過放棄時間 → stalled
  assert.equal(msUntilPanelChange(at(30 * MIN)), 1) // 差 1 毫秒到 stalled
  assert.equal(msUntilPanelChange(at(30 * MIN + 1)), null) // 已經 stalled：沒有下一個邊界
  assert.equal(msUntilPanelChange(at(3 * 60 * MIN)), null)
  assert.equal(msUntilPanelChange(at(-5 * MIN, { status: 'drafting now' })), null)
  assert.equal(msUntilPanelChange(at(-5 * MIN, { status: 'in season' })), null)
  assert.equal(msUntilPanelChange(at(-5 * MIN, { draftTime: 'x' })), null)
  assert.equal(msUntilPanelChange(at(30 * MIN - 2000), { giveUpMin: 60 }), 60000) // 放棄時間可覆寫
})

test('msUntilPanelChange：等它到點後，phase 真的換成下一個階段（不會差一點點又回到同一個階段而空轉）', () => {
  let offset = -3 * 60 * MIN
  const seen = [draftPanelPhase(at(offset))]
  for (let i = 0; i < 1000; i++) {
    const wait = msUntilPanelChange(at(offset))
    if (wait === null) break
    offset += wait
    const p = draftPanelPhase(at(offset))
    if (p !== seen[seen.length - 1]) seen.push(p)
  }
  assert.deepEqual(seen, ['countdown', 'preparing', 'starting', 'stalled'])
})

test('remainingMs：無法解析回 null', () => {
  assert.equal(remainingMs(T0, T0 + 5), 5)
  assert.equal(remainingMs(T0, 'x'), null)
  assert.equal(remainingMs('x', T0), null)
  assert.equal(remainingMs(T0, null), null)
})

// ── 輪詢器（假計時器與假 document） ──
function makeEnv({ params, now = T0 - 40 * MIN, fetchImpl }) {
  const state = { now, queue: [], seq: 0, listeners: {}, fetchCalls: 0, statuses: [], hidden: false, params: { ...params } }
  const timers = {
    setTimeout: (fn, ms) => { const id = ++state.seq; state.queue.push({ id, at: state.now + ms, fn }); return id },
    clearTimeout: (id) => { state.queue = state.queue.filter((t) => t.id !== id) },
  }
  const doc = {
    get hidden() { return state.hidden },
    addEventListener: (type, fn) => { (state.listeners[type] ||= new Set()).add(fn) },
    removeEventListener: (type, fn) => { state.listeners[type]?.delete(fn) },
  }
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const advance = async (ms) => {
    const target = state.now + ms
    for (;;) {
      state.queue.sort((a, b) => a.at - b.at)
      const next = state.queue[0]
      if (!next || next.at > target) break
      state.queue.shift()
      state.now = Math.max(state.now, next.at)
      next.fn()
      await flush()
    }
    state.now = target
  }
  const setHidden = async (value) => { state.hidden = value; for (const fn of [...(state.listeners.visibilitychange || [])]) fn(); await flush() }
  const watcher = createDraftStatusWatcher({
    getParams: () => state.params,
    fetchStatus: async () => { state.fetchCalls++; return fetchImpl ? fetchImpl(state) : state.params.status },
    onStatus: (s) => { state.statuses.push(s) },
    getNow: () => state.now,
    doc,
    timers,
  })
  return { state, watcher, advance, setHidden, flush }
}
const pending = (env) => env.state.queue.length

test('輪詢器：選秀前 30 分鐘之外只定期檢查（每分鐘醒來一次），不打 API；進窗口後每 30 秒打一次', async () => {
  const env = makeEnv({ params: { ...base } }) // 現在是選秀前 40 分鐘
  assert.equal(pending(env), 1)
  await env.advance(9 * MIN)
  assert.equal(env.state.fetchCalls, 0)
  await env.advance(MIN + 29 * 1000) // 過了 10 分 29 秒：剛進窗口，第一次要等 30 秒才打
  assert.equal(env.state.fetchCalls, 0)
  await env.advance(30 * 1000) // 進窗口後第一次 30 秒
  assert.equal(env.state.fetchCalls, 1)
  await env.advance(30 * 1000)
  assert.equal(env.state.fetchCalls, 2)
  env.watcher.stop()
})

test('輪詢器：剩 1 分鐘內改成每 5 秒；回的狀態還是 pre-draft 就一直打', async () => {
  const env = makeEnv({ params: { ...base }, now: T0 - 90 * 1000 })
  await env.advance(30 * 1000) // 剩 60 秒：第一次是 30 秒（排程時還在慢速區）
  assert.equal(env.state.fetchCalls, 1)
  await env.advance(5 * 1000)
  await env.advance(5 * 1000)
  assert.equal(env.state.fetchCalls, 3)
  await env.advance(60 * 1000) // 歸零後 5 秒一次：這一分鐘約 12 次
  assert.ok(env.state.fetchCalls >= 14 && env.state.fetchCalls <= 16, `fetchCalls=${env.state.fetchCalls}`)
  env.watcher.stop()
})

test('輪詢器：歸零後 2 分鐘內每 5 秒，之後退回每 30 秒（#508）；超過 30 分鐘仍是 pre-draft 就停止', async () => {
  const env = makeEnv({ params: { ...base }, now: T0 - 30 * 1000 })
  await env.advance(30 * 1000 + 2 * MIN) // 到歸零後 2 分鐘
  const fast = env.state.fetchCalls
  assert.ok(fast >= 28 && fast <= 31, `快速區間 fetchCalls=${fast}`) // 150 秒 ÷ 5 秒 ≈ 30
  await env.advance(2 * MIN) // 歸零後 2～4 分鐘：每 30 秒一次，約 4 次
  const slow = env.state.fetchCalls - fast
  assert.ok(slow >= 3 && slow <= 5, `慢速區間 fetchCalls=${slow}`)
  await env.advance(26 * MIN) // 到歸零後 30 分鐘（含）仍在輪詢
  assert.equal(pending(env), 1)
  await env.advance(MIN) // 超過放棄時間
  const last = env.state.fetchCalls
  assert.equal(pending(env), 0, '放棄後沒有計時器')
  await env.advance(60 * MIN)
  assert.equal(env.state.fetchCalls, last, '放棄後完全不再打')
  env.watcher.stop()
})

test('輪詢器：timer 在放棄時間前排好、觸發時已超過 30 分鐘 → 不送請求（#512 必修）', async () => {
  // 歸零後 29 分 59 秒才建立：排程當下還在窗口內，30 秒後的 timer 會在 30 分 29 秒觸發
  const env = makeEnv({ params: { ...base }, now: T0 + 30 * MIN - 1000 })
  assert.equal(pending(env), 1, '排程當下還在窗口內，有一個計時器')
  await env.advance(MIN) // 跨過放棄時間，timer 觸發
  assert.equal(env.state.fetchCalls, 0, '超過放棄時間後的 timer 不能再送出請求')
  assert.equal(pending(env), 0, '之後沒有計時器')
  await env.advance(60 * MIN)
  assert.equal(env.state.fetchCalls, 0)
  env.watcher.stop()
})

test('輪詢器：放棄時間邊界——剛好 30 分鐘仍輪詢，30 分鐘 + 1 毫秒不送請求', async () => {
  const exact = makeEnv({ params: { ...base }, now: T0 + 30 * MIN - 30 * 1000 }) // 30 秒後的 timer 剛好落在歸零後 30 分鐘整
  await exact.advance(30 * 1000)
  assert.equal(exact.state.fetchCalls, 1, '剛好 30 分鐘整仍要輪詢')
  exact.watcher.stop()
  const late = makeEnv({ params: { ...base }, now: T0 + 30 * MIN - 30 * 1000 + 1 }) // timer 落在 30 分鐘 + 1 毫秒
  await late.advance(30 * 1000)
  assert.equal(late.state.fetchCalls, 0, '30 分鐘 + 1 毫秒不可再送請求')
  late.watcher.stop()
})

test('輪詢器：timer 觸發時狀態已被呼叫端改成 drafting now（沒有呼叫 reschedule）→ 不送請求', async () => {
  const env = makeEnv({ params: { ...base }, now: T0 - 20 * MIN })
  assert.equal(pending(env), 1)
  env.state.params.status = 'drafting now' // 呼叫端更新了狀態，但還沒呼叫 reschedule
  await env.advance(40 * 1000)
  assert.equal(env.state.fetchCalls, 0)
  env.watcher.stop()
})

test('輪詢器：讀到 drafting now 就通知並停止，不再多打（即使 React 還沒把新狀態傳進 getParams）', async () => {
  const env = makeEnv({ params: { ...base }, now: T0 - 20 * MIN, fetchImpl: (s) => (s.now >= T0 - 15 * MIN ? 'drafting now' : 'pre-draft') })
  await env.advance(10 * MIN) // 前 5 分鐘 pre-draft，之後變成 drafting now
  const calls = env.state.fetchCalls
  assert.deepEqual(env.state.statuses.slice(-1), ['drafting now'])
  assert.equal(pending(env), 0)
  await env.advance(30 * MIN)
  assert.equal(env.state.fetchCalls, calls) // 之後完全不再打
  // 呼叫端稍後把狀態更新成 drafting now：仍然不輪詢
  env.state.params.status = 'drafting now'
  env.watcher.reschedule()
  assert.equal(pending(env), 0)
  env.watcher.stop()
})

test('輪詢器：分頁在背景時不打 API，回到前景在窗口內立刻補抓一次', async () => {
  const env = makeEnv({ params: { ...base }, now: T0 - 10 * MIN })
  await env.setHidden(true)
  assert.equal(pending(env), 0)
  await env.advance(5 * MIN)
  assert.equal(env.state.fetchCalls, 0)
  await env.setHidden(false)
  assert.equal(env.state.fetchCalls, 1) // 立刻補抓
  assert.equal(pending(env), 1) // 並重新排程
  env.watcher.stop()
})

test('輪詢器：回到前景但還沒進窗口，不打 API、只重新排程', async () => {
  const env = makeEnv({ params: { ...base }, now: T0 - 3 * 60 * MIN })
  await env.setHidden(true)
  await env.setHidden(false)
  assert.equal(env.state.fetchCalls, 0)
  assert.equal(pending(env), 1)
  env.watcher.stop()
})

test('輪詢器：401／403／404 永久停止；其他錯誤（連線失敗）下一輪再試', async () => {
  let failWith = { status: 403 }
  const env = makeEnv({ params: { ...base }, now: T0 - 10 * MIN, fetchImpl: () => { throw Object.assign(new Error('x'), failWith) } })
  await env.advance(30 * 1000)
  assert.equal(env.state.fetchCalls, 1)
  await env.advance(5 * MIN)
  assert.equal(env.state.fetchCalls, 1) // 停了
  env.watcher.stop()

  failWith = { status: 0 }
  const env2 = makeEnv({ params: { ...base }, now: T0 - 10 * MIN, fetchImpl: () => { throw Object.assign(new Error('x'), failWith) } })
  await env2.advance(30 * 1000)
  await env2.advance(30 * 1000)
  assert.equal(env2.state.fetchCalls, 2) // 繼續試
  env2.watcher.stop()
})

test('輪詢器：同時只有一個請求在途（請求很慢時不會疊請求）', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const env = makeEnv({ params: { ...base }, now: T0 - 10 * MIN, fetchImpl: () => gate })
  await env.advance(30 * 1000)
  assert.equal(env.state.fetchCalls, 1)
  await env.advance(5 * MIN) // 請求卡住：這段時間不會再發
  assert.equal(env.state.fetchCalls, 1)
  release('pre-draft')
  await env.flush()
  await env.advance(30 * 1000)
  assert.equal(env.state.fetchCalls, 2)
  env.watcher.stop()
})

test('輪詢器：選秀時間被改過，reschedule 後依新時間重算（往後改就不打了）', async () => {
  const env = makeEnv({ params: { ...base }, now: T0 - 10 * MIN })
  assert.equal(pending(env), 1)
  env.state.params.draftTime = new Date(T0 + 48 * 60 * MIN).toISOString()
  env.watcher.reschedule()
  await env.advance(5 * MIN)
  assert.equal(env.state.fetchCalls, 0)
  env.watcher.stop()
})

test('輪詢器：stop 之後沒有計時器、也不再回應 visibilitychange', async () => {
  const env = makeEnv({ params: { ...base }, now: T0 - 10 * MIN })
  env.watcher.stop()
  assert.equal(pending(env), 0)
  assert.equal(env.state.listeners.visibilitychange.size, 0)
  await env.setHidden(false)
  assert.equal(env.state.fetchCalls, 0)
})

test('輪詢器：不是 Live Draft 或狀態不是 pre-draft 時一開始就沒有計時器', () => {
  const a = makeEnv({ params: { ...base, draftType: 'Auto Draft' }, now: T0 - 10 * MIN })
  assert.equal(pending(a), 0)
  a.watcher.stop()
  const b = makeEnv({ params: { ...base, status: 'drafting now' }, now: T0 - 10 * MIN })
  assert.equal(pending(b), 0)
  b.watcher.stop()
})
