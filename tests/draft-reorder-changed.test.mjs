import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// #521（必修 1）：順位調整通知「有沒有改變」與「儲存時間」由資料庫 draft_reorder 在交易鎖內算好回傳（migration 20270173）。
//   以前網站分三次查詢（讀舊順序 → RPC → 讀儲存時間），兩個請求交錯時會重複通知或漏通知。
//   這裡的假資料庫函式模擬真的 draft_reorder：同一把鎖讓請求一前一後原子地執行、在鎖內比較修改前後、用遞增的儲存時間。
const db = installFakeDb()
after(() => db.restore())
const { reorderDraft } = await import('../src/lib/server/domains/draft/index.js')
const { resetReorderRpcProbe } = await import('../src/lib/server/domains/draft/service.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const M = Array.from({ length: 6 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`)
const A = [...M]
const B = [M[1], M[0], ...M.slice(2)]
const C = [M[2], M[1], M[0], ...M.slice(3)]
const ROUNDS = 3
const pad = (n) => String(n).padStart(2, '0')

let rpcCalls
let state
beforeEach(() => {
  rpcCalls = []
  db.calls.length = 0
  resetReorderRpcProbe()
  db.tables = {
    league_members: M.map((id, i) => ({ league_id: L, manager_id: id, nickname: `隊${i + 1}`, joined_at: `2027-01-0${i + 1}` })),
    league_settings: [{ league_id: L, league_name: '測試聯盟' }],
    draft_picks: [],
  }
  db.rpc = {
    notify_one: (b) => { rpcCalls.push({ fn: 'notify_one', body: b }); return null },
  }
})

/** 新版 draft_reorder 的假函式（migration 20270173）：請求依序在「鎖」內原子執行，回傳 changed／saved_at */
function installNewFunction(initial, { jitter = null } = {}) {
  state = { first: [...initial], clock: 0, transitions: 0, executed: [] }
  let lock = Promise.resolve()
  db.rpc.draft_reorder = (b) => {
    rpcCalls.push({ fn: 'draft_reorder', body: b })
    const exec = async () => {
      if (jitter) await new Promise((r) => setTimeout(r, jitter()))
      const prev = [...state.first]
      const changedPicks = prev.reduce((n, id, i) => n + (id !== b.p_manager_order[i] ? 1 : 0), 0)
      state.first = [...b.p_manager_order]
      state.clock += 1
      if (changedPicks > 0) state.transitions += 1
      state.executed.push(b.p_manager_order.join(','))
      return {
        ok: true, teams: 6, rounds: ROUNDS, updated: 6 * ROUNDS,
        changed: changedPicks > 0, changed_picks: changedPicks, saved_at: `2027-02-01 00:00:${pad(state.clock)}.000001+00`, previous_first_round: prev,
      }
    }
    const p = lock.then(exec)
    lock = p.catch(() => {})
    return p
  }
}

/** 舊版函式（migration 20270173 之前）：不回 changed；順序存在資料庫裡，供網站先讀舊順序 */
function installOldFunction(initial) {
  state = { first: [...initial], clock: 0 }
  const sync = () => { db.tables.draft_picks = state.first.map((id, i) => ({ pick_id: `r1-${i}`, league_id: L, round_number: 1, pick_number: i + 1, manager_id: id })) }
  sync()
  db.rpc.draft_reorder = (b) => {
    rpcCalls.push({ fn: 'draft_reorder', body: b })
    state.first = [...b.p_manager_order]
    state.clock += 1
    sync()
    db.tables.league_settings[0].draft_order_decided_at = `2027-02-01T00:00:${pad(state.clock)}.000Z`
    return { ok: true, teams: 6, rounds: ROUNDS, updated: 6 * ROUNDS }
  }
}

const run = (fn) => quiet(() => requestScope(fn))
const notifications = () => rpcCalls.filter((c) => c.fn === 'notify_one').map((c) => c.body)
const reads = (table) => db.calls.filter((c) => c.table === table && (c.method === 'GET' || c.method === 'HEAD'))
// 讀了哪些欄位（select 參數）：通知用的 league_name 查詢也會讀 league_settings，所以要看欄位
const readsColumn = (table, col) => reads(table).filter((c) => c.params.some(([k, v]) => k === 'select' && v.includes(col)))

test('兩個請求同時把 A 改成 B：只通知一次（後執行的請求看到的修改前已經是 B，沒有改變）', async () => {
  installNewFunction(A, { jitter: () => 2 })
  const [r1, r2] = await run(() => Promise.all([
    reorderDraft(L, M[0], { managerOrder: B }),
    reorderDraft(L, M[0], { managerOrder: B }),
  ]))
  assert.equal(state.transitions, 1)
  assert.equal(notifications().length, 5, '所有成員除了操作的人，只收到一次通知（不是 10 則）')
  const notifying = [r1, r2].filter((r) => r.notified > 0)
  const quiet2 = [r1, r2].filter((r) => r.unchanged === true)
  assert.equal(notifying.length, 1)
  assert.equal(quiet2.length, 1)
  assert.equal(quiet2[0].notified, 0)
})

test('A → B 與另一個請求 B → A 交錯：兩次都是真的改變，都要通知，且沒有 unchanged 的誤判', async () => {
  installNewFunction(A, { jitter: () => 2 })
  const [r1, r2] = await run(() => Promise.all([
    reorderDraft(L, M[0], { managerOrder: B }), // A → B
    reorderDraft(L, M[0], { managerOrder: A }), // B → A（資料庫依序執行：先 A→B，再 B→A）
  ]))
  assert.deepEqual(state.executed, [B.join(','), A.join(',')])
  assert.equal(state.transitions, 2)
  assert.notEqual(r1.unchanged, true)
  assert.notEqual(r2.unchanged, true)
  const ns = notifications()
  assert.equal(ns.length, 10, '兩次真的改變，各通知 5 位成員')
  assert.equal(new Set(ns.map((n) => n.p_dedupe)).size, 2, '兩次儲存的去重鍵不同（含儲存時間），第二次不會被當成重複')
})

test('隨機交錯 200 次：被通知的請求數 ＝ 資料庫裡真的改變順位的次數（不重複、不漏）', async () => {
  let seed = 20270173
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
  const orders = [A, B, C]
  for (let trial = 0; trial < 200; trial++) {
    rpcCalls = []
    resetReorderRpcProbe()
    installNewFunction(A, { jitter: () => Math.floor(rnd() * 4) })
    const n = 2 + Math.floor(rnd() * 4)
    const reqs = Array.from({ length: n }, () => orders[Math.floor(rnd() * orders.length)])
    const results = await run(() => Promise.all(reqs.map((o) => reorderDraft(L, M[0], { managerOrder: o }))))
    const notifying = results.filter((r) => r.notified > 0).length
    assert.equal(notifying, state.transitions, `trial ${trial}: ${reqs.map((o) => o.indexOf(M[0])).join(',')}`)
    assert.equal(notifications().length, 5 * state.transitions)
    for (const r of results) assert.ok((r.notified > 0) !== (r.unchanged === true), '有通知＝有改變；沒有通知＝unchanged')
  }
})

test('新函式：網站不再自己讀舊順序與儲存時間（只有第一次呼叫會探測一次，之後 draft_picks、league_settings 都不查）', async () => {
  installNewFunction(A)
  await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  const afterFirst = reads('draft_picks').length
  assert.ok(afterFirst <= 1, '探測用：第一次呼叫（還不知道資料庫函式是不是新版）最多讀一次舊順序')
  await run(() => reorderDraft(L, M[0], { managerOrder: C }))
  await run(() => reorderDraft(L, M[0], { managerOrder: A }))
  assert.equal(reads('draft_picks').length, afterFirst, '已確定是新函式：不再讀 draft_picks')
  assert.equal(readsColumn('league_settings', 'draft_order_decided_at').length, 0, '儲存時間由函式回傳：不再讀 draft_order_decided_at')
})

test('去重鍵用函式回傳的 saved_at；沒有回 saved_at 時用呼叫當下的時間', async () => {
  installNewFunction(A)
  await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  const key = notifications()[0].p_dedupe
  assert.match(key, /^draft-order:/)
  assert.ok(key.endsWith('2027-02-01 00:00:01.000001+00'), key)
  // 回了 changed 卻沒有 saved_at
  rpcCalls = []
  db.rpc.draft_reorder = () => ({ ok: true, teams: 6, rounds: ROUNDS, changed: true })
  const before = Date.now()
  await run(() => reorderDraft(L, M[0], { managerOrder: C }))
  const stamp = Number(notifications()[0].p_dedupe.split(':').at(-1))
  assert.ok(stamp >= before && stamp <= Date.now())
})

test('changed 為 false：不通知、回 unchanged，原有欄位（teams、rounds）保留', async () => {
  installNewFunction(A)
  const out = await run(() => reorderDraft(L, M[0], { managerOrder: A }))
  assert.equal(notifications().length, 0)
  assert.equal(out.unchanged, true)
  assert.equal(out.notified, 0)
  assert.equal(out.teams, 6)
  assert.equal(out.rounds, ROUNDS)
})

test('舊函式相容（migration 還沒套用）：回傳沒有 changed → 先讀舊順序、事後讀儲存時間；順序沒變不通知', async () => {
  installOldFunction(A)
  await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  assert.equal(notifications().length, 5)
  assert.ok(reads('draft_picks').length >= 1, '舊做法讀了舊順序')
  assert.ok(readsColumn('league_settings', 'draft_order_decided_at').length >= 1, '舊做法事後讀 draft_order_decided_at')
  rpcCalls = []
  await run(() => reorderDraft(L, M[0], { managerOrder: B })) // 同一份順序重送
  assert.equal(notifications().length, 0)
})

test('舊函式：每次呼叫都還是先讀舊順序（因為還不能確定函式已升級）', async () => {
  installOldFunction(A)
  await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  const n1 = reads('draft_picks').length
  await run(() => reorderDraft(L, M[0], { managerOrder: C }))
  assert.ok(reads('draft_picks').length > n1)
})

test('新函式之後又還原成舊函式（rollback）：不丟錯，當作有改變多通知一次，之後回到舊做法', async () => {
  installNewFunction(A)
  await run(() => reorderDraft(L, M[0], { managerOrder: B })) // 探測到新函式
  rpcCalls = []
  installOldFunction(B)
  await run(() => reorderDraft(L, M[0], { managerOrder: C }))
  assert.equal(notifications().length, 5, '沒有舊順序可比，寧可多通知一次')
  rpcCalls = []
  db.calls.length = 0
  await run(() => reorderDraft(L, M[0], { managerOrder: C }))
  assert.ok(reads('draft_picks').length >= 1, '偵測到舊函式後，下一次呼叫恢復先讀舊順序')
  assert.equal(notifications().length, 0)
})

// #521 審查建議：上一個測試是「新版 A→B、還原成舊函式後 B→C」，順位真的有變，看不出「第一次儲存『相同順位』」會怎樣。
// 已知限制（不修）：已經探測為新版時，伺服器不會在呼叫前預讀舊順序（省一次查詢）。rollback 後第一次呼叫打到舊函式，
//   回傳沒有 changed，伺服器這時才知道函式被還原了，但「呼叫前的順序」已經來不及讀——只能保守地當成有改變，這一次若順位其實沒變就會多通知一次。
//   之後已切回舊做法（每次先預讀舊順序再比較），不再多通知。只發生在「rollback 後、每個伺服器執行個體重新探測出舊版之前的儲存（循序操作通常只有第一次；同時送出的請求可能各一次），而且存的是相同順位」，而 rollback 本身是緊急情況，可接受。
//   要消除它只能每次 RPC 前都預讀順位（新版的 changed 仍在鎖內計算，不會重新引入競態，但每次儲存都多一次查詢）或改 migration，兩者都不做（#528 更正理由）。
test('rollback 後第一次儲存相同順位（B→B）：已知限制——多通知一次；第二次起恢復舊版預讀比較不再通知；接著 B→C 正常通知', async () => {
  installNewFunction(A)
  await run(() => reorderDraft(L, M[0], { managerOrder: B })) // 1. 新版 A→B（探測前先預讀一次，之後確定是新版）
  assert.equal(notifications().length, 5, '新版 A→B 有改變，通知 5 位成員（操作者除外）')

  // 確認已探測到新版：同一函式下再存一次 B→B，不再預讀舊順序，且 changed=false 不通知
  rpcCalls = []
  db.calls.length = 0
  const sameOnNew = await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  assert.equal(reads('draft_picks').length, 0, '探測到新版後不再預讀 draft_picks')
  assert.equal(sameOnNew.unchanged, true)
  assert.equal(notifications().length, 0)

  // 2. 資料庫 rollback 至舊函式；現有順位仍是 B
  installOldFunction(B)
  rpcCalls = []
  db.calls.length = 0

  // 3. 第一次儲存 B→B：已知限制，多通知一次（沒有預讀，舊函式又沒回 changed，只能保守地當成有改變）
  const firstSame = await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  assert.equal(reads('draft_picks').length, 0, '這一次沒有預讀舊順序（已探測為新版時不預讀）')
  assert.equal(firstSame.unchanged, undefined, '被當成有改變')
  assert.equal(notifications().length, 5, '已知限制：多通知一次')

  // 4. 第二次儲存 B→B：已恢復舊版預讀比較，不再通知
  rpcCalls = []
  db.calls.length = 0
  const secondSame = await run(() => reorderDraft(L, M[0], { managerOrder: B }))
  assert.ok(reads('draft_picks').length >= 1, '恢復先預讀舊順序')
  assert.equal(secondSame.unchanged, true)
  assert.equal(notifications().length, 0, '不再多通知')

  // 5. B→C：正常通知
  rpcCalls = []
  const toC = await run(() => reorderDraft(L, M[0], { managerOrder: C }))
  assert.equal(notifications().length, 5)
  assert.equal(toC.unchanged, undefined)
})

test('資料庫拒絕（ok:false）：丟出狀態碼與 code，不通知，也不影響探測狀態', async () => {
  installNewFunction(A)
  db.rpc.draft_reorder = () => ({ ok: false, status: 400, error: '已經有球員被選走，不能再調整選秀順位', code: 'DRAFT_STARTED' })
  await assert.rejects(run(() => reorderDraft(L, M[0], { managerOrder: B })), (e) => e.status === 400 && e.extra?.code === 'DRAFT_STARTED')
  assert.equal(notifications().length, 0)
})

// ───────────── migration 20270173 的靜態檢查（函式行為用 PGlite 在本機實跑過，PR 描述有指令與結果）─────────────
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const MIG = read('supabase/migrations/20270173_draft_reorder_changed.sql')
const ROLLBACK = read('supabase/rollbacks/rollback_draft_reorder_changed.sql')
const PREV = read('supabase/migrations/20270172_draft_order_types.sql')
const norm = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const fnBody = (src) => {
  const start = src.indexOf('create or replace function public.draft_reorder(')
  return src.slice(start, src.indexOf('$$;', src.indexOf('as $$', start)) + 3)
}

test('migration 20270173：只 create or replace 同一個簽章（不 drop、不留 overload），security definer、固定 search_path、只有 service_role', () => {
  const body = norm(MIG)
  assert.equal((body.match(/create or replace function public\.draft_reorder\(p_league_id uuid, p_manager_order uuid\[\]\)/g) || []).length, 1)
  assert.doesNotMatch(body, /drop function/i, '簽章不變，不需要 drop（drop 會讓權限被重設）')
  assert.match(fnBody(MIG), /returns jsonb\nlanguage plpgsql\nsecurity definer\nset search_path = public\n/)
  assert.match(MIG, /revoke all on function public\.draft_reorder\(uuid, uuid\[\]\) from public, anon, authenticated;/)
  assert.match(MIG, /grant execute on function public\.draft_reorder\(uuid, uuid\[\]\) to service_role;/)
  assert.doesNotMatch(MIG, /grant[^;]*\bto\b[^;]*\b(anon|authenticated|public)\b/i)
  assert.match(MIG, /notify pgrst, 'reload schema';/)
  assert.match(MIG, /insert into public\.schema_migrations \(version\) values \('20270173_draft_reorder_changed'\) on conflict do nothing;/)
})

test('migration 20270173：回傳 changed、changed_picks、saved_at、previous_first_round，原有欄位保留；changed 由實際改了幾列決定', () => {
  const body = norm(fnBody(MIG))
  for (const key of ["'ok', true", "'teams', v_teams", "'rounds', v_total / v_teams", "'updated', v_total"]) assert.ok(body.includes(key), key)
  assert.ok(body.includes("'changed', v_changed > 0"), 'changed 不能是常數')
  assert.ok(body.includes("'changed_picks', v_changed"))
  assert.ok(body.includes("'saved_at', v_saved::text"))
  assert.ok(body.includes("'previous_first_round', to_jsonb(v_prev)"))
  assert.ok(body.includes('and dp.manager_id is distinct from x.new_manager'), '只更新真的會變的列')
  assert.ok(body.includes('get diagnostics v_changed = row_count'))
})

test('migration 20270173：鎖在任何讀寫之前；驗證失敗的 return 都在設定 draft_order_decided_at 之前；儲存時間用 clock_timestamp()', () => {
  const body = norm(fnBody(MIG))
  const lock = "perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0))"
  assert.ok(body.includes(lock))
  assert.doesNotMatch(body.slice(0, body.indexOf(lock)), /\b(insert into|update|delete from|from draft_picks|from league_)\b/i)
  const setAt = body.indexOf('update league_settings set draft_order_decided_at = clock_timestamp()')
  assert.ok(setAt > 0, '用 clock_timestamp()（交易開始時間 now() 在兩個依序執行的請求之間可能反過來）')
  assert.doesNotMatch(body, /draft_order_decided_at = now\(\)/)
  for (const code of ["'NOT_PRE_DRAFT'", "'NO_ORDER'", "'DRAFT_STARTED'", '不一致，請先處理後再調整', '順位的成員必須與聯盟成員完全相同']) {
    assert.ok(body.includes(code) && body.indexOf(code) < setAt, code)
  }
  assert.ok(body.indexOf('update draft_picks dp') < setAt, '先更新籤表，再設定儲存時間（同一個交易）')
  assert.ok(setAt < body.indexOf("return jsonb_build_object( 'ok', true"))
})

test('migration 20270173：snake／commissioner 其他輪依 S型、linear 每輪同順序的公式與 20270172 相同', () => {
  const linear = 'p_manager_order[((q.pick_number - 1) % v_teams) + 1]'
  const snake = 'p_manager_order[case when q.round_number % 2 = 0 then v_teams - ((q.pick_number - 1) % v_teams) else ((q.pick_number - 1) % v_teams) + 1 end]'
  assert.ok(norm(MIG).includes(linear))
  assert.ok(norm(MIG).includes(snake))
  // 20270172 用 dp. 當別名，其餘公式相同
  assert.ok(norm(PREV).includes(linear.replace('q.', 'dp.')))
  assert.ok(norm(PREV).includes(snake.replace(/q\./g, 'dp.')))
})

test('rollback 20270173：draft_reorder 還原成 20270172 的函式本體（逐字相同）、權限不變、刪登記、notify；可重複執行', () => {
  assert.equal(norm(fnBody(ROLLBACK)), norm(fnBody(PREV)))
  assert.match(ROLLBACK, /revoke all on function public\.draft_reorder\(uuid, uuid\[\]\) from public, anon, authenticated;/)
  assert.match(ROLLBACK, /grant execute on function public\.draft_reorder\(uuid, uuid\[\]\) to service_role;/)
  assert.match(ROLLBACK, /delete from public\.schema_migrations where version = '20270173_draft_reorder_changed';/)
  assert.match(ROLLBACK, /notify pgrst, 'reload schema';/)
  assert.doesNotMatch(norm(ROLLBACK), /drop function/i)
  assert.doesNotMatch(norm(fnBody(ROLLBACK)), /changed|saved_at|clock_timestamp/)
})

test('伺服器：reorderDraft 依函式回傳的 changed／saved_at 決定通知（原始碼接線）', () => {
  const src = read('src/lib/server/domains/draft/service.js')
  assert.match(src, /typeof result\.changed === 'boolean'/)
  assert.match(src, /changed = result\.changed/)
  assert.match(src, /result\.saved_at/)
  assert.match(src, /reorderRpcReportsChange/)
  assert.match(src, /if \(!changed\)/)
})
