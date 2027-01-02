// 導覽列 bootstrap 模組快取（src/lib/client/api/leagueRead.js）：側欄重讀會用 forceRefresh，
// 可能和還沒回來的舊請求重疊，舊回應晚到時不能把快取改回舊資料；登出清快取後回來的也不能寫回。
import test from 'node:test'
import assert from 'node:assert/strict'
import { getNavbarBootstrap, clearNavbarBootstrapCache, getNavbarBootstrapFetchedAt } from '../src/lib/client/api/leagueRead.js'

// 假的 fetch：每次呼叫排進佇列，由測試決定哪個先回來
function installFetch() {
  const realFetch = globalThis.fetch
  const pending = []
  globalThis.fetch = (url) => {
    let resolve
    const p = new Promise((res) => { resolve = res })
    pending.push({ url: String(url), respond: (body) => resolve(new Response(JSON.stringify({ success: true, ...body }), { status: 200, headers: { 'Content-Type': 'application/json' } })) })
    return p
  }
  return { pending, restore: () => { globalThis.fetch = realFetch } }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

test('forceRefresh 重疊時，較早的回應晚到不會蓋掉快取裡較新的資料', async (t) => {
  clearNavbarBootstrapCache()
  const f = installFetch()
  t.after(() => { f.restore(); clearNavbarBootstrapCache() })

  const older = getNavbarBootstrap({ forceRefresh: true })
  const newer = getNavbarBootstrap({ forceRefresh: true })
  assert.equal(f.pending.length, 2)
  assert.ok(f.pending.every((c) => c.url.includes('/api/navbar/bootstrap')))

  f.pending[1].respond({ isGuest: false, user: null, leagues: [{ league_id: 'new' }] })
  await newer
  f.pending[0].respond({ isGuest: false, user: null, leagues: [{ league_id: 'stale' }] })
  const olderData = await older
  assert.deepEqual(olderData.leagues, [{ league_id: 'stale' }], '呼叫端仍拿到自己的回應')

  const cached = await getNavbarBootstrap()
  assert.deepEqual(cached.leagues, [{ league_id: 'new' }])
  assert.equal(f.pending.length, 2, '讀快取不再打 API')
  assert.ok(getNavbarBootstrapFetchedAt() > 0)
})

test('登出（clearNavbarBootstrapCache）之後才回來的回應不寫進快取', async (t) => {
  clearNavbarBootstrapCache()
  const f = installFetch()
  t.after(() => { f.restore(); clearNavbarBootstrapCache() })

  const req = getNavbarBootstrap({ forceRefresh: true })
  clearNavbarBootstrapCache()
  f.pending[0].respond({ isGuest: false, user: null, leagues: [{ league_id: 'x' }] })
  await req
  assert.equal(getNavbarBootstrapFetchedAt(), 0)

  // 快取是空的：下一次讀取要重新打 API
  const next = getNavbarBootstrap()
  await tick()
  assert.equal(f.pending.length, 2)
  f.pending[1].respond({ isGuest: true, user: null, leagues: [] })
  assert.equal((await next).isGuest, true)
})

test('舊的 inFlight 結束時不會清掉較新的 inFlight（同時的一般讀取會共用新請求）', async (t) => {
  clearNavbarBootstrapCache()
  const f = installFetch()
  t.after(() => { f.restore(); clearNavbarBootstrapCache() })

  const older = getNavbarBootstrap({ forceRefresh: true })
  const newer = getNavbarBootstrap({ forceRefresh: true })
  f.pending[0].respond({ isGuest: true, user: null, leagues: [] })
  await older
  const shared = getNavbarBootstrap()
  await tick()
  assert.equal(f.pending.length, 2, '新請求還在進行中：一般讀取共用它，不另外送')
  f.pending[1].respond({ isGuest: true, user: null, leagues: [{ league_id: 'n' }] })
  assert.deepEqual((await shared).leagues, [{ league_id: 'n' }])
  await newer
})
