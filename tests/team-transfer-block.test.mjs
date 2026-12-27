import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// #477：選秀進行中（聯盟狀態 'drafting now'）禁止移轉隊伍。三個入口共用 teamTransfer.transferBlock：
//   送出接手請求（createTransferRequest）、被請求的人接受（respondToMyTransferRequest accept，請求可能在選秀前送出）、
//   網站管理員直接移轉（transferLeagueManager）。婉拒不受影響。畫面（聯盟設定頁、接手請求頁）用同一份判斷停用入口。
const db = installFakeDb()
after(() => db.restore())
const { createTransferRequest, respondToMyTransferRequest, transferLeagueManager, getMyTransferRequest } = await import('../src/lib/server/domains/membership/service.js')
const { previewTransfer } = await import('../src/lib/server/domains/adminLeague/service.js')
const {
  transferBlock, transferBlockedReason,
  TRANSFER_DURING_DRAFT_ERROR, TRANSFER_ACCEPT_DURING_DRAFT_ERROR, TRANSFER_STATUS_UNKNOWN_ERROR,
} = await import('../src/lib/shared/teamTransfer.js')
const { ApiError } = await import('../src/lib/server/handler.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const ADMIN = '00000000-0000-4000-8000-0000000000a1'
const OLD = '00000000-0000-4000-8000-0000000000b1'
const NEW = '00000000-0000-4000-8000-0000000000c1'
const REQ = '00000000-0000-4000-8000-0000000000d1'
const ALLOWED = ['pre-draft', 'post-draft & pre-season', 'in season', 'playoffs', 'finished']

let rpcCalls
function setup(status) {
  db.calls.length = 0
  rpcCalls = []
  db.writeRows = { league_transfer_requests: [{ id: REQ }] } // 婉拒的條件式更新要有列被改到
  db.tables = {
    league_statuses: status === undefined ? [] : status === 'ERROR' ? 'ERROR' : [{ league_id: L, status }],
    league_members: [
      { league_id: L, manager_id: ADMIN, role: 'Commissioner' },
      { league_id: L, manager_id: OLD, role: 'member' },
    ],
    league_transfer_requests: [
      { id: REQ, league_id: L, old_manager_id: OLD, new_manager_id: NEW, requested_by: ADMIN, status: 'pending', expires_at: new Date(Date.now() + 3 * 86400000).toISOString(), created_at: new Date().toISOString() },
    ],
    league_settings: [{ league_id: L, league_name: '測試聯盟' }],
    managers: [{ manager_id: OLD, name: '舊玩家' }, { manager_id: NEW, name: '新玩家' }, { manager_id: ADMIN, name: '管理員' }],
  }
  db.rpc = {
    transfer_league_manager: async (body) => { rpcCalls.push(['transfer', body]); return { ok: true, updated_tables: [] } },
    accept_league_transfer_request: async (body) => { rpcCalls.push(['accept', body]); return { ok: true } },
  }
}
const run = (fn) => quiet(() => requestScope(fn))
const writes = () => db.calls.filter((c) => c.method !== 'GET' && c.method !== 'HEAD')
const blocked = async (fn, message, status = 409) => {
  await assert.rejects(() => run(fn), (e) => e instanceof ApiError && e.status === status && e.message === message, message)
  assert.deepEqual(rpcCalls, [], '被擋時不能呼叫資料庫函式')
  assert.deepEqual(writes(), [], '被擋時不能有任何寫入')
}

test('純函式 transferBlock：只有 drafting now 被擋；伺服器（strict）查不到狀態也擋；畫面（strict false）狀態未載入不擋', () => {
  assert.deepEqual(transferBlock({ leagueStatus: 'drafting now' }), { status: 409, error: TRANSFER_DURING_DRAFT_ERROR })
  assert.deepEqual(transferBlock({ leagueStatus: 'drafting now', forRecipient: true }), { status: 409, error: TRANSFER_ACCEPT_DURING_DRAFT_ERROR })
  assert.notEqual(TRANSFER_DURING_DRAFT_ERROR, TRANSFER_ACCEPT_DURING_DRAFT_ERROR)
  for (const s of ALLOWED) assert.equal(transferBlock({ leagueStatus: s }), null, s)
  for (const s of ['', null, undefined, 5]) {
    assert.deepEqual(transferBlock({ leagueStatus: s }), { status: 409, error: TRANSFER_STATUS_UNKNOWN_ERROR }, `strict ${s}`)
    assert.equal(transferBlock({ leagueStatus: s, strict: false }), null, `畫面 ${s}`)
  }
  assert.equal(transferBlockedReason('drafting now'), TRANSFER_DURING_DRAFT_ERROR)
  assert.equal(transferBlockedReason('drafting now', { forRecipient: true }), TRANSFER_ACCEPT_DURING_DRAFT_ERROR)
  for (const s of [...ALLOWED, '', null, undefined]) assert.equal(transferBlockedReason(s), null, String(s))
})

test('送出接手請求：選秀進行中被擋（沒有任何寫入）；查不到狀態也擋；其他狀態放行', async () => {
  setup('drafting now')
  await blocked(() => createTransferRequest(L, { oldManagerId: OLD, newManagerId: NEW, requestedBy: ADMIN }), TRANSFER_DURING_DRAFT_ERROR)
  setup(undefined)
  await blocked(() => createTransferRequest(L, { oldManagerId: OLD, newManagerId: NEW, requestedBy: ADMIN }), TRANSFER_STATUS_UNKNOWN_ERROR)
  for (const s of ALLOWED) {
    setup(s)
    const out = await run(() => createTransferRequest(L, { oldManagerId: OLD, newManagerId: NEW, requestedBy: ADMIN }))
    assert.ok(out.request_id, s)
    assert.ok(writes().some((c) => c.table === 'league_transfer_requests' && c.method === 'POST'), `${s} 有送出請求`)
  }
})

test('接受請求：請求在選秀前送出、選秀進行中才接受 → 被擋（用接手者看得懂的訊息）；其他狀態放行；婉拒不受影響', async () => {
  setup('drafting now')
  await blocked(() => respondToMyTransferRequest(REQ, NEW, 'accept'), TRANSFER_ACCEPT_DURING_DRAFT_ERROR)

  setup('drafting now')
  const declined = await run(() => respondToMyTransferRequest(REQ, NEW, 'decline'))
  assert.deepEqual(declined, { declined: true }, '選秀進行中仍可婉拒')

  setup(undefined)
  await blocked(() => respondToMyTransferRequest(REQ, NEW, 'accept'), TRANSFER_STATUS_UNKNOWN_ERROR)

  for (const s of ALLOWED) {
    setup(s)
    const out = await run(() => respondToMyTransferRequest(REQ, NEW, 'accept'))
    assert.deepEqual(out, { accepted: true, league_id: L }, s)
    assert.deepEqual(rpcCalls.map((c) => c[0]), ['accept'], s)
  }
})

test('網站管理員直接移轉：選秀進行中被擋、不呼叫資料庫函式；其他狀態放行', async () => {
  setup('drafting now')
  await blocked(() => transferLeagueManager(L, OLD, NEW), TRANSFER_DURING_DRAFT_ERROR)
  setup(undefined)
  await blocked(() => transferLeagueManager(L, OLD, NEW), TRANSFER_STATUS_UNKNOWN_ERROR)
  for (const s of ALLOWED) {
    setup(s)
    await run(() => transferLeagueManager(L, OLD, NEW))
    assert.deepEqual(rpcCalls.map((c) => c[0]), ['transfer'], s)
  }
})

test('讀取聯盟狀態失敗 → 500，不移轉也不寫入', async () => {
  setup('ERROR')
  await assert.rejects(() => run(() => transferLeagueManager(L, OLD, NEW)), (e) => e instanceof ApiError && e.status === 500)
  assert.deepEqual(rpcCalls, [])
  assert.deepEqual(writes(), [])
})

test('預覽（previewTransfer）與接手請求頁（getMyTransferRequest）帶出能不能移轉／接受與原因，讓畫面提前停用', async () => {
  const actor = { userId: ADMIN, role: 'Commissioner', isSiteAdmin: false }
  setup('drafting now')
  const blockedList = await run(() => previewTransfer(L, actor, {}))
  assert.equal(blockedList.can_transfer, false)
  assert.equal(blockedList.blocked_reason, TRANSFER_DURING_DRAFT_ERROR)
  setup('in season')
  const okList = await run(() => previewTransfer(L, actor, {}))
  assert.equal(okList.can_transfer, true)
  assert.equal(okList.blocked_reason, null)

  setup('drafting now')
  assert.equal((await run(() => getMyTransferRequest(REQ, NEW))).accept_blocked_reason, TRANSFER_ACCEPT_DURING_DRAFT_ERROR)
  setup('in season')
  assert.equal((await run(() => getMyTransferRequest(REQ, NEW))).accept_blocked_reason, null)
})

test('畫面：聯盟設定頁兩個移轉入口與接手請求頁都用共用判斷停用；預覽回 can_transfer false 時不進下一步', () => {
  const settings = readFileSync(new URL('../src/app/league/[leagueId]/league_settings/page.js', import.meta.url), 'utf8')
  assert.match(settings, /import \{ transferBlockedReason \} from '@\/lib\/shared\/teamTransfer'/)
  assert.match(settings, /const transferBlockedMsg = transferBlockedReason\(leagueStatus\)/)
  assert.match(settings, /disabled=\{Boolean\(transferBlockedMsg\)\} title=\{transferBlockedMsg \|\| ''\} data-testid="transfer-open-site-admin"/, '網站管理員入口停用')
  assert.match(settings, /disabled=\{updatingPermissions \|\| Boolean\(transferBlockedMsg\)\} title=\{transferBlockedMsg \|\| ''\} data-testid="transfer-open"/, '管理權限視窗入口停用')
  assert.equal((settings.match(/Boolean\(transferBlockedMsg\)/g) || []).length >= 2, true, '兩個入口都要停用')
  assert.match(settings, /if \(transferBlockedMsg\) return;/)
  assert.match(settings, /preview\?\.can_transfer === false/)
  const page = readFileSync(new URL('../src/app/transfer/[requestId]/page.js', import.meta.url), 'utf8')
  assert.match(page, /accept_blocked_reason: acceptBlocked/)
  assert.match(page, /disabled=\{Boolean\(busy\) \|\| Boolean\(acceptBlocked\)\}/)
  const admin = readFileSync(new URL('../src/lib/server/domains/adminLeague/service.js', import.meta.url), 'utf8')
  assert.match(admin, /getTransferAvailability\(leagueId\)/)
  const svc = readFileSync(new URL('../src/lib/server/domains/membership/service.js', import.meta.url), 'utf8')
  for (const fn of ['transferLeagueManager', 'createTransferRequest']) {
    assert.match(svc, new RegExp(`export async function ${fn}\\([^)]*\\) \\{\\r?\\n  await assertTransferAllowed\\(leagueId\\)`), `${fn} 一開始就檢查`)
  }
  assert.match(svc, /await assertTransferAllowed\(r\.league_id, \{ forRecipient: true \}\)\r?\n  const \{ data: result, error \} = await repo\.acceptTransferRequestRpc/, '接受時在呼叫資料庫函式之前檢查')
})
