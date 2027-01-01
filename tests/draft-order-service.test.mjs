import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// #503、#511：產生選秀順序依「選秀順位方式」（S型／順序／盟主決定）算整份序列；選秀開始前調整順位的伺服器端流程。
//   資料庫的 draft_init／draft_reorder 是 RPC（這裡用假的 rpc 回應，並記下收到的參數）；條件檢查本身在資料庫函式裡（見 draft-order-migration.test.mjs）。
const db = installFakeDb()
after(() => db.restore())
const { initDraft, reorderDraft } = await import('../src/lib/server/domains/draft/index.js')
const { resetReorderRpcProbe } = await import('../src/lib/server/domains/draft/service.js')
const { getActiveRosterLimit } = await import('../src/lib/shared/rosterSlots.js')
const { validateDraftSequence, sequenceToRounds } = await import('../src/lib/shared/draftSequence.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const M = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`)
const ROSTER = { C: 1, '1B': 1, '2B': 1, SP: 2, BN: 3, NA: 2 }
const ROUNDS = getActiveRosterLimit(ROSTER)

let rpcCalls
function setup({ orderType, columnMissing = false, picks = 0 } = {}) {
  rpcCalls = []
  db.calls.length = 0
  resetReorderRpcProbe()
  const settings = { league_id: L, league_name: '測試聯盟', roster_positions: ROSTER, live_draft_time: null, live_draft_pick_time: '1 Minute' }
  if (!columnMissing) settings.draft_order_type = orderType
  db.tables = {
    draft_picks: Array.from({ length: picks }, (_, i) => ({ pick_id: `p${i}`, league_id: L, pick_number: i + 1 })),
    league_finalized_status: [{ id: 1, league_id: L }],
    league_members: M.map((id, i) => ({ league_id: L, manager_id: id, nickname: `隊${i + 1}`, joined_at: `2027-01-0${i + 1}` })),
    league_settings: [settings],
  }
  db.rpc = {
    draft_init: (b) => { rpcCalls.push({ fn: 'draft_init', body: b }); return { ok: true, total_picks: b.p_total_rounds * b.p_manager_order.length } },
    draft_reorder: (b) => { rpcCalls.push({ fn: 'draft_reorder', body: b }); return { ok: true, teams: b.p_manager_order.length, rounds: ROUNDS } },
    notify_one: (b) => { rpcCalls.push({ fn: 'notify_one', body: b }); return null },
  }
}
const run = (fn) => quiet(() => requestScope(fn))
const init = () => rpcCalls.find((c) => c.fn === 'draft_init').body
const notifications = () => rpcCalls.filter((c) => c.fn === 'notify_one').map((c) => c.body)

beforeEach(() => setup())

test('initDraft（S型，預設）：不送 p_pick_sequence，與 20270172 之前的三個參數完全相同', async () => {
  setup({ orderType: 'snake' })
  const out = await run(() => initDraft(L))
  const body = init()
  assert.deepEqual(Object.keys(body).sort(), ['p_league_id', 'p_manager_order', 'p_total_rounds'])
  assert.equal(body.p_total_rounds, ROUNDS)
  assert.deepEqual([...body.p_manager_order].sort(), [...M].sort())
  assert.equal(out.order_type, 'snake')
  assert.equal(out.total_picks, ROUNDS * 6)
})

test('initDraft：舊資料沒有 draft_order_type 欄位（migration 還沒套用）也當S型，不送序列', async () => {
  setup({ columnMissing: true })
  await run(() => initDraft(L))
  assert.equal('p_pick_sequence' in init(), false)
})

test('initDraft（順序）：送整份序列，每一輪都等於 p_manager_order', async () => {
  setup({ orderType: 'linear' })
  await run(() => initDraft(L))
  const { p_manager_order: order, p_pick_sequence: seq } = init()
  assert.equal(seq.length, ROUNDS * 6)
  for (const r of sequenceToRounds(seq, 6)) assert.deepEqual(r, order)
})

test('initDraft（盟主決定，盟主還沒排＝預設S型）：不送 p_pick_sequence（資料庫用S型公式），order_type 回 commissioner', async () => {
  setup({ orderType: 'commissioner' })
  const out = await run(() => initDraft(L))
  const body = init()
  assert.deepEqual(Object.keys(body).sort(), ['p_league_id', 'p_manager_order', 'p_total_rounds'])
  assert.equal(out.order_type, 'commissioner')
  assert.deepEqual([...body.p_manager_order].sort(), [...M].sort())
})

test('initDraft：第 1 輪的基準順序是隨機洗牌（用不同次數驗證不是固定的加入順序）', async () => {
  const orders = new Set()
  for (let i = 0; i < 12; i++) {
    setup({ orderType: 'snake' })
    await run(() => initDraft(L))
    orders.add(init().p_manager_order.join(','))
  }
  assert.ok(orders.size > 1, '12 次產生不可能每次都是同一個順序')
  assert.ok(![...orders].every((o) => o === M.join(',')), '不能一直等於加入順序')
})

test('initDraft：已經有籤表就拒絕（DRAFT_EXISTS），不呼叫 draft_init', async () => {
  setup({ orderType: 'linear', picks: 3 })
  await assert.rejects(run(() => initDraft(L)), (e) => e.status === 400 && e.extra?.code === 'DRAFT_EXISTS')
  assert.equal(rpcCalls.filter((c) => c.fn === 'draft_init').length, 0)
})

test('initDraft：資料庫函式回 ok:false 時丟出同樣的狀態碼與訊息', async () => {
  setup({ orderType: 'linear' })
  db.rpc.draft_init = () => ({ ok: false, status: 400, error: '第 2 輪不是每位玩家剛好一次' })
  await assert.rejects(run(() => initDraft(L)), (e) => e.status === 400 && /第 2 輪/.test(e.message))
})

test('reorderDraft：驗證輸入（不是陣列、空、非 uuid、重複、太多）一律 400，不呼叫資料庫', async () => {
  setup({ orderType: 'snake' })
  const bad = [undefined, null, 'x', [], ['not-a-uuid'], [M[0], M[0]], Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)]
  for (const managerOrder of bad) {
    await assert.rejects(run(() => reorderDraft(L, M[0], { managerOrder })), (e) => e.status === 400, JSON.stringify(managerOrder)?.slice(0, 40))
  }
  assert.equal(rpcCalls.filter((c) => c.fn === 'draft_reorder').length, 0)
})

