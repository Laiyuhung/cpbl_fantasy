import test from 'node:test'
import assert from 'node:assert/strict'

// isSiteAdmin：畫面顯示用的呼叫會快取 30 秒；授權用的呼叫（{ fresh: true }）每次都查資料庫，撤銷管理員要立刻生效。
// 用假的 fetch 當資料庫（admin 資料表），計算實際查了幾次。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'

test('授權用（fresh）不吃快取，顯示用才吃快取', async () => {
  let isAdminRow = true
  let calls = 0
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).includes('/rest/v1/admin')) {
      calls++
      return new Response(JSON.stringify(isAdminRow ? [{ manager_id: 'u1' }] : []), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    const { isSiteAdmin, _clearAdminCache } = await import('../src/lib/server/auth.js')
    _clearAdminCache()

    assert.equal(await isSiteAdmin('u1'), true)
    assert.equal(await isSiteAdmin('u1'), true)
    assert.equal(calls, 1, '顯示用：第二次吃快取，只查 1 次')

    isAdminRow = false // 這位管理員被撤銷了
    assert.equal(await isSiteAdmin('u1'), true, '顯示用：快取期間仍是舊答案（可接受）')
    assert.equal(await isSiteAdmin('u1', { fresh: true }), false, '授權用：立刻得到最新答案＝不是管理員')
    assert.equal(calls, 2, '授權用：多查了一次資料庫')
    assert.equal(await isSiteAdmin('u1'), false, '授權用查到的新結果也會更新快取')

    assert.equal(await isSiteAdmin(null, { fresh: true }), false, '沒有登入身分一律不是管理員')
  } finally {
    globalThis.fetch = realFetch
  }
})
