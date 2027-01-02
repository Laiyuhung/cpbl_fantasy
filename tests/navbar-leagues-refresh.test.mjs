// 側欄聯盟清單重讀規則（src/lib/client/navbarLeaguesRefresh.js）：
// 站內切頁、視窗 focus、分頁切回來時重讀，但有 30 秒下限、同時只一個、遲到的回應不覆蓋、失敗保留舊清單、登出後不寫回。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  LEAGUES_REFETCH_MIN_INTERVAL_MS,
  shouldRefetchLeagues,
  createLatestWinsGate,
  createLeaguesRefresher,
} from '../src/lib/client/navbarLeaguesRefresh.js'

const MIN = 30_000

// ── shouldRefetchLeagues ───────────────────────────────────────────
test('下限預設 30 秒', () => {
  assert.equal(LEAGUES_REFETCH_MIN_INTERVAL_MS, 30_000)
})

test('距離上次成功讀取未滿 30 秒不重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 100_000 + MIN - 1, lastFetchedAt: 100_000, inFlight: false, userId: 'u1', minIntervalMs: MIN }), false)
  assert.equal(shouldRefetchLeagues({ now: 100_000, lastFetchedAt: 100_000, inFlight: false, userId: 'u1' }), false)
})

test('滿 30 秒重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 100_000 + MIN, lastFetchedAt: 100_000, inFlight: false, userId: 'u1', minIntervalMs: MIN }), true)
  assert.equal(shouldRefetchLeagues({ now: 100_000 + MIN + 5000, lastFetchedAt: 100_000, inFlight: false, userId: 'u1' }), true)
})

test('從沒讀過（lastFetchedAt 為 0）就重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 5, lastFetchedAt: 0, inFlight: false, userId: 'u1' }), true)
})

test('正在進行中不重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 999_999, lastFetchedAt: 0, inFlight: true, userId: 'u1' }), false)
})

test('沒有 userId（訪客）不重讀', () => {
  assert.equal(shouldRefetchLeagues({ now: 999_999, lastFetchedAt: 0, inFlight: false, userId: '' }), false)
  assert.equal(shouldRefetchLeagues({ now: 999_999, lastFetchedAt: 0, inFlight: false, userId: null }), false)
  assert.equal(shouldRefetchLeagues({ now: 999_999, lastFetchedAt: 0, inFlight: false, userId: undefined }), false)
})

// ── createLatestWinsGate ──────────────────────────────────────────
test('後送的請求先回來：較早的請求晚到時不能寫入', () => {
  const gate = createLatestWinsGate()
  const older = gate.begin()
  const newer = gate.begin()
  assert.equal(gate.tryCommit(newer), true)
  assert.equal(gate.tryCommit(older), false)
})

test('依序回來：兩個都能寫入', () => {
  const gate = createLatestWinsGate()
  const a = gate.begin()
  const b = gate.begin()
  assert.equal(gate.tryCommit(a), true)
  assert.equal(gate.tryCommit(b), true)
})

test('invalidate 之後，之前送出的請求全部作廢', () => {
  const gate = createLatestWinsGate()
  const a = gate.begin()
  gate.invalidate()
  assert.equal(gate.tryCommit(a), false)
  const b = gate.begin()
  assert.equal(gate.tryCommit(b), true)
})

// ── createLeaguesRefresher ────────────────────────────────────────
function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function setup({ userId = 'u1', startAt = 1_000_000 } = {}) {
  const state = { userId, now: startAt, leagues: ['old'], errors: [], calls: [] }
  const refresher = createLeaguesRefresher({
    load: (uid) => {
      const d = deferred()
      state.calls.push({ uid, d })
      return d.promise
    },
    getUserId: () => state.userId,
    apply: (leagues) => { state.leagues = leagues },
    onError: (err) => state.errors.push(err),
    now: () => state.now,
    minIntervalMs: MIN,
  })
  return { state, refresher }
}

test('重讀器：沒讀過就送出，成功後寫入並開始計算 30 秒下限', async () => {
  const { state, refresher } = setup()
  const p = refresher.maybeRefresh()
  assert.ok(p)
  assert.equal(state.calls.length, 1)
  state.calls[0].d.resolve({ userId: 'u1', leagues: ['new'] })
  assert.equal(await p, true)
  assert.deepEqual(state.leagues, ['new'])
  assert.equal(refresher.getLastFetchedAt(), state.now)

  state.now += MIN - 1
  assert.equal(refresher.maybeRefresh(), null)
  assert.equal(state.calls.length, 1)
  state.now += 1
  assert.ok(refresher.maybeRefresh())
  assert.equal(state.calls.length, 2)
})

test('重讀器：已有一個在進行中就不再送', async () => {
  const { state, refresher } = setup()
  const p = refresher.maybeRefresh()
  assert.equal(refresher.maybeRefresh(), null)
  assert.equal(refresher.maybeRefresh(), null)
  assert.equal(state.calls.length, 1)
  assert.equal(refresher.isInFlight(), true)
  state.calls[0].d.resolve({ userId: 'u1', leagues: [] })
  await p
  assert.equal(refresher.isInFlight(), false)
})

test('重讀器：沒有 userId 不送', () => {
  const { state, refresher } = setup({ userId: '' })
  assert.equal(refresher.maybeRefresh(), null)
  assert.equal(state.calls.length, 0)
})

test('重讀器：讀取失敗保留舊清單、記錄錯誤，下一次可以馬上重試', async () => {
  const { state, refresher } = setup()
  const p = refresher.maybeRefresh()
  state.calls[0].d.reject(new Error('boom'))
  assert.equal(await p, false)
  assert.deepEqual(state.leagues, ['old'])
  assert.equal(state.errors.length, 1)
  assert.equal(refresher.getLastFetchedAt(), 0)
  assert.equal(refresher.isInFlight(), false)
  assert.ok(refresher.maybeRefresh(), '失敗不計入下限，下一次觸發要能重試')
  assert.equal(state.calls.length, 2)
})