test('reorderDraft：只送第 1 輪順序（不送整份序列）；通知所有成員但不通知操作的人；通知種類 draft、可去重', async () => {
  setup({ orderType: 'snake', picks: 6 * ROUNDS })
  const order = [M[2], M[0], M[1], M[3], M[4], M[5]]
  const out = await run(() => reorderDraft(L, M[0], { managerOrder: order }))
  const call = rpcCalls.find((c) => c.fn === 'draft_reorder').body
  assert.deepEqual(call, { p_league_id: L, p_manager_order: order })
  assert.equal(out.message, '選秀順位已更新')
  const ns = notifications()
  assert.deepEqual(ns.map((n) => n.p_manager).sort(), M.slice(1).sort(), '通知所有成員，除了操作的人')
  assert.ok(ns.every((n) => n.p_kind === 'draft' && n.p_league === L && /選秀順位已調整/.test(n.p_title) && n.p_link === `/league/${L}/league_settings`))
  assert.ok(ns.every((n) => /^draft-order:/.test(n.p_dedupe)))
  assert.equal(new Set(ns.map((n) => n.p_dedupe)).size, 1, '同一份新順序只有一種去重鍵')
  // 不同的新順序 → 不同的去重鍵
  rpcCalls.length = 0
  await run(() => reorderDraft(L, M[0], { managerOrder: [...order].reverse() }))
  assert.notEqual(notifications()[0].p_dedupe, ns[0].p_dedupe)
})

// #519：通知去重鍵。以前只看順序內容，A → B → 又改回 A 時第三次與第一次的鍵相同、成員不會再收到通知。
// 這裡的假資料庫是有狀態的：draft_reorder 會真的改第 1 輪，並寫下遞增的 draft_order_decided_at（與資料庫函式一樣）。
function statefulReorder(initial) {
  let clock = 0
  const round1 = initial.map((id, i) => ({ pick_id: `r1-${i}`, league_id: L, round_number: 1, pick_number: i + 1, manager_id: id }))
  db.tables.draft_picks = round1
  db.rpc.draft_reorder = (b) => {
    rpcCalls.push({ fn: 'draft_reorder', body: b })
    b.p_manager_order.forEach((id, i) => { round1[i].manager_id = id })
    clock += 1
    db.tables.league_settings[0].draft_order_decided_at = `2027-02-01T00:00:${String(clock).padStart(2, '0')}.000Z`
    return { ok: true, teams: b.p_manager_order.length, rounds: ROUNDS }
  }
}

