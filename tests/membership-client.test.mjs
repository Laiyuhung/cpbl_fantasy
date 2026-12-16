import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getManagerLeagueHistory, getCreateLeagueQuota, getRenewInfo, getInviteLink, listInvites, manageInvites, getMyInvite, respondToInvite,
  getJoinStatus, joinLeague, listJoinRequests, decideJoinRequest, updateNickname, removeMember, changeMemberRole, fetchManagerLeagues,
  getTransferRequest, respondTransferRequest,
} from '../src/lib/client/api/membership.js'

function mock(status = 200, body = { success: true }) {
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: status < 400, status, json: async () => body } }
  return calls
}
const sent = (c) => [c.init.method, c.url, c.init.body ? JSON.parse(c.init.body) : undefined]

test('讀取類：路徑與參數', async () => {
  const calls = mock()
  await getManagerLeagueHistory('M', { leagueId: 'L' })
  await getManagerLeagueHistory('M', { leagueId: 'L', reveal: true })
  await getManagerLeagueHistory('M')
  await getCreateLeagueQuota('U')
  await getRenewInfo('L')
  await getRenewInfo('L', { full: true })
  await getInviteLink('L')
  await listInvites('L')
  await getMyInvite('I')
  await getJoinStatus('L', { managerId: 'M', code: 'C 1' })
  await getJoinStatus('L', { managerId: 'M', code: '' })
  await listJoinRequests('L')
  assert.deepEqual(calls.map((c) => c.url), [
    '/api/managers/M/leagues?league_id=L',
    '/api/managers/M/leagues?reveal=1',
    '/api/managers/M/leagues',
    '/api/create_league_quota?user_id=U',
    '/api/league/L/renew-info',
    '/api/league/L/renew-info?full=1',
    '/api/league/L/invite',
    '/api/league/L/invites',
    '/api/invites/I',
    '/api/league/L/join?manager_id=M&code=C+1',
    '/api/league/L/join?manager_id=M',
    '/api/league/L/join-requests',
  ])
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal(calls[8].init.cache, 'no-store')
})

test('寫入類：方法與欄位', async () => {
  const calls = mock()
  await manageInvites('L', { action: 'remind', invite_id: 'I' })
  await respondToInvite('I', 'accept')
  await joinLeague('L', { manager_id: 'M', code: 'C', expect_approval: true })
  await decideJoinRequest('L', 'R', 'approve')
  await updateNickname('L', 'M', '新暱稱')
  await removeMember('L', 'M')
  await changeMemberRole('L', 'M', 'Co-Commissioner')
  assert.deepEqual(calls.map(sent), [
    ['POST', '/api/league/L/invites', { action: 'remind', invite_id: 'I' }],
    ['POST', '/api/invites/I', { action: 'accept' }],
    ['POST', '/api/league/L/join', { manager_id: 'M', code: 'C', expect_approval: true }],
    ['POST', '/api/league/L/join-requests', { request_id: 'R', action: 'approve' }],
    ['PATCH', '/api/league/L/member', { manager_id: 'M', nickname: '新暱稱' }],
    ['DELETE', '/api/league/L/member', { manager_id: 'M' }],
    ['PATCH', '/api/league/L/member/role', { manager_id: 'M', role: 'Co-Commissioner' }],
  ])
})

test('續開失敗時 error.data 帶原因（續開頁要顯示）', async () => {
  mock(409, { success: false, error: '已經續開過', reason: 'already_renewed', renewed_to: 'L2' })
  await assert.rejects(getRenewInfo('L', { full: true }), (e) => e.status === 409 && e.message === '已經續開過' && e.data.reason === 'already_renewed')
})

test('fetchManagerLeagues：伺服器回錯誤當作沒有聯盟；同時只發一次', async () => {
  const calls = mock(200, { success: true, leagues: [{ league_id: 'L' }] })
  const [a, b] = await Promise.all([fetchManagerLeagues('U'), fetchManagerLeagues('U')])
  assert.deepEqual(a, [{ league_id: 'L' }])
  assert.equal(a, b)
  assert.equal(calls.length, 1)
  assert.deepEqual(sent(calls[0]), ['POST', '/api/managers/leagues', { user_id: 'U' }])
  mock(401, { success: false, error: '請先登入' })
  assert.deepEqual(await fetchManagerLeagues('U'), [])
  assert.deepEqual(await fetchManagerLeagues(''), [])
})

test('接手隊伍請求：被請求的人讀取與回覆', async () => {
  const calls = mock()
  await getTransferRequest('R 1')
  await respondTransferRequest('R 1', 'decline')
  assert.equal(calls[0].url, '/api/transfer-requests/R%201')
  assert.deepEqual(sent(calls[1]), ['POST', '/api/transfer-requests/R%201', { action: 'decline' }])
})