test('重讀器：失敗時即使上次成功未滿 30 秒也不清空，且仍以上次成功時間計算下限', async () => {
  const { state, refresher } = setup()
  const p1 = refresher.maybeRefresh()
  state.calls[0].d.resolve({ userId: 'u1', leagues: ['a'] })
  await p1
  const okAt = state.now
  state.now += MIN
  const p2 = refresher.maybeRefresh()
  state.calls[1].d.reject(new Error('network'))
  await p2
  assert.deepEqual(state.leagues, ['a'])
  assert.equal(refresher.getLastFetchedAt(), okAt)
  assert.ok(refresher.maybeRefresh())
})

test('重讀器：使用者登出（reset）後，遲到的回應不能把清單寫回來', async () => {
  const { state, refresher } = setup()
  const p = refresher.maybeRefresh()
  // 登出：側欄清空、使用者變空字串
  refresher.reset()
  state.userId = ''
  state.leagues = []
  state.calls[0].d.resolve({ userId: 'u1', leagues: ['should-not-come-back'] })
  assert.equal(await p, false)
  assert.deepEqual(state.leagues, [])
})

test('重讀器：即使沒呼叫 reset，回應時使用者已不同也不寫入', async () => {
  const { state, refresher } = setup()
  const p = refresher.maybeRefresh()
  state.userId = 'u2'
  state.calls[0].d.resolve({ userId: 'u1', leagues: ['u1-leagues'] })
  assert.equal(await p, false)
  assert.deepEqual(state.leagues, ['old'])
})

test('重讀器：伺服器說已是訪客或回應屬於別的使用者時不寫入（保留舊清單）', async () => {
  const { state, refresher } = setup()
  const p1 = refresher.maybeRefresh()
  state.calls[0].d.resolve({ userId: '', leagues: null })
  assert.equal(await p1, false)
  state.now += MIN
  const p2 = refresher.maybeRefresh()
  state.calls[1].d.resolve({ userId: 'someone-else', leagues: ['x'] })
  assert.equal(await p2, false)
  assert.deepEqual(state.leagues, ['old'])
})

test('重讀器：回應亂序（登出再登入後舊請求較晚回來）不覆蓋新結果', async () => {
  const { state, refresher } = setup()
  const pOld = refresher.maybeRefresh()
  // 登出又用同一個帳號登入：舊請求還沒回來，新請求已送出
  refresher.reset()
  const pNew = refresher.maybeRefresh()
  assert.equal(state.calls.length, 2)
  state.calls[1].d.resolve({ userId: 'u1', leagues: ['newest'] })
  assert.equal(await pNew, true)
  state.calls[0].d.resolve({ userId: 'u1', leagues: ['stale'] })
  assert.equal(await pOld, false)
  assert.deepEqual(state.leagues, ['newest'])
})

test('重讀器：重讀進行中別的來源寫了較新的清單（markFetched），重讀晚回來不覆蓋', async () => {
  const { state, refresher } = setup()
  const p = refresher.maybeRefresh()
  // 例如 leagues-changed 或 auth-changed 先寫入
  state.leagues = ['from-leagues-changed']
  refresher.markFetched(state.now)
  state.calls[0].d.resolve({ userId: 'u1', leagues: ['stale-refetch'] })
  assert.equal(await p, false)
  assert.deepEqual(state.leagues, ['from-leagues-changed'])
})

test('重讀器：markFetched 帶入資料讀到的時間，下限從那時起算（舊快取會馬上重讀）', () => {
  const { state, refresher } = setup()
  refresher.markFetched(state.now - 10_000)
  assert.equal(refresher.maybeRefresh(), null)
  assert.equal(state.calls.length, 0)

  refresher.markFetched(state.now - MIN - 1)
  assert.ok(refresher.maybeRefresh())
  assert.equal(state.calls.length, 1)
})

test('重讀器：load 同步丟錯也當作失敗處理', async () => {
  const refresher = createLeaguesRefresher({
    load: () => { throw new Error('sync') },
    getUserId: () => 'u1',
    apply: () => { throw new Error('should not apply') },
    onError: () => {},
  })
  assert.equal(await refresher.maybeRefresh(), false)
  assert.equal(refresher.isInFlight(), false)
})

// ── Navbar 接線（靜態檢查：觸發時機與既有事件沒被改掉） ───────────────
const navbar = readFileSync(new URL('../src/components/Navbar.js', import.meta.url), 'utf8')

test('Navbar：切頁、focus、visibilitychange 都會呼叫重讀', () => {
  assert.match(navbar, /useEffect\(\(\) => \{\s*refetchLeaguesIfStale\(\)\s*\}, \[pathname, refetchLeaguesIfStale\]\)/)
  assert.match(navbar, /window\.addEventListener\('focus', onFocus\)/)
  assert.match(navbar, /document\.addEventListener\('visibilitychange', onVisibility\)/)
  assert.match(navbar, /document\.visibilityState === 'visible'/)
})

test('Navbar：重讀繞過舊快取（forceRefresh），leagues-changed 與 auth-changed 照舊', () => {
  assert.match(navbar, /getNavbarBootstrap\(\{ forceRefresh: true \}\)/)
  assert.match(navbar, /const handler = \(\) => \{ if \(userId\) fetchLeagues\(userId\) \}\s*window\.addEventListener\('leagues-changed', handler\)/)
  assert.match(navbar, /const handler = \(\) => hydrateFromBootstrap\(true\)\s*window\.addEventListener\('auth-changed', handler\)/)
})
