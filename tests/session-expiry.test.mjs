import test from 'node:test'
import assert from 'node:assert/strict'

// #131／#132：session 有效期限（半年、滑動換發）、舊格式過渡期、session 世代（登出其他所有裝置）。
// 假的 fetch 當資料庫（managers：password、session_epoch）；用 nowMs 參數模擬時間經過。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://db.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-for-tests-0123456789abcdef'
process.env.SESSION_SECRET = 's'.repeat(64)

const S = await import('../src/lib/shared/session.js')
const { issueSession, parseSession, inspectSession, signUserId, passwordVersion, rememberSessionVersion, _resetSessionCaches,
  SESSION_MAX_AGE_SEC, SESSION_REFRESH_AFTER_SEC, LEGACY_ACCEPT_UNTIL_MS } = S
const ID = '11111111-2222-3333-4444-555555555555'
const HASH = '$2a$10$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ01234'
const DAY = 86400e3
const NOW = Date.parse('2026-12-20T00:00:00Z')

function db({ password = HASH, epoch = 0, hasEpochColumn = true } = {}) {
  const calls = []
  const state = { password, epoch }
  globalThis.fetch = async (url) => {
    const u = String(url)
    calls.push(u)
    if (!hasEpochColumn && u.includes('session_epoch')) return { ok: false, status: 400, json: async () => ({ code: '42703' }) }
    const row = u.includes('session_epoch') ? { password: state.password, session_epoch: state.epoch } : { password: state.password }
    return { ok: true, status: 200, json: async () => [row] }
  }
  return { state, calls }
}
const version = () => passwordVersion(HASH)
const withDb = async (opts, fn) => {
  const orig = globalThis.fetch
  _resetSessionCaches()
  try { return await fn(db(opts)) } finally { globalThis.fetch = orig }
}

test('issueSession／parseSession：v2 格式、簽發時間在簽章裡', async () => {
  const v = await issueSession(ID, 'ver1', 0, NOW)
  assert.match(v, /^v2\.\d+\.[0-9a-f]{64}$/)
  assert.deepEqual(parseSession(v), { kind: 'v2', iat: Math.floor(NOW / 1000), sig: v.split('.')[2] })
  assert.equal(parseSession('a'.repeat(64)).kind, 'legacy')
  for (const bad of ['', 'v2.', 'v2.1.xyz', 'v3.1.' + 'a'.repeat(64), 'a'.repeat(63), null, undefined]) assert.equal(parseSession(bad), null, String(bad))
})

test('新簽發的 session：有效，不用換發', async () => {
  await withDb({}, async () => {
    const v = await issueSession(ID, await version(), 0, NOW)
    const r = await inspectSession(ID, v, { nowMs: NOW + 1000 })
    assert.deepEqual([r.state, r.refresh], ['valid', null])
  })
})

test('簽發超過 7 天：仍有效，並給一個新的 session 換發（滑動）', async () => {
  await withDb({}, async () => {
    const v = await issueSession(ID, await version(), 0, NOW)
    const later = NOW + (SESSION_REFRESH_AFTER_SEC + 60) * 1000
    const r = await inspectSession(ID, v, { nowMs: later })
    assert.equal(r.state, 'valid')
    assert.ok(r.refresh, '要換發')
    assert.equal(parseSession(r.refresh).iat, Math.floor(later / 1000), '新的簽發時間是現在')
    // 換發出來的 session 本身有效，而且短時間內不會再換發
    const again = await inspectSession(ID, r.refresh, { nowMs: later + 1000 })
    assert.deepEqual([again.state, again.refresh], ['valid', null])
  })
})

test('超過半年：失效（不問資料庫）；簽發時間在未來太多也失效；改簽發時間會讓簽章不符', async () => {
  await withDb({}, async ({ calls }) => {
    const v = await issueSession(ID, await version(), 0, NOW)
    const expired = await inspectSession(ID, v, { nowMs: NOW + (SESSION_MAX_AGE_SEC + 60) * 1000 })
    assert.equal(expired.state, 'invalid')
    assert.equal(calls.length, 0, '過期不需要問資料庫')
    const future = await inspectSession(ID, v, { nowMs: NOW - 3600e3 })
    assert.equal(future.state, 'invalid')
    // 把簽發時間改成最近（想延長壽命）→ 簽章不符
    const [, , sig] = v.split('.')
    const forged = `v2.${Math.floor(NOW / 1000) + 86400 * 100}.${sig}`
    assert.equal((await inspectSession(ID, forged, { nowMs: NOW + 86400e3 * 100 })).state, 'invalid')
  })
})

