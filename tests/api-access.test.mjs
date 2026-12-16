import test from 'node:test'
import assert from 'node:assert/strict'
import { withApi, ApiError, ACCESS_LEVELS, _auth } from '../src/lib/server/handler.js'
import { NextResponse } from 'next/server'

const deny = (status, error) => ({ errorResponse: NextResponse.json({ success: false, error }, { status }) })
const run = async (h, opts, context = { params: Promise.resolve({ leagueId: 'L1' }) }, req = new Request('http://x/api/t')) => {
  const res = await withApi(h, opts)(req, context)
  return { status: res.status, body: await res.json() }
}
async function withAuth(overrides, fn) {
  const saved = { ..._auth }
  Object.assign(_auth, overrides)
  try { return await fn() } finally { Object.assign(_auth, saved) }
}

test('預設 public：不檢查，handler 照常執行（第三個參數是空物件）', async () => {
  let seen
  const r = await run(async (_req, _ctx, auth) => { seen = auth; return { ok: 1 } })
  assert.equal(r.status, 200)
  assert.deepEqual(seen, {})
})

test('未知的 access：建立時就丟錯', () => {
  assert.throws(() => withApi(async () => ({}), { access: 'everyone' }), /未知的 access/)
  assert.deepEqual(ACCESS_LEVELS, ['public', 'session', 'leagueMember', 'leagueAdmin', 'leagueAdminOrSiteAdmin', 'siteAdmin', 'cron'])
})

test('session：沒登入 401、handler 不執行；登入後帶 userId', async () => {
  let called = 0
  await withAuth({ getSessionUserId: async () => null }, async () => {
    const r = await run(async () => { called++; return {} }, { access: 'session' })
    assert.deepEqual([r.status, r.body.error, called], [401, '請先登入', 0])
  })
  await withAuth({ getSessionUserId: async () => 'u1' }, async () => {
    let seen
    const r = await run(async (_a, _b, auth) => { seen = auth; return {} }, { access: 'session' })
    assert.equal(r.status, 200)
    assert.deepEqual(seen, { userId: 'u1' })
  })
})

test('siteAdmin：沿用 requireSiteAdmin 的 401／403；通過時 isSiteAdmin 為 true', async () => {
  await withAuth({ requireSiteAdmin: async () => deny(403, '沒有權限執行這個操作') }, async () => {
    const r = await run(async () => ({}), { access: 'siteAdmin' })
    assert.deepEqual([r.status, r.body.error], [403, '沒有權限執行這個操作'])
  })
  await withAuth({ requireSiteAdmin: async () => ({ userId: 'a1' }) }, async () => {
    let seen
    await run(async (_a, _b, auth) => { seen = auth; return {} }, { access: 'siteAdmin' })
    assert.deepEqual(seen, { userId: 'a1', role: null, isSiteAdmin: true })
  })
})

test('leagueMember／leagueAdmin：從 context.params 取聯盟編號，傳給對應的 require 函式，handler 收到 role', async () => {
  const calls = []
  await withAuth({
    requireLeagueMember: async (id) => { calls.push(['member', id]); return { userId: 'u', role: 'member', isSiteAdmin: false } },
    requireLeagueRole: async (id) => { calls.push(['role', id]); return { userId: 'u', role: 'Commissioner' } },
  }, async () => {
    let seen
    await run(async (_a, _b, auth) => { seen = auth; return {} }, { access: 'leagueMember' })
    assert.deepEqual(seen, { userId: 'u', role: 'member', isSiteAdmin: false })
    await run(async (_a, _b, auth) => { seen = auth; return {} }, { access: 'leagueAdmin' })
    assert.deepEqual(seen, { userId: 'u', role: 'Commissioner', isSiteAdmin: false })
    // 自訂 leagueId 取法
    await run(async () => ({}), { access: 'leagueAdmin', leagueId: (req) => new URL(req.url).searchParams.get('lid') }, {}, new Request('http://x/api/t?lid=L9'))
  })
  assert.deepEqual(calls, [['member', 'L1'], ['role', 'L1'], ['role', 'L9']])
})

test('leagueAdmin：不是管理員 403、handler 不執行；沒有聯盟編號 400', async () => {
  let called = 0
  await withAuth({ requireLeagueRole: async () => deny(403, '只有聯盟的管理員或共同管理員可以執行這個操作') }, async () => {
    const r = await run(async () => { called++; return {} }, { access: 'leagueAdmin' })
    assert.deepEqual([r.status, called], [403, 0])
  })
  const noId = await run(async () => { called++; return {} }, { access: 'leagueMember' }, {})
  assert.deepEqual([noId.status, noId.body.error, called], [400, '缺少聯盟編號', 0])
})

// leagueAdminOrSiteAdmin：模擬 requireLeagueRole／getSessionUserId／isSiteAdminFresh（和 auth.js 的回應相同）
const NOT_ADMIN = '只有聯盟的管理員或共同管理員可以執行這個操作'
function adminOrSite({ userId, leagueRole, siteAdmin = false }) {
  const roleCalls = []
  return {
    roleCalls,
    auth: {
      getSessionUserId: async () => userId,
      requireLeagueRole: async (id) => {
        roleCalls.push(id)
        if (!userId) return deny(401, '請先登入')
        if (leagueRole === 'db-error') return deny(500, '權限檢查失敗，請稍後再試')
        return ['Commissioner', 'Co-Commissioner'].includes(leagueRole) ? { userId, role: leagueRole } : deny(403, NOT_ADMIN)
      },
      isSiteAdminFresh: async (id) => { assert.equal(id, userId); return siteAdmin }, // 真正的 isSiteAdminFresh 查詢失敗會回 false
    },
  }
}