test('reorderDraft（舊函式相容路徑，migration 20270173 之前）：順位 A → B → A → B，每一次真的有改變的儲存都會通知（去重鍵含儲存時間，互不相同）', async () => {
  setup({ orderType: 'commissioner' })
  const A = [...M]
  const B = [M[1], M[0], ...M.slice(2)]
  statefulReorder(A)
  const keys = []
  for (const order of [B, A, B, A]) {
    rpcCalls.length = 0
    const out = await run(() => reorderDraft(L, M[0], { managerOrder: order }))
    const ns = notifications()
    assert.equal(ns.length, 5, '所有成員除了操作的人都收到通知')
    assert.equal(out.notified, 5)
    assert.equal(new Set(ns.map((n) => n.p_dedupe)).size, 1, '同一次儲存的鍵相同（每位成員各一則，不會重複）')
    keys.push(ns[0].p_dedupe)
  }
  assert.equal(new Set(keys).size, 4, '第三次（B）不能與第一次（B）的鍵相同，第四次（A）也不能與第二次（A）相同')
  assert.ok(keys.every((k) => /^draft-order:/.test(k)))
})

test('reorderDraft（舊函式相容路徑）：同一份順序重複送出（順序沒有變）不通知，但仍呼叫資料庫（冪等）', async () => {
  setup({ orderType: 'commissioner' })
  const B = [M[1], M[0], ...M.slice(2)]
  statefulReorder(M)
  await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  rpcCalls.length = 0
  const out = await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  assert.equal(rpcCalls.filter((c) => c.fn === 'draft_reorder').length, 1)
  assert.equal(notifications().length, 0, '順序沒有變：不通知')
  assert.equal(out.notified, 0)
  assert.equal(out.unchanged, true)
})

test('reorderDraft（舊函式相容路徑）：讀不到資料庫寫下的儲存時間（欄位不存在）時，改用呼叫當下的時間當去重鍵', async () => {
  setup({ orderType: 'snake', picks: 6 * ROUNDS })
  const before = Date.now()
  await run(() => reorderDraft(L, M[0], { managerOrder: [M[1], M[0], ...M.slice(2)] }))
  const key = notifications()[0].p_dedupe
  const stamp = Number(key.split(':').at(-1))
  assert.ok(stamp >= before && stamp <= Date.now(), key)
})

test('reorderDraft：資料庫拒絕（已有人選過、不是選秀前…）時丟出該狀態碼與 code，且不通知', async () => {
  setup({ orderType: 'linear', picks: 12 })
  db.rpc.draft_reorder = () => ({ ok: false, status: 400, error: '已經有球員被選走，不能再調整選秀順位', code: 'DRAFT_STARTED' })
  await assert.rejects(run(() => reorderDraft(L, M[0], { managerOrder: M })), (e) => e.status === 400 && e.extra?.code === 'DRAFT_STARTED')
  assert.equal(notifications().length, 0)
})

test('reorderDraft：通知失敗不影響調整結果', async () => {
  setup({ orderType: 'snake', picks: 6 * ROUNDS })
  db.rpc.notify_one = () => { throw new Error('boom') }
  const out = await run(() => reorderDraft(L, M[0], { managerOrder: M }))
  assert.equal(out.message, '選秀順位已更新')
  assert.equal(out.notified, 0)
})

test('route：與 draft/init 同一套（requireSelf、checkLeagueRole）、只呼叫 reorderDraft、沒有重新亂排（reshuffle）參數', () => {
  const src = readFileSync(new URL('../src/app/api/league/[leagueId]/draft/order/route.js', import.meta.url), 'utf8')
  assert.match(src, /requireSelf\(claimed\)/)
  assert.match(src, /checkLeagueRole\(managerId, leagueId\)/)
  assert.match(src, /reorderDraft\(leagueId, managerId, \{ managerOrder, rounds \}\)/)
  assert.doesNotMatch(src, /reshuffle/)
  assert.match(src, /label: 'draft\/order'/)
  const init = readFileSync(new URL('../src/app/api/league/[leagueId]/draft/init/route.js', import.meta.url), 'utf8')
  for (const needle of ['requireSelf(claimed)', 'checkLeagueRole(managerId, leagueId)']) assert.ok(init.includes(needle) && src.includes(needle), needle)
})

test('客戶端：reorderDraft 打 /draft/order，只送 managerOrder', async () => {
  const { reorderDraft: clientReorder } = await import('../src/lib/client/api/draft.js')
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ success: true }) } }
  await clientReorder(L, 'me', { managerOrder: M })
  assert.equal(calls[0].url, `/api/league/${L}/draft/order`)
  assert.deepEqual(calls[0].body, { managerId: 'me', managerOrder: M })
})
