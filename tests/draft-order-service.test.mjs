import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// #503：產生選秀順序依「選秀順位方式」算整份序列；選秀開始前調整順位的伺服器端流程。
//   資料庫的 draft_init／draft_reorder 是 RPC（這裡用假的 rpc 回應，並記下收到的參數）；條件檢查本身在資料庫函式裡（見 draft-order-migration.test.mjs）。
const db = installFakeDb()
after(() => db.restore())
const { initDraft, reorderDraft } = await import('../src/lib/server/domains/draft/index.js')
const { getActiveRosterLimit } = await import('../src/lib/shared/rosterSlots.js')
const { validateDraftSequence, sequenceToRounds } = await import('../src/lib/shared/draftSequence.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const M = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`)
const ROSTER = { C: 1, '1B': 1, '2B': 1, SP: 2, BN: 3, NA: 2 }
const ROUNDS = getActiveRosterLimit(ROSTER)

let rpcCalls
function setup({ orderType, columnMissing = false, picks = 0 } = {}) {
  rpcCalls = []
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

test('initDraft（蛇形，預設）：不送 p_pick_sequence，與 20270172 之前的三個參數完全相同', async () => {
  setup({ orderType: 'snake' })
  const out = await run(() => initDraft(L))
  const body = init()
  assert.deepEqual(Object.keys(body).sort(), ['p_league_id', 'p_manager_order', 'p_total_rounds'])
  assert.equal(body.p_total_rounds, ROUNDS)
  assert.deepEqual([...body.p_manager_order].sort(), [...M].sort())
  assert.equal(out.order_type, 'snake')
  assert.equal(out.total_picks, ROUNDS * 6)
})

test('initDraft：舊資料沒有 draft_order_type 欄位（migration 還沒套用）也當蛇形，不送序列', async () => {
  setup({ columnMissing: true })
  await run(() => initDraft(L))
  assert.equal('p_pick_sequence' in init(), false)
})

test('initDraft（線性）：送整份序列，每一輪都等於 p_manager_order', async () => {
  setup({ orderType: 'linear' })
  await run(() => initDraft(L))
  const { p_manager_order: order, p_pick_sequence: seq } = init()
  assert.equal(seq.length, ROUNDS * 6)
  for (const r of sequenceToRounds(seq, 6)) assert.deepEqual(r, order)
})

test('initDraft（每輪隨機）：第 1 輪＝p_manager_order，每輪每位玩家一次，各輪不全相同', async () => {
  setup({ orderType: 'random' })
  await run(() => initDraft(L))
  const { p_manager_order: order, p_pick_sequence: seq } = init()
  assert.equal(validateDraftSequence({ sequence: seq, members: M, rounds: ROUNDS }), '')
  const rs = sequenceToRounds(seq, 6)
  assert.deepEqual(rs[0], order)
  assert.ok(new Set(rs.map((r) => r.join(','))).size > 1, '每輪隨機：不可能每一輪都相同')
})

test('initDraft：已經有籤表就拒絕（DRAFT_EXISTS），不呼叫 draft_init', async () => {
  setup({ orderType: 'linear', picks: 3 })
  await assert.rejects(run(() => initDraft(L)), (e) => e.status === 400 && e.extra?.code === 'DRAFT_EXISTS')
  assert.equal(rpcCalls.filter((c) => c.fn === 'draft_init').length, 0)
})

test('initDraft：資料庫函式回 ok:false 時丟出同樣的狀態碼與訊息', async () => {
  setup({ orderType: 'random' })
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

test('重新亂排：只有「每輪隨機」可以；蛇形、線性回 400 且不呼叫資料庫', async () => {
  for (const orderType of ['snake', 'linear']) {
    setup({ orderType, picks: 6 * ROUNDS })
    await assert.rejects(run(() => reorderDraft(L, M[0], { reshuffle: true })), (e) => e.status === 400 && /每輪隨機/.test(e.message), orderType)
    assert.equal(rpcCalls.filter((c) => c.fn === 'draft_reorder').length, 0)
  }
})

test('重新亂排（每輪隨機）：送整份新序列（長度＝目前籤表、每輪每人一次），p_manager_order＝新序列的第 1 輪', async () => {
  setup({ orderType: 'random', picks: 6 * ROUNDS })
  const out = await run(() => reorderDraft(L, M[0], { reshuffle: true }))
  const { p_manager_order: order, p_pick_sequence: seq } = rpcCalls.find((c) => c.fn === 'draft_reorder').body
  assert.equal(validateDraftSequence({ sequence: seq, members: M, rounds: ROUNDS }), '')
  assert.deepEqual(seq.slice(0, 6), order)
  assert.equal(out.message, '已重新亂排選秀順位')
  assert.ok(notifications().every((n) => /重新亂排/.test(n.p_body)))
})

test('重新亂排：還沒有籤表回 400（NO_ORDER）；籤表筆數不是隊數的整數倍回 409', async () => {
  setup({ orderType: 'random', picks: 0 })
  await assert.rejects(run(() => reorderDraft(L, M[0], { reshuffle: true })), (e) => e.status === 400 && e.extra?.code === 'NO_ORDER')
  setup({ orderType: 'random', picks: 7 })
  await assert.rejects(run(() => reorderDraft(L, M[0], { reshuffle: true })), (e) => e.status === 409)
})

test('route：與 draft/init 同一套（requireSelf、checkLeagueRole）、只呼叫 reorderDraft、reshuffle 必須是 true 才算', () => {
  const src = readFileSync(new URL('../src/app/api/league/[leagueId]/draft/order/route.js', import.meta.url), 'utf8')
  assert.match(src, /requireSelf\(claimed\)/)
  assert.match(src, /checkLeagueRole\(managerId, leagueId\)/)
  assert.match(src, /reorderDraft\(leagueId, managerId, \{ managerOrder, reshuffle: reshuffle === true \}\)/)
  assert.match(src, /label: 'draft\/order'/)
  const init = readFileSync(new URL('../src/app/api/league/[leagueId]/draft/init/route.js', import.meta.url), 'utf8')
  for (const needle of ['requireSelf(claimed)', 'checkLeagueRole(managerId, leagueId)']) assert.ok(init.includes(needle) && src.includes(needle), needle)
})

test('客戶端：reorderDraft 打 /draft/order；重新亂排送 reshuffle、不送 managerOrder', async () => {
  const { reorderDraft: clientReorder } = await import('../src/lib/client/api/draft.js')
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ success: true }) } }
  await clientReorder(L, 'me', { managerOrder: M })
  await clientReorder(L, 'me', { reshuffle: true })
  assert.equal(calls[0].url, `/api/league/${L}/draft/order`)
  assert.deepEqual(calls[0].body, { managerId: 'me', managerOrder: M })
  assert.deepEqual(calls[1].body, { managerId: 'me', reshuffle: true })
})