test('leagueAdminOrSiteAdmin：管理員、共同管理員、網站管理員放行，handler 收到 { userId, role, isSiteAdmin }', async () => {
  const cases = [
    [{ userId: 'c', leagueRole: 'Commissioner' }, { userId: 'c', role: 'Commissioner', isSiteAdmin: false }],
    [{ userId: 'cc', leagueRole: 'Co-Commissioner' }, { userId: 'cc', role: 'Co-Commissioner', isSiteAdmin: false }],
    // 網站管理員（不是成員、或只是一般成員）
    [{ userId: 's', leagueRole: null, siteAdmin: true }, { userId: 's', role: null, isSiteAdmin: true }],
    [{ userId: 's2', leagueRole: 'member', siteAdmin: true }, { userId: 's2', role: null, isSiteAdmin: true }],
    // 同時是聯盟管理員與網站管理員：當成聯盟管理員（isSiteAdmin: false，和以前 role 不是 'site-admin' 相同）
    [{ userId: 'cs', leagueRole: 'Commissioner', siteAdmin: true }, { userId: 'cs', role: 'Commissioner', isSiteAdmin: false }],
    // 角色查詢失敗，但是網站管理員：放行（和以前的 requireLeagueAdminOrSite 相同）
    [{ userId: 's3', leagueRole: 'db-error', siteAdmin: true }, { userId: 's3', role: null, isSiteAdmin: true }],
  ]
  for (const [who, expected] of cases) {
    const m = adminOrSite(who)
    await withAuth(m.auth, async () => {
      let seen
      const r = await run(async (_a, _b, auth) => { seen = auth; return {} }, { access: 'leagueAdminOrSiteAdmin' })
      assert.equal(r.status, 200, JSON.stringify(who))
      assert.deepEqual(seen, expected)
      assert.deepEqual(m.roleCalls, ['L1'])
    })
  }
})

test('leagueAdminOrSiteAdmin：一般成員、非成員 403，沒登入 401，角色查詢失敗 500；handler 都不執行', async () => {
  const cases = [
    [{ userId: 'm', leagueRole: 'member' }, 403, NOT_ADMIN],
    [{ userId: 'x', leagueRole: null }, 403, NOT_ADMIN],
    [{ userId: null }, 401, '請先登入'],
    [{ userId: 'd', leagueRole: 'db-error' }, 500, '權限檢查失敗，請稍後再試'],
  ]
  for (const [who, status, error] of cases) {
    let called = 0
    await withAuth(adminOrSite(who).auth, async () => {
      const r = await run(async () => { called++; return {} }, { access: 'leagueAdminOrSiteAdmin' })
      assert.deepEqual([r.status, r.body.error, called], [status, error, 0], JSON.stringify(who))
    })
  }
  // 沒有聯盟編號：400（和 leagueMember／leagueAdmin 相同）
  const noId = await run(async () => ({}), { access: 'leagueAdminOrSiteAdmin' }, {})
  assert.deepEqual([noId.status, noId.body.error], [400, '缺少聯盟編號'])
})

test('驗證函式本身出錯（資料庫失敗）：500，不洩漏原始訊息，handler 不執行', async () => {
  let called = 0
  const orig = console.error; console.error = () => {}
  try {
    await withAuth({ requireLeagueMember: async () => { throw new Error('connect ECONNREFUSED') } }, async () => {
      const r = await run(async () => { called++; return {} }, { access: 'leagueMember' })
      assert.equal(r.status, 500)
      assert.ok(!/ECONNREFUSED/.test(r.body.error))
      assert.equal(called, 0)
    })
  } finally { console.error = orig }
})

test('cron：沒有或錯的密鑰 401；對的密鑰通過', async () => {
  const saved = process.env.CPBL_INGEST_SECRET
  process.env.CPBL_INGEST_SECRET = 'shh-test-secret'
  try {
    const noAuth = await run(async () => ({ ran: true }), { access: 'cron' })
    assert.equal(noAuth.status, 401)
    const wrong = await run(async () => ({ ran: true }), { access: 'cron' }, {}, new Request('http://x/', { headers: { authorization: 'Bearer nope' } }))
    assert.equal(wrong.status, 401)
    const good = await run(async () => ({ ran: true }), { access: 'cron' }, {}, new Request('http://x/', { headers: { authorization: 'Bearer shh-test-secret' } }))
    assert.deepEqual([good.status, good.body.ran], [200, true])
  } finally {
    if (saved === undefined) delete process.env.CPBL_INGEST_SECRET; else process.env.CPBL_INGEST_SECRET = saved
  }
})

test('handler 裡丟 ApiError 仍照舊處理（和 access 無關）', async () => {
  await withAuth({ getSessionUserId: async () => 'u1' }, async () => {
    const r = await run(async () => { throw new ApiError(409, '衝突') }, { access: 'session' })
    assert.deepEqual([r.status, r.body.error], [409, '衝突'])
  })
})
