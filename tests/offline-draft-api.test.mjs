// #503／#511 手動登錄選秀 P4：offlineDraft 領域（讀取、開始、儲存、送出、放棄）與通知、路由權限、設定鎖定接上草稿狀態。
// 資料庫函式用假的 rpc 回應（記下收到的參數）；函式本身的行為見 offline-draft-functions.test.mjs。
import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
const db = installFakeDb()
after(() => db.restore())
const svc = await import('../src/lib/server/domains/offlineDraft/index.js')
const { buildDraftSequence } = await import('../src/lib/shared/draftSequence.js')
const run = (fn) => quiet(() => requestScope(fn))

const L = '00000000-0000-4000-8000-0000000000cc'
const M = Array.from({ length: 4 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`)
const D = '00000000-0000-4000-8000-0000000000dd'
const P = Array.from({ length: 12 }, (_, i) => `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`)
const ROSTER = { C: 1, BN: 2, NA: 1 } // 每隊 3 人

let calls
function setup({ picks = [], draftType = 'Manual Entry', orderType = 'snake', row = null, entries = [], deadline = null, start = '2030.3.28' } = {}) {
  calls = []
  db.calls.length = 0
  db.tables = {
    league_settings: [{ league_id: L, league_name: 'ZZ 聯盟', draft_type: draftType, draft_order_type: orderType, roster_positions: ROSTER, manual_draft_deadline: deadline, start_scoring_on: start }],
    league_statuses: [{ league_id: L, status: 'pre-draft' }],
    league_members: M.map((id, i) => ({ league_id: L, manager_id: id, nickname: `ZZ 隊 ${i + 1}`, role: i === 0 ? 'Commissioner' : i === 1 ? 'Co-Commissioner' : 'member', joined_at: `2027-01-0${i + 1}` })),
    league_offline_drafts: row ? [{ league_id: L, ...row }] : [],
    draft_picks: picks.map((p) => ({ league_id: L, ...p })),
    player_list: P.map((id, i) => ({ player_id: id, name: `ZZ 球員${i}`, team: '測試隊', identity: i === 0 ? 'foreigner' : 'local' })),
    league_offline_draft_entries: entries.map((e) => ({ draft_id: D, manager_id: e.managerId, slot: e.slot, player_id: e.playerId })),
  }
  const rec = (fn, out) => (b) => { calls.push({ fn, body: b }); return typeof out === 'function' ? out(b) : out }
  db.rpc = {
    offline_draft_start: rec('start', { ok: true, draftId: D, revision: 1, rounds: 3, teams: 4 }),
    offline_draft_save: rec('save', (b) => ({ ok: true, draftId: b.p_draft_id, revision: b.p_revision + 1, savedAt: '2027-01-01T00:00:00Z' })),
    offline_draft_submit: rec('submit', { ok: true, draftId: D, revision: 2, picks: 12 }),
    offline_draft_discard: rec('discard', { ok: true }),
    notify_one: rec('notify', null),
  }
}
const notes = () => calls.filter((c) => c.fn === 'notify').map((c) => c.body)
const draftRow = (extra = {}) => ({ draft_id: D, state: 'draft', rounds: 3, revision: 2, started_at: '2027-01-01T00:00:00Z', updated_at: '2027-01-02T00:00:00Z', submitted_at: null, ...extra })
const someEntries = () => [...[0, 1, 2].map((s) => ({ managerId: M[0], slot: s + 1, playerId: P[s] })), { managerId: M[1], slot: 1, playerId: P[3] }]

beforeEach(() => setup())

// ── 讀取 ──

test('讀取：不是手動登錄、還沒開始都回 state none（附期限、硬停止日、每隊人數）', async () => {
  setup({ draftType: 'Live Draft' })
  const a = await run(() => svc.getOfflineDraft(L, { userId: M[0], role: 'Commissioner' }))
  assert.equal(a.state, 'none'); assert.equal(a.draftType, 'Live Draft'); assert.equal(a.rounds, 3); assert.equal(a.totalTeams, 4)
  assert.ok(!db.calls.some((c) => c.table === 'league_offline_drafts'), '不是手動登錄就不讀草稿表')
  setup({ deadline: '2030-03-20T15:59:00Z' })
  const b = await run(() => svc.getOfflineDraft(L, { userId: M[2], role: 'member' }))
  assert.equal(b.state, 'none'); assert.equal(b.deadline, '2030-03-20T15:59:00Z'); assert.equal(b.overdue, false)
  assert.equal(b.hardStopDate, '2030-03-27'); assert.equal(b.pastHardStop, false)
})

test('讀取（草稿中）：一般成員只看到狀態與完成幾隊；管理員另外拿到 draftId、revision、內容與每隊人數（決定 5.5）', async () => {
  setup({ row: draftRow(), entries: someEntries(), deadline: '2020-01-01T00:00:00Z' })
  const member = await run(() => svc.getOfflineDraft(L, { userId: M[2], role: 'member' }))
  assert.equal(member.state, 'draft'); assert.equal(member.completedTeams, 1); assert.equal(member.overdue, true); assert.equal(member.isAdmin, false)
  for (const k of ['draftId', 'revision', 'entries', 'teams']) assert.ok(!(k in member), k)
  const admin = await run(() => svc.getOfflineDraft(L, { userId: M[1], role: 'Co-Commissioner' }))
  assert.equal(admin.draftId, D); assert.equal(admin.revision, 2); assert.equal(admin.entries.length, 4)
  assert.deepEqual(admin.teams.map((t) => t.count), [3, 1, 0, 0])
  const site = await run(() => svc.getOfflineDraft(L, { userId: 'x', role: null, isSiteAdmin: true }))
  assert.equal(site.draftId, D, '網站管理員也看得到')
})

test('讀取（逐輪）：登錄中只有管理員拿到籤表；已送出時所有成員拿到籤表與球員名稱', async () => {
  const picks = Array.from({ length: 6 }, (_, i) => ({ round_number: i < 3 ? 1 : 2, pick_number: i + 1, manager_id: M[i % 3], player_id: null }))
  setup({ row: draftRow(), entries: someEntries(), picks })
  const member = await run(() => svc.getOfflineDraft(L, { userId: M[2], role: 'member' }))
  assert.ok(!('picks' in member) && !('players' in member))
  const admin = await run(() => svc.getOfflineDraft(L, { userId: M[0], role: 'Commissioner' }))
  assert.deepEqual(admin.picks.map((p) => p.pickNumber), [1, 2, 3, 4, 5, 6])
  assert.equal(admin.picks[4].round, 2); assert.equal(admin.picks[0].nickname, 'ZZ 隊 1')
  assert.equal(admin.draftOrderType, 'snake'); assert.equal(admin.orderDecided, false)
  assert.ok(!('players' in admin))
  const done = picks.map((p, i) => ({ ...p, player_id: P[i] }))
  setup({ row: draftRow({ state: 'submitted' }), picks: done })
  const m2 = await run(() => svc.getOfflineDraft(L, { userId: M[3], role: 'member' }))
  assert.equal(m2.picks[1].playerId, P[1]); assert.equal(m2.players[P[1]].name, 'ZZ 球員1')
  assert.deepEqual(Object.keys(m2.players[P[0]]).sort(), ['identity', 'name', 'team'])
})

// ── 開始登錄 ──

test('開始登錄（S型）：送第 1 輪順序（隨機、剛好是成員）、不送序列；通知其他成員（去重鍵帶 draft_id）', async () => {
  const out = await run(() => svc.startOfflineDraft(L, M[0]))
  assert.equal(out.draftId, D); assert.equal(out.revision, 1)
  const body = calls.find((c) => c.fn === 'start').body
  assert.deepEqual(Object.keys(body).sort(), ['p_actor', 'p_league_id', 'p_manager_order'])
  assert.deepEqual([...body.p_manager_order].sort(), [...M].sort())
  assert.equal(body.p_actor, M[0])
  const n = notes()
  assert.deepEqual(n.map((x) => x.p_manager).sort(), M.slice(1).sort())
  assert.ok(n.every((x) => x.p_kind === 'draft' && x.p_dedupe === `offline-start:${L}:${D}` && x.p_link === `/league/${L}/draft`))
  assert.equal(out.notified, 3)
})

test('開始登錄（順序）：送整份序列，長度＝隊數 × 每隊人數，與網站的序列規則相同', async () => {
  setup({ orderType: 'linear' })
  await run(() => svc.startOfflineDraft(L, M[0]))
  const body = calls.find((c) => c.fn === 'start').body
  assert.equal(body.p_pick_sequence.length, 12)
  assert.deepEqual(body.p_pick_sequence, buildDraftSequence({ type: 'linear', managerOrder: body.p_manager_order, rounds: 3 }))
})

test('開始登錄：已過硬停止（開始計分日前 1 天起）回 409 HARD_STOP，不呼叫資料庫、不通知；開始計分日無法判讀也一樣', async () => {
  for (const start of ['2020.1.2', '下週']) {
    setup({ start })
    await assert.rejects(() => run(() => svc.startOfflineDraft(L, M[0])), (e) => e.status === 409 && e.extra?.code === 'HARD_STOP', start)
    assert.ok(!calls.some((c) => c.fn === 'start' || c.fn === 'notify'), start)
  }
  setup({ start: '2099.1.2' }) // 離硬停止還很久：可以開始
  await run(() => svc.startOfflineDraft(L, M[0]))
  assert.ok(calls.some((c) => c.fn === 'start'))
})

test('開始登錄：不是手動登錄回 409 且不呼叫資料庫；資料庫拒絕時帶代碼、不通知；函式不存在回 503', async () => {
  setup({ draftType: 'Live Draft' })
  await assert.rejects(() => run(() => svc.startOfflineDraft(L, M[0])), (e) => e.status === 409 && e.extra?.code === 'NOT_MANUAL_ENTRY')
  assert.equal(calls.length, 0)
  setup()
  db.rpc.offline_draft_start = () => ({ ok: false, status: 409, error: '請先鎖定隊伍名單，才能開始登錄', code: 'NOT_FINALIZED' })
  await assert.rejects(() => run(() => svc.startOfflineDraft(L, M[0])), (e) => e.status === 409 && e.extra?.code === 'NOT_FINALIZED' && e.message === '請先鎖定隊伍名單，才能開始登錄')
  assert.equal(notes().length, 0)
  db.rpc.offline_draft_start = () => ({ __error: { code: 'PGRST202', message: 'Could not find the function public.offline_draft_start' }, status: 404 })
  await assert.rejects(() => run(() => svc.startOfflineDraft(L, M[0])), (e) => e.status === 503)
})

// ── 儲存 ──

test('儲存：草稿編號、版本、內容格式先檢查（400，不呼叫資料庫）；成功回新版本、不通知', async () => {
  const entries = someEntries()
  for (const bad of [{ revision: 1, entries }, { draftId: 'x', revision: 1, entries }, { draftId: D, revision: 0, entries }, { draftId: D, revision: '1', entries }]) {
    await assert.rejects(() => run(() => svc.saveOfflineDraft(L, M[0], bad)), (e) => e.status === 400)
  }
  await assert.rejects(() => run(() => svc.saveOfflineDraft(L, M[0], { draftId: D, revision: 1, entries: [{ managerId: M[0], slot: '1', playerId: P[0] }] })), (e) => e.status === 400 && e.extra?.code === 'BAD_ENTRIES')
  assert.equal(calls.filter((c) => c.fn === 'save').length, 0)
  const out = await run(() => svc.saveOfflineDraft(L, M[0], { draftId: D, revision: 1, entries }))
  assert.equal(out.revision, 2)
  const body = calls.find((c) => c.fn === 'save').body
  assert.deepEqual(body, { p_league_id: L, p_actor: M[0], p_draft_id: D, p_revision: 1, p_entries: entries })
  assert.equal(notes().length, 0)
})

test('儲存：違規（422）與版本衝突（409）把違規清單、代碼與最新內容原樣帶給畫面', async () => {
  const violations = [{ code: 'R6', managerId: M[0], slot: null, playerId: null, message: 'ZZ 隊 1：外籍球員已達上限（2），不能再選外籍球員' }]
  db.rpc.offline_draft_save = () => ({ ok: false, status: 422, error: '草稿有 1 個問題，沒有儲存', code: 'VIOLATIONS', violations })
  await assert.rejects(() => run(() => svc.saveOfflineDraft(L, M[0], { draftId: D, revision: 1, entries: [] })), (e) => e.status === 422 && e.extra.code === 'VIOLATIONS' && JSON.stringify(e.extra.violations) === JSON.stringify(violations))
  const latest = { draftId: D, revision: 5, entries: [] }
  db.rpc.offline_draft_save = () => ({ ok: false, status: 409, error: '草稿已被更新，請重新載入', code: 'REVISION_CONFLICT', latest })
  await assert.rejects(() => run(() => svc.saveOfflineDraft(L, M[0], { draftId: D, revision: 1, entries: [] })), (e) => e.status === 409 && e.extra.code === 'REVISION_CONFLICT' && e.extra.latest.revision === 5)
  db.rpc.offline_draft_save = () => ({ ok: false, status: 409, error: '這份草稿已被放棄或重新開始，請重新載入', code: 'DRAFT_REPLACED', latest: null })
  await assert.rejects(() => run(() => svc.saveOfflineDraft(L, M[0], { draftId: D, revision: 1, entries: [] })), (e) => e.extra.code === 'DRAFT_REPLACED' && 'latest' in e.extra && e.extra.latest === null)
})

// ── 送出與放棄 ──

test('送出：成功後通知其他成員（連到陣容頁）；失敗不通知', async () => {
  db.rpc.offline_draft_submit = () => ({ ok: false, status: 422, error: '還有 1 個問題，不能送出', code: 'VIOLATIONS', violations: [] })
  await assert.rejects(() => run(() => svc.submitOfflineDraft(L, M[0], { draftId: D, revision: 2 })), (e) => e.status === 422)
  assert.equal(notes().length, 0)
  setup()
  const out = await run(() => svc.submitOfflineDraft(L, M[1], { draftId: D, revision: 2 }))
  assert.equal(out.picks, 12)
  const n = notes()
  assert.deepEqual(n.map((x) => x.p_manager).sort(), [M[0], M[2], M[3]].sort())
  assert.ok(n.every((x) => x.p_link === `/league/${L}/roster` && x.p_dedupe === `offline-submit:${L}:${D}`))
  await assert.rejects(() => run(() => svc.submitOfflineDraft(L, M[1], { draftId: D })), (e) => e.status === 400)
})

test('放棄：只通知其他管理員與共同管理員', async () => {
  const out = await run(() => svc.discardOfflineDraft(L, M[0], { draftId: D, revision: 2 }))
  assert.equal(out.notified, 1)
  assert.deepEqual(notes().map((x) => [x.p_manager, x.p_dedupe]), [[M[1], `offline-discard:${L}:${D}`]])
  assert.deepEqual(calls.find((c) => c.fn === 'discard').body, { p_league_id: L, p_actor: M[0], p_draft_id: D, p_revision: 2 })
})

test('hasOfflineDraft：有草稿列回 true，沒有回 false', async () => {
  setup({ row: draftRow() })
  assert.equal(await run(() => svc.hasOfflineDraft(L)), true)
  setup()
  assert.equal(await run(() => svc.hasOfflineDraft(L)), false)
})

// ── 路由與接線 ──

test('路由：讀取是聯盟成員、開始／儲存／送出／放棄是聯盟管理員；只 import 領域入口', () => {
  const main = read('src/app/api/league/[leagueId]/offline-draft/route.js')
  assert.match(main, /export const GET = withApi\([\s\S]*?access: 'leagueMember'/)
  assert.match(main, /export const POST = withApi\([\s\S]*?access: 'leagueAdmin'/)
  assert.match(main, /export const PUT = withApi\([\s\S]*?access: 'leagueAdmin'/)
  assert.match(main, /if \(action !== 'start'\) throw new ApiError\(400/)
  for (const f of ['submit', 'discard']) {
    const src = read(`src/app/api/league/[leagueId]/offline-draft/${f}/route.js`)
    assert.match(src, /access: 'leagueAdmin'/, f)
    assert.match(src, /from '@\/lib\/server\/domains\/offlineDraft'/, f)
  }
  assert.doesNotMatch(main, /supabaseAdmin|domains\/offlineDraft\/(service|repo)/)
  assert.match(read('docs/architecture/route-map.md'), /## offlineDraft（3）/)
})

test('設定鎖定接上草稿狀態：儲存設定與編輯頁都傳 hasOfflineDraft；觸發器擋下時回 409', () => {
  const route = read('src/app/api/league-settings/route.js')
  assert.match(route, /lockedSettingViolations\(\{ status: statusRow\?\.status, hasDraftOrder, hasOfflineDraft: offlineDraftExists, oldRow: lockOldRow, newSettings: settings \}\)/)
  assert.match(route, /lockOldRow\.draft_type === 'Manual Entry'/)
  assert.match(route, /OFFLINE_DRAFT_LOCKED/)
  const bootstrap = read('src/lib/server/domains/leagueRead/service.js')
  assert.match(bootstrap, /hasOfflineDraft: offlineDraftExists/)
  assert.match(bootstrap, /from '@\/lib\/server\/domains\/offlineDraft'/)
  const page = read('src/app/league/[leagueId]/edit_league_settings/page.js')
  assert.match(page, /setHasOfflineDraft\(Boolean\(payload\.hasOfflineDraft\)\)/)
})

test('通知種類：draft 的說明提到手動登錄（不新增種類）', async () => {
  const { NOTIFICATION_KINDS } = await import('../src/lib/shared/notificationKinds.js')
  const k = NOTIFICATION_KINDS.find((x) => x.id === 'draft')
  assert.match(k.prefDesc, /手動登錄/)
  assert.match(k.guideDesc, /手動登錄/)
})

test('前端 API 模組：五個函式打對網址與方法', () => {
  const src = read('src/lib/client/api/offlineDraft.js')
  assert.match(src, /apiFetch\(base\(leagueId\), \{ fallbackError/)
  assert.match(src, /body: \{ action: 'start' \}/)
  assert.match(src, /method: 'PUT', body: \{ draftId, revision, entries \}/)
  assert.match(src, /`\$\{base\(leagueId\)\}\/submit`/)
  assert.match(src, /`\$\{base\(leagueId\)\}\/discard`/)
})

test('硬停止日：開始計分日前 1 天（台灣日期）起；日期格式不對當成已停止（與資料庫 offline_draft_submit 相同）', async () => {
  const { manualDraftHardStopDate, isPastManualDraftHardStop } = await import('../src/lib/shared/manualDraftDeadline.js')
  assert.equal(manualDraftHardStopDate('2030.3.1'), '2030-02-28')
  assert.equal(isPastManualDraftHardStop('2030.3.28', Date.parse('2030-03-26T23:59:00+08:00')), false)
  assert.equal(isPastManualDraftHardStop('2030.3.28', Date.parse('2030-03-27T00:00:00+08:00')), true)
  assert.equal(isPastManualDraftHardStop('March 28'), true)
  assert.match(read('supabase/migrations/20270180_offline_draft_functions.sql'), /if \(now\(\) at time zone 'Asia\/Taipei'\)::date >= v_start - 1 then/)
})
