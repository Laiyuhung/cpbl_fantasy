import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// #468：移出「別人」只能在選秀前（而且隊伍名單未鎖定）。#474：自己退出也一樣，選秀後不能退出。
// 畫面（canRemoveMember／canLeaveLeague／showLeaveLeagueHint）與伺服器（removeMember）共用 memberRemoval.js 的判斷。
const db = installFakeDb()
after(() => db.restore())
const { removeMember } = await import('../src/lib/server/domains/membership/service.js')
const { canRemoveMember, canLeaveLeague, showLeaveLeagueHint, memberRemovalBlock, REMOVE_MEMBER_AFTER_DRAFT_ERROR, LEAVE_LEAGUE_AFTER_DRAFT_ERROR } = await import('../src/lib/shared/memberRemoval.js')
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

test('純函式：memberRemovalBlock 移出別人與自己退出都只在選秀前放行，兩種情境各自給訊息', () => {
  for (const status of ['drafting now', 'post-draft & pre-season', 'in season', 'playoffs', 'finished', '', null, undefined]) {
    assert.deepEqual(memberRemovalBlock({ removingOther: true, leagueStatus: status }), { status: 400, error: REMOVE_MEMBER_AFTER_DRAFT_ERROR }, `移出別人 ${status}`)
    assert.deepEqual(memberRemovalBlock({ removingOther: false, leagueStatus: status }), { status: 400, error: LEAVE_LEAGUE_AFTER_DRAFT_ERROR }, `自己退出 ${status}`)
  }
  assert.notEqual(REMOVE_MEMBER_AFTER_DRAFT_ERROR, LEAVE_LEAGUE_AFTER_DRAFT_ERROR, '兩種情境訊息不同')
  assert.ok(LEAVE_LEAGUE_AFTER_DRAFT_ERROR.includes('退出聯盟') && LEAVE_LEAGUE_AFTER_DRAFT_ERROR.includes('聯絡聯盟管理員') && LEAVE_LEAGUE_AFTER_DRAFT_ERROR.includes('移轉給其他人'), '訊息要指向隊伍移轉（#474）')
  assert.equal(memberRemovalBlock({ removingOther: true, leagueStatus: 'pre-draft' }), null)
  assert.equal(memberRemovalBlock({ removingOther: false, leagueStatus: 'pre-draft' }), null, '選秀前自己退出照常放行')
})

test('純函式：canLeaveLeague（畫面）＝選秀前且未鎖定，和 canRemoveMember 同一條規則', () => {
  assert.equal(canLeaveLeague({ leagueStatus: 'pre-draft', isFinalized: false }), true)
  assert.equal(canLeaveLeague({ leagueStatus: 'pre-draft', isFinalized: true }), false)
  for (const s of ['drafting now', 'post-draft & pre-season', 'in season', 'playoffs', 'finished', '', null, undefined]) {
    assert.equal(canLeaveLeague({ leagueStatus: s, isFinalized: false }), false, String(s))
    assert.equal(canLeaveLeague({ leagueStatus: s, isFinalized: false }), canRemoveMember({ leagueStatus: s, isFinalized: false }), `和 canRemoveMember 一致 ${s}`)
  }
})

test('純函式：showLeaveLeagueHint 只在選秀後、對一般成員與共同管理員顯示（取代找不到的退出鈕）', () => {
  for (const status of ['drafting now', 'post-draft & pre-season', 'in season', 'playoffs', 'finished']) {
    for (const role of ['member', 'Co-Commissioner']) assert.equal(showLeaveLeagueHint({ leagueStatus: status, isFinalized: false, role }), true, `${status} ${role}`)
    for (const role of ['Commissioner', 'site-admin', '', null, undefined]) assert.equal(showLeaveLeagueHint({ leagueStatus: status, isFinalized: false, role }), false, `${status} ${role}`)
  }
  assert.equal(showLeaveLeagueHint({ leagueStatus: 'pre-draft', isFinalized: false, role: 'member' }), false, '選秀前有退出鈕，不需要說明')
  assert.equal(showLeaveLeagueHint({ leagueStatus: 'in season', isFinalized: true, role: 'member' }), false, '已鎖定隊伍的頁面本來就有「已鎖定」說明')
  assert.equal(showLeaveLeagueHint({ leagueStatus: '', isFinalized: false, role: 'member' }), false, '狀態還沒載入時不閃現')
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

test('removeMember：選秀前自己退出照常（走資料庫函式一次）', async () => {
  setup('pre-draft')
  const out = await run(() => removeMember(L, MEMBER, { actorId: MEMBER, actorRole: 'member' }))
  assert.equal(out.message, '已退出聯盟')
  assert.deepEqual(rpcCalls, [{ p_league_id: L, p_manager_id: MEMBER }])
})

test('removeMember：選秀後各階段自己退出 → 400「選秀後不能退出聯盟」，不會呼叫資料庫函式（#474）', async () => {
  for (const status of ['drafting now', 'post-draft & pre-season', 'in season', 'playoffs', 'finished']) {
    for (const [id, role] of [[MEMBER, 'member'], [CO, 'Co-Commissioner']]) {
      setup(status)
      await assert.rejects(
        run(() => removeMember(L, id, { actorId: id, actorRole: role })),
        (e) => e instanceof ApiError && e.status === 400 && e.message === LEAVE_LEAGUE_AFTER_DRAFT_ERROR,
        `${status} ${role}`,
      )
      assert.equal(rpcCalls.length, 0, `${status} ${role}：不能走到 remove_league_member`)
    }
  }
})

test('removeMember：自己退出時查不到聯盟狀態 → 擋下；查詢出錯 → 500（不放行）', async () => {
  setup(undefined)
  await assert.rejects(
    run(() => removeMember(L, MEMBER, { actorId: MEMBER, actorRole: 'member' })),
    (e) => e instanceof ApiError && e.status === 400 && e.message === LEAVE_LEAGUE_AFTER_DRAFT_ERROR,
  )
  setup('pre-draft')
  db.tables.league_statuses = 'ERROR'
  await assert.rejects(
    run(() => removeMember(L, MEMBER, { actorId: MEMBER, actorRole: 'member' })),
    (e) => e instanceof ApiError && e.status === 500,
  )
  assert.equal(rpcCalls.length, 0)
})

test('removeMember：選秀前自己退出，隊伍名單鎖定時仍不能退出（既有規則不變）', async () => {
  setup('pre-draft', { finalized: true })
  await assert.rejects(
    run(() => removeMember(L, MEMBER, { actorId: MEMBER, actorRole: 'member' })),
    (e) => e instanceof ApiError && e.status === 403 && /已鎖定隊伍名單，無法退出/.test(e.message),
  )
  assert.equal(rpcCalls.length, 0)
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