test('正好在半年內：有效（邊界）', async () => {
  await withDb({}, async () => {
    const v = await issueSession(ID, await version(), 0, NOW)
    const r = await inspectSession(ID, v, { nowMs: NOW + (SESSION_MAX_AGE_SEC - 60) * 1000 })
    assert.equal(r.state, 'valid')
  })
})

test('登出其他所有裝置：世代加 1 之後，舊世代的 session 失效；新世代簽發的有效', async () => {
  await withDb({ epoch: 0 }, async ({ state }) => {
    const old = await issueSession(ID, await version(), 0, NOW)
    assert.equal((await inspectSession(ID, old, { nowMs: NOW + 1000 })).state, 'valid')
    state.epoch = 1
    rememberSessionVersion(ID, await version(), 1) // 操作的那個 instance 立刻清掉驗證記錄
    assert.equal((await inspectSession(ID, old, { nowMs: NOW + 2000 })).state, 'invalid', '舊世代立刻失效')
    const fresh = await issueSession(ID, await version(), 1, NOW + 2000)
    assert.equal((await inspectSession(ID, fresh, { nowMs: NOW + 3000 })).state, 'valid')
  })
})

test('改密碼：舊 session 失效（維持原本行為）', async () => {
  await withDb({}, async ({ state }) => {
    const v = await issueSession(ID, await version(), 0, NOW)
    assert.equal((await inspectSession(ID, v, { nowMs: NOW + 1000 })).state, 'valid')
    state.password = '$2a$10$ZZZZZZZZZZZZZZZZZZZZZZabcdefghijklmnopqrstuvwxyz01234'
    _resetSessionCaches()
    assert.equal((await inspectSession(ID, v, { nowMs: NOW + 2000 })).state, 'invalid')
  })
})

test('舊格式：過渡期內有效並換發成 v2；過渡期結束後一律失效', async () => {
  await withDb({}, async () => {
    const legacy = await signUserId(ID, await version())
    const r = await inspectSession(ID, legacy, { nowMs: NOW })
    assert.equal(r.state, 'valid')
    assert.match(r.refresh, /^v2\./, '換發成新格式')
    assert.equal((await inspectSession(ID, r.refresh, { nowMs: NOW + 1000 })).state, 'valid')
    _resetSessionCaches()
    const after = await inspectSession(ID, legacy, { nowMs: LEGACY_ACCEPT_UNTIL_MS + 1000 })
    assert.equal(after.state, 'invalid')
  })
})

test('舊格式簽章不符（偽造）：失效', async () => {
  await withDb({}, async () => {
    assert.equal((await inspectSession(ID, 'a'.repeat(64), { nowMs: NOW })).state, 'invalid')
  })
})

test('資料庫還沒有 session_epoch 欄位（migration 尚未套用）：世代視為 0，不會把任何人登出', async () => {
  await withDb({ hasEpochColumn: false }, async ({ calls }) => {
    const v = await issueSession(ID, await version(), 0, NOW)
    assert.equal((await inspectSession(ID, v, { nowMs: NOW + 1000 })).state, 'valid')
    assert.ok(calls.some((u) => u.includes('select=password') && !u.includes('session_epoch')), '改查只含密碼的欄位')
  })
})

test('格式不對的值、缺少 userId：invalid', async () => {
  await withDb({}, async () => {
    assert.equal((await inspectSession(ID, 'v2.1.zzz')).state, 'invalid')
    assert.equal((await inspectSession(null, 'a'.repeat(64))).state, 'invalid')
    assert.equal((await inspectSession('not-a-uuid', 'a'.repeat(64))).state, 'invalid')
    assert.equal((await inspectSession(ID, '')).state, 'invalid')
  })
})
