import test from 'node:test'
import assert from 'node:assert/strict'
import { apiFetch, ApiClientError, setUnauthorizedHandler } from '../src/lib/client/apiFetch.js'

function mockFetch(handler) {
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return handler(url, init) }
  return calls
}
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

test.afterEach(() => { setUnauthorizedHandler(null) })

test('GET：query 轉網址參數，略過空值', async () => {
  const calls = mockFetch(() => json(200, { success: true, x: 1 }))
  const data = await apiFetch('/api/a', { query: { league_id: 'L', manager_id: undefined, t: '', n: 0 } })
  assert.equal(data.x, 1)
  assert.equal(calls[0].url, '/api/a?league_id=L&n=0')
  assert.equal(calls[0].init.method, 'GET')
})

test('有 body 預設 POST，序列化並帶 JSON header', async () => {
  const calls = mockFetch(() => json(200, { success: true }))
  await apiFetch('/api/b', { body: { a: 1 } })
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json')
  assert.equal(calls[0].init.body, '{"a":1}')
})

test('失敗時用伺服器的中文 error，帶 status', async () => {
  mockFetch(() => json(403, { success: false, error: '無權限' }))
  await assert.rejects(apiFetch('/api/c'), (e) => e instanceof ApiClientError && e.status === 403 && e.message === '無權限')
})

test('伺服器沒給 error 用 fallbackError', async () => {
  mockFetch(() => json(500, {}))
  await assert.rejects(apiFetch('/api/c', { fallbackError: '讀取失敗' }), (e) => e.message === '讀取失敗' && e.status === 500)
})

test('HTTP 200 但 success 不是 true：strict 預設視為失敗，strict:false 放行', async () => {
  mockFetch(() => json(200, { name: 'x' }))
  await assert.rejects(apiFetch('/api/d'), ApiClientError)
  const data = await apiFetch('/api/d', { strict: false })
  assert.equal(data.name, 'x')
})

test('strict:false 仍會擋 success:false 與非 2xx', async () => {
  mockFetch(() => json(200, { success: false, error: '壞了' }))
  await assert.rejects(apiFetch('/api/d', { strict: false }), (e) => e.message === '壞了')
  mockFetch(() => json(401, { error: '請先登入' }))
  await assert.rejects(apiFetch('/api/d', { strict: false }), (e) => e.status === 401)
})

test('回應不是 JSON：丟中文錯誤而不是 SyntaxError', async () => {
  mockFetch(() => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <') } }))
  await assert.rejects(apiFetch('/api/e'), (e) => e instanceof ApiClientError && /502/.test(e.message) && !/Unexpected/.test(e.message))
  mockFetch(() => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x') } }))
  await assert.rejects(apiFetch('/api/e'), (e) => e.message === '伺服器回應格式錯誤，請稍後再試')
})

test('網路錯誤轉成中文', async () => {
  mockFetch(() => { throw new TypeError('Failed to fetch') })
  await assert.rejects(apiFetch('/api/f'), (e) => e instanceof ApiClientError && /網路/.test(e.message))
})

test('逾時轉成中文；呼叫端取消原樣丟出', async () => {
  mockFetch(() => { const e = new Error('t'); e.name = 'TimeoutError'; throw e })
  await assert.rejects(apiFetch('/api/g'), (e) => e instanceof ApiClientError && /太慢/.test(e.message))
  mockFetch(() => { const e = new Error('a'); e.name = 'AbortError'; throw e })
  await assert.rejects(apiFetch('/api/g'), (e) => e.name === 'AbortError')
})

test('401 會呼叫已註冊的 onUnauthorized', async () => {
  let n = 0
  setUnauthorizedHandler(() => { n++ })
  mockFetch(() => json(401, { success: false, error: '請先登入' }))
  await assert.rejects(apiFetch('/api/h'), (e) => e.status === 401)
  assert.equal(n, 1)
})

test('請求帶有逾時 signal', async () => {
  const calls = mockFetch(() => json(200, { success: true }))
  await apiFetch('/api/i')
  assert.ok(calls[0].init.signal)
  await apiFetch('/api/i', { timeoutMs: 0 })
  assert.equal(calls[1].init.signal, undefined)
})

test('逾時真的會中斷請求並轉成中文', async () => {
  globalThis.fetch = (url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason))
  })
  const keepAlive = setTimeout(() => {}, 5000) // AbortSignal.timeout 的計時器不會撐住事件迴圈
  try {
    const started = Date.now()
    await assert.rejects(apiFetch('/api/slow', { timeoutMs: 30 }), (e) => e instanceof ApiClientError && e.status === 0 && /太慢/.test(e.message))
    assert.ok(Date.now() - started < 2000)
  } finally { clearTimeout(keepAlive) }
})

test('cache 選項會傳給 fetch；沒給就不帶', async () => {
  const calls = mockFetch(() => json(200, { success: true }))
  await apiFetch('/api/j', { cache: 'no-store' })
  await apiFetch('/api/j')
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal('cache' in calls[1].init, false)
})

test('失敗時 error.data 保留伺服器回應（呼叫端可讀額外欄位）', async () => {
  mockFetch(() => json(409, { success: false, error: '已被搶先', blocked: true }))
  await assert.rejects(apiFetch('/api/k'), (e) => e.data?.blocked === true && e.status === 409)
})

test('401 但回應不是 JSON 也會呼叫 onUnauthorized；其他狀態不會', async () => {
  let n = 0
  setUnauthorizedHandler(() => { n++ })
  mockFetch(() => ({ ok: false, status: 401, json: async () => { throw new SyntaxError('x') } }))
  await assert.rejects(apiFetch('/api/l'), (e) => e.status === 401)
  mockFetch(() => json(403, { success: false, error: '無權限' }))
  await assert.rejects(apiFetch('/api/l'), (e) => e.status === 403)
  assert.equal(n, 1)
})

test('responseOf：伺服器有回應（成功或失敗）都回傳內容，連不上才丟出', async () => {
  const { responseOf } = await import('../src/lib/client/apiFetch.js')
  mockFetch(() => json(200, { success: true, a: 1 }))
  assert.deepEqual(await responseOf(apiFetch('/api/m')), { success: true, a: 1 })
  mockFetch(() => json(403, { success: false, error: '無權限' }))
  assert.deepEqual(await responseOf(apiFetch('/api/m')), { success: false, error: '無權限' })
  mockFetch(() => { throw new TypeError('Failed to fetch') })
  await assert.rejects(responseOf(apiFetch('/api/m')), ApiClientError)
  mockFetch(() => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('x') } }))
  await assert.rejects(responseOf(apiFetch('/api/m')), (e) => e.status === 502)
})
