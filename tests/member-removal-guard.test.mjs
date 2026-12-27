import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// #468：移出「別人」只能在選秀前（而且隊伍名單未鎖定）。畫面（canRemoveMember）與伺服器（removeMember）共用 memberRemoval.js 的判斷。
// 自己退出不看聯盟狀態（沿用原本規則：只在隊伍名單鎖定時不能退出）。
const db = installFakeDb()
after(() => db.restore())
const { removeMember } = await import('../src/lib/server/domains/membership/service.js')
const { canRemoveMember, memberRemovalBlock, REMOVE_MEMBER_AFTER_DRAFT_ERROR } = await import('../src/lib/shared/memberRemoval.js')
const { ApiError } = await import('../src/lib/server/handler.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const ADMIN = '00000000-0000-4000-8000-0000000000a1'
const CO = '00000000-0000-4000-8000-0000000000a2'
const CO2 = '00000000-0000-4000-8000-0000000000a3'
const MEMBER = '00000000-0000-4000-8000-0000000000b1'

let rpcCalls
function setup(status, { finalized = false } = {}) {
  db.calls.length = 0
  rpcCalls = []
  db.tables = {
    league_statuses: status === undefined ? [] : [{ league_id: L, status }],
    league_finalized_status: finalized ? [{ league_id: L }] : [],
    league_members: [
      { league_id: L, manager_id: ADMIN, role: 'Commissioner' },
      { league_id: L, manager_id: CO, role: 'Co-Commissioner' },
      { league_id: L, manager_id: CO2, role: 'Co-Commissioner' },
      { league_id: L, manager_id: MEMBER, role: 'member' },
    ],
  }
  db.rpc = { remove_league_member: async (body) => { rpcCalls.push(body); return { ok: true } } }
}
const run = (fn) => quiet(() => requestScope(fn))

test('純函式：memberRemovalBlock 只擋「移出別人」且不是選秀前；自己退出一律放行', () => {
  for (const status of ['drafting now', 'post-draft & pre-season', 'in season', 'playoffs', 'finished', '', null, undefined]) {
    assert.deepEqual(memberRemovalBlock({ removingOther: true, leagueStatus: status }), { status: 400, error: REMOVE_MEMBER_AFTER_DRAFT_ERROR }, String(status))
    assert.equal(memberRemovalBlock({ removingOther: false, leagueStatus: status }), null, `自己退出 ${status}`)
  }
  assert.equal(memberRemovalBlock({ removingOther: true, leagueStatus: 'pre-draft' }), null)
})

test('純函式：canRemoveMember（畫面）＝選秀前且未鎖定', () => {
  assert.equal(canRemoveMember({ leagueStatus: 'pre-draft', isFinalized: false }), true)
  assert.equal(canRemoveMember({ leagueStatus: 'pre-draft', isFinalized: true }), false)
  for (const s of ['drafting now', 'post-draft & pre-season', 'in season', 'playoffs', 'finished', null, undefined]) {
    assert.equal(canRemoveMember({ leagueStatus: s, isFinalized: false }), false, String(s))
  }
})

test('removeMember：選秀後各階段由管理員移出別人 → 400，而且不會呼叫資料庫函式', async () => {
  for (const status of ['drafting now', 'post-draft & pre-season', 'in season', 'playoffs', 'finished']) {
    setup(status)
    await assert.rejects(
      run(() => removeMember(L, MEMBER, { actorId: ADMIN, actorRole: 'Commissioner' })),
      (e) => e instanceof ApiError && e.status === 400 && e.message === REMOVE_MEMBER_AFTER_DRAFT_ERROR,
      status,
    )
    assert.equal(rpcCalls.length, 0, `${status}：不能走到 remove_league_member`)
  }
})

test('removeMember：共同管理員在選秀後移出別人也一樣被擋', async () => {
  setup('in season')
  await assert.rejects(
    run(() => removeMember(L, MEMBER, { actorId: CO, actorRole: 'Co-Commissioner' })),
    (e) => e instanceof ApiError && e.status === 400,
  )
  assert.equal(rpcCalls.length, 0)
})

test('removeMember：選秀前、未鎖定 → 照常移出（呼叫資料庫函式一次）', async () => {
  setup('pre-draft')
  const out = await run(() => removeMember(L, MEMBER, { actorId: ADMIN, actorRole: 'Commissioner' }))
  assert.equal(out.message, '已退出聯盟')
  assert.deepEqual(rpcCalls, [{ p_league_id: L, p_manager_id: MEMBER }])
})

test('removeMember：查不到聯盟狀態 → 當作不是選秀前，擋下（不誤放行）', async () => {
  setup(undefined)
  await assert.rejects(
    run(() => removeMember(L, MEMBER, { actorId: ADMIN, actorRole: 'Commissioner' })),
    (e) => e instanceof ApiError && e.status === 400,
  )
  assert.equal(rpcCalls.length, 0)
})

test('removeMember：查聯盟狀態出錯 → 500（不放行、不呼叫資料庫函式）', async () => {
  setup('pre-draft')
  db.tables.league_statuses = 'ERROR'
  await assert.rejects(
    run(() => removeMember(L, MEMBER, { actorId: ADMIN, actorRole: 'Commissioner' })),
    (e) => e instanceof ApiError && e.status === 500,
  )
  assert.equal(rpcCalls.length, 0)
})

test('removeMember：自己退出不受聯盟狀態限制（賽季中也照舊走資料庫函式）', async () => {
  for (const status of ['pre-draft', 'in season', 'finished']) {
    setup(status)
    const out = await run(() => removeMember(L, MEMBER, { actorId: MEMBER, actorRole: 'member' }))
    assert.equal(out.message, '已退出聯盟', status)
    assert.deepEqual(rpcCalls, [{ p_league_id: L, p_manager_id: MEMBER }], status)
  }
})

test('removeMember：既有限制不變——選秀前仍是只有管理員能移除共同管理員、管理員不能被移出、鎖定後不能移出', async () => {
  setup('pre-draft')
  await assert.rejects(
    run(() => removeMember(L, CO2, { actorId: CO, actorRole: 'Co-Commissioner' })),
    (e) => e instanceof ApiError && e.status === 403 && e.message === '只有管理員可以移除共同管理員',
  )
  setup('pre-draft')
  await assert.rejects(
    run(() => removeMember(L, ADMIN, { actorId: CO, actorRole: 'Co-Commissioner' })),
    (e) => e instanceof ApiError && e.status === 403 && /管理員不能退出聯盟/.test(e.message),
  )
  setup('pre-draft', { finalized: true })
  await assert.rejects(
    run(() => removeMember(L, MEMBER, { actorId: ADMIN, actorRole: 'Commissioner' })),
    (e) => e instanceof ApiError && e.status === 403 && /已鎖定隊伍名單/.test(e.message),
  )
  assert.equal(rpcCalls.length, 0)
})
