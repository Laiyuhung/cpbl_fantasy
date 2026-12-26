import test from 'node:test'
import assert from 'node:assert/strict'

// #236：密碼版本以使用者為單位快取；偽造簽章不會每個都打資料庫；快取滿了刪最舊的；沒快取過的查詢有每秒額度。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-for-tests-0123456789abcdef'
process.env.SESSION_SECRET = 's'.repeat(64)

const { issueSession, inspectSession, passwordVersion, rememberSessionVersion, _resetSessionCaches } = await import('../src/lib/shared/session.js')
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const HASH = '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234'

async function withDb(rows, fn) {
  const orig = globalThis.fetch
  _resetSessionCaches()
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    const id = /manager_id=eq\.([0-9a-f-]+)/.exec(String(url))[1]
    const row = rows(id)
    return { ok: true, status: 200, json: async () => (row ? [row] : []) }
  }
  try { return await fn(calls) } finally { globalThis.fetch = orig }
}

test('同一個使用者帶 50 種偽造簽章：資料庫查詢有上限（首次＋每秒 3 次重查），沒有 valid，被限流的當 unavailable 不是 invalid', async () => {
  await withDb(() => ({ password: HASH, session_epoch: 0 }), async (calls) => {
    const states = []
    const startedAt = Date.now()
    for (let i = 0; i < 50; i++) {
      states.push((await inspectSession(uuid(1), `v2.${Math.floor(Date.now() / 1000)}.${i.toString(16).padStart(64, '0')}`)).state)
    }
    assert.ok(!states.includes('valid'))
    assert.ok(states.every((x) => x === 'invalid' || x === 'unavailable'))
    assert.ok(states.includes('unavailable'), '超過每使用者額度後要當 unavailable')
    // 每秒最多 3 次重查：整份測試跑過幾個秒就多算幾次（機器忙的時候 50 次迴圈可能跨過 2 個以上的秒邊界）
    const seconds = Math.floor(Date.now() / 1000) - Math.floor(startedAt / 1000) + 1
    assert.ok(calls.length <= 1 + 3 * seconds, `查了 ${calls.length} 次（${seconds} 個秒內最多 1 + 3 × ${seconds}）`)
  })
})

test('同一個使用者的正常 session 與偽造簽章共用同一份版本：正常的仍然 valid', async () => {
  await withDb(() => ({ password: HASH, session_epoch: 0 }), async (calls) => {
    await inspectSession(uuid(2), `v2.${Math.floor(Date.now() / 1000)}.${'a'.repeat(64)}`)
    const good = await issueSession(uuid(2), await passwordVersion(HASH), 0)
    assert.equal((await inspectSession(uuid(2), good)).state, 'valid')
    assert.equal(calls.length, 1)
  })
})

const PW2 = '$2a$10$ZZZZZZZZZZZZZZZZZZZZZZABCDEFGHIJKLMNOPQRSTUVWXYZ01234'

test('剛建立快取就換密碼、馬上簽發新 session：立刻 valid，不用等 3 秒（#236 回歸）', async () => {
  let password = HASH
  await withDb(() => ({ password, session_epoch: 0 }), async (calls) => {
    const t0 = Date.now()
    const old = await issueSession(uuid(3), await passwordVersion(HASH), 0, t0)
    assert.equal((await inspectSession(uuid(3), old, { nowMs: t0 })).state, 'valid')
    password = PW2
    const fresh = await issueSession(uuid(3), await passwordVersion(PW2), 0, t0 + 1000)
    for (const dt of [1000, 1000]) assert.equal((await inspectSession(uuid(3), fresh, { nowMs: t0 + dt })).state, 'valid')
    rememberSessionVersion(uuid(3), await passwordVersion(PW2), 0) // 操作的那個 instance 會做的事
    assert.equal((await inspectSession(uuid(3), old, { nowMs: t0 + 1000 })).state, 'invalid', '舊 session 要失效')
    assert.ok(calls.length <= 3)
  })
})

test('剛建立快取就「登出其他所有裝置」（世代加 1）、馬上用換發的新 session：立刻 valid；舊世代失效', async () => {
  let epoch = 0
  await withDb(() => ({ password: HASH, session_epoch: epoch }), async () => {
    const t0 = Date.now()
    const v = await passwordVersion(HASH)
    const old = await issueSession(uuid(4), v, 0, t0)
    assert.equal((await inspectSession(uuid(4), old, { nowMs: t0 })).state, 'valid')
    epoch = 1
    const fresh = await issueSession(uuid(4), v, 1, t0 + 1000)
    assert.equal((await inspectSession(uuid(4), fresh, { nowMs: t0 + 1000 })).state, 'valid')
    rememberSessionVersion(uuid(4), v, 1)
    assert.equal((await inspectSession(uuid(4), old, { nowMs: t0 + 1000 })).state, 'invalid')
  })
})

test('重查時資料庫失敗：當 unavailable，不沿用舊版本判成 invalid（不會把剛換發新 session 的人登出）', async () => {
  await withDb(() => ({ password: HASH, session_epoch: 0 }), async () => {
    const t0 = Date.now()
    const old = await issueSession(uuid(5), await passwordVersion(HASH), 0, t0)
    assert.equal((await inspectSession(uuid(5), old, { nowMs: t0 })).state, 'valid')
    const orig = globalThis.fetch
    globalThis.fetch = async () => { throw new Error('db down') }
    try {
      const fresh = await issueSession(uuid(5), await passwordVersion(PW2), 0, t0 + 1000)
      assert.equal((await inspectSession(uuid(5), fresh, { nowMs: t0 + 1000 })).state, 'unavailable')
    } finally { globalThis.fetch = orig }
  })
})

// 130 個沒快取過的使用者、帳號不存在（資料庫回空）：額度內的查到「沒有這個帳號」＝invalid，超過額度的查不了＝unavailable
async function runQuotaLoop() {
  return withDb(() => null, async (calls) => {
    const out = []
    for (let i = 0; i < 130; i++) out.push((await inspectSession(uuid(1000 + i), `v2.${Math.floor(Date.now() / 1000)}.${'b'.repeat(64)}`)).state)
    return { queries: calls.length, invalid: out.filter((s) => s === 'invalid').length, unavailable: out.filter((s) => s === 'unavailable').length }
  })
}

test('沒快取過的使用者查詢有每秒額度：超過的當成暫時查不到（unavailable），不是 invalid', async (t) => {
  // 額度是以「牆上時鐘的秒」計算：迴圈剛好跨過整秒就會重新計數（約 1% 機率讓 CI 偶爾失敗）。把 Date 固定在一個時間點
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 12, 0, 0, 500) })
  // 精確值：額度被改小（例如 100 → 50）或被拿掉都會失敗
  assert.deepEqual(await runQuotaLoop(), { queries: 100, invalid: 100, unavailable: 30 })
})

test('_resetSessionCaches 也重置額度：同一個進程、同一個固定秒連跑兩次，兩次都是 100 次查詢', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26, 12, 0, 0, 500) })
  const first = await runQuotaLoop()
  const second = await runQuotaLoop() // withDb 開頭會呼叫 _resetSessionCaches
  assert.deepEqual(second, first)
  assert.equal(second.queries, 100)
})
