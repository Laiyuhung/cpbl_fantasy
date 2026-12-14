import test from 'node:test'
import assert from 'node:assert/strict'

// #212：授權查詢本身失敗（資料庫逾時、暫時失敗）要回 500，不能說成「你不是這個聯盟的成員」（403）。
// 用假的 fetch 當資料庫；表名決定回應。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const DB_DOWN = () => json({ message: 'canceling statement due to statement timeout', code: '57014' }, 500)

async function withDb(tables, fn) {
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const m = String(url).match(/\/rest\/v1\/([a-z_]+)/)
    const handler = m && tables[m[1]]
    return handler ? handler() : json([])
  }
  try {
    const auth = await import('../src/lib/server/auth.js')
    auth._clearAdminCache()
    return await fn(auth)
  } finally {
    globalThis.fetch = realFetch
  }
}
const quiet = async (fn) => {
  const orig = console.error
  console.error = () => {}
  try { return await fn() } finally { console.error = orig }
}
const body = async (res) => res.json()

test('成員查詢失敗：500「權限檢查失敗」，不是 403', async () => {
  await withDb({ league_members: DB_DOWN }, async ({ checkLeagueMember }) => {
    const r = await quiet(() => checkLeagueMember('u1', 'L1'))
    assert.equal(r.errorResponse.status, 500)
    assert.match((await body(r.errorResponse)).error, /權限檢查失敗/)
  })
})

test('查詢成功但查無此人（也不是管理員）：才是 403', async () => {
  await withDb({ league_members: () => json([]), admin: () => json([]) }, async ({ checkLeagueMember }) => {
    const r = await checkLeagueMember('u1', 'L1')
    assert.equal(r.errorResponse.status, 403)
    assert.match((await body(r.errorResponse)).error, /不是這個聯盟的成員/)
  })
})

test('不是成員時查管理員失敗：無法判斷，回 500 而不是 403', async () => {
  await withDb({ league_members: () => json([]), admin: DB_DOWN }, async ({ checkLeagueMember }) => {
    const r = await quiet(() => checkLeagueMember('u1', 'L1'))
    assert.equal(r.errorResponse.status, 500)
  })
})

test('是成員但要求 withAdminFlag 時管理員查詢失敗：仍放行（成員身分已確認）', async () => {
  await withDb({ league_members: () => json([{ role: 'member' }]), admin: DB_DOWN }, async ({ checkLeagueMember }) => {
    const r = await quiet(() => checkLeagueMember('u1', 'L1', { withAdminFlag: true }))
    assert.equal(r.errorResponse, undefined)
    assert.deepEqual([r.userId, r.role, r.isSiteAdmin], ['u1', 'member', false])
  })
})

test('正常路徑不變：成員放行、網站管理員（非成員）放行', async () => {
  await withDb({ league_members: () => json([{ role: 'Commissioner' }]) }, async ({ checkLeagueMember }) => {
    const r = await checkLeagueMember('u1', 'L1')
    assert.deepEqual([r.role, r.isSiteAdmin], ['Commissioner', false])
  })
  await withDb({ league_members: () => json([]), admin: () => json([{ manager_id: 'u2' }]) }, async ({ checkLeagueMember }) => {
    const r = await checkLeagueMember('u2', 'L1')
    assert.deepEqual([r.role, r.isSiteAdmin], [null, true])
  })
})

test('requireLeagueRole：查詢失敗 500；角色不符 403；角色符合放行', async () => {
  await withDb({ league_members: DB_DOWN }, async ({ checkLeagueRole }) => {
    const r = await quiet(() => checkLeagueRole('u1', 'L1'))
    assert.equal(r.errorResponse.status, 500)
  })
  await withDb({ league_members: () => json([{ role: 'member' }]) }, async ({ checkLeagueRole }) => {
    assert.equal((await checkLeagueRole('u1', 'L1')).errorResponse.status, 403)
  })
  await withDb({ league_members: () => json([{ role: 'Co-Commissioner' }]) }, async ({ checkLeagueRole }) => {
    const r = await checkLeagueRole('u1', 'L1')
    assert.deepEqual([r.userId, r.role], ['u1', 'Co-Commissioner'])
  })
})

test('requireLeagueReadable 後半：公開設定查詢失敗回 500，不退回 403', async () => {
  const base = { errorResponse: new Response('x', { status: 403 }) }
  await withDb({ league_settings: DB_DOWN }, async ({ checkLeagueReadable }) => {
    const r = await quiet(() => checkLeagueReadable('u1', 'L1', base))
    assert.equal(r.errorResponse.status, 500)
  })
  await withDb({ league_settings: () => json([{ make_league_publicly_viewable: 'No' }]) }, async ({ checkLeagueReadable }) => {
    const r = await checkLeagueReadable('u1', 'L1', base)
    assert.equal(r, base, '查詢成功且不公開：照原本的 403')
  })
})

test('requireLeagueReadable 後半：邀請查詢失敗回 500；有邀請放行', async () => {
  const base = { errorResponse: new Response('x', { status: 403 }) }
  await withDb({ league_settings: () => json([]), league_invites: DB_DOWN }, async ({ checkLeagueReadable }) => {
    const r = await quiet(() => checkLeagueReadable('u1', 'L1', base, { allowInvited: true }))
    assert.equal(r.errorResponse.status, 500)
  })
  await withDb({ league_settings: () => json([]), league_invites: () => json([{ manager_id: 'u1' }]) }, async ({ checkLeagueReadable }) => {
    const r = await checkLeagueReadable('u1', 'L1', base, { allowInvited: true })
    assert.equal(r.errorResponse, undefined)
  })
})
