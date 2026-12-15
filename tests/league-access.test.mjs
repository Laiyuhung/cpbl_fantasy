import test from 'node:test'
import assert from 'node:assert/strict'
import { checkLeagueAccess } from '../src/lib/shared/leagueAccess.js'

const members = (...ids) => ({ success: true, members: ids.map(([manager_id, role]) => ({ manager_id, role })) })
const mk = ({ user = { is_admin: false }, list = members(['u1', 'commissioner']), fresh = list, userErr, listErr } = {}) => {
  const calls = []
  return {
    calls,
    deps: {
      getUser: async () => { if (userErr) throw new Error('x'); return user },
      fetchMembers: async (f) => { calls.push(f ? 'fresh' : 'normal'); if (listErr) throw new Error('net'); return f ? fresh : list },
    },
  }
}

test('成員：可進入，帶出自己的角色，只打一次成員清單', async () => {
  const { deps, calls } = mk()
  const r = await checkLeagueAccess({ currentUserId: 'u1', ...deps })
  assert.deepEqual([r.status, r.role, r.isAdmin], ['ok', 'commissioner', false]); assert.deepEqual(calls, ['normal'])
})
test('非成員：先用不走快取的方式再確認一次，仍不是成員才擋', async () => {
  const { deps, calls } = mk()
  const r = await checkLeagueAccess({ currentUserId: 'u9', ...deps })
  assert.equal(r.status, 'denied'); assert.match(r.error, /不是這個聯盟的成員/); assert.deepEqual(calls, ['normal', 'fresh'])
})
test('剛加入聯盟（快取還沒有，但不走快取的結果有）：放行', async () => {
  const { deps } = mk({ list: members(['u1', 'member']), fresh: members(['u1', 'member'], ['u9', 'member']) })
  const r = await checkLeagueAccess({ currentUserId: 'u9', ...deps })
  assert.deepEqual([r.status, r.role], ['ok', 'member'])
})
test('管理員（不是成員）：放行，不需要再確認，角色 member', async () => {
  const { deps, calls } = mk({ user: { is_admin: true } })
  const r = await checkLeagueAccess({ currentUserId: 'u9', ...deps })
  assert.deepEqual([r.status, r.isAdmin, r.role], ['ok', true, 'member']); assert.deepEqual(calls, ['normal'])
})
test('未登入：要先登入；未登入的管理員不會有這種情況但仍放行（與舊行為相同）', async () => {
  const a = mk(); const r = await checkLeagueAccess({ currentUserId: undefined, ...a.deps })
  assert.equal(r.status, 'login'); assert.deepEqual(a.calls, [])
  const b = mk({ user: { is_admin: true } }); assert.equal((await checkLeagueAccess({ currentUserId: undefined, ...b.deps })).status, 'ok')
})
test('身分查詢失敗：當作非管理員，成員照常進入', async () => {
  const { deps } = mk({ userErr: true }); let logged = null
  const r = await checkLeagueAccess({ currentUserId: 'u1', ...deps, onAdminCheckError: (e) => { logged = e } })
  assert.equal(r.status, 'ok'); assert.ok(logged)
})
test('成員清單網路失敗：status=error（不擋人，顯示驗證失敗）', async () => {
  const { deps } = mk({ listErr: true })
  const r = await checkLeagueAccess({ currentUserId: 'u1', ...deps })
  assert.deepEqual([r.status, r.error], ['error', '驗證權限失敗'])
})
test('成員清單回傳失敗（找不到聯盟）：不擋（與舊行為相同）', async () => {
  const { deps } = mk({ list: { success: false } })
  assert.equal((await checkLeagueAccess({ currentUserId: 'u1', ...deps })).status, 'ok')
})
test('再確認的請求失敗：以第一次結果為準（擋下）', async () => {
  const deps = { getUser: async () => ({}), fetchMembers: async (f) => { if (f) throw new Error('x'); return members(['u1', 'member']) } }
  assert.equal((await checkLeagueAccess({ currentUserId: 'u9', ...deps })).status, 'denied')
})

test('非成員只能看伺服器允許的公開聯盟首頁，私有聯盟與其他頁仍拒絕', async () => {
  for (const [flag, allowPublicOverview, expected] of [['Yes', true, 'ok'], ['No', true, 'denied'], ['Yes', false, 'denied']]) {
    const { deps } = mk({ list: { ...members(), league: { make_league_publicly_viewable: flag } } })
    const r = await checkLeagueAccess({ ...deps, currentUserId: 'visitor', allowPublicOverview })
    assert.deepEqual([r.status, r.isAdmin, r.role], [expected, false, ''])
  }
})
