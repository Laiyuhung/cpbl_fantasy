import test from 'node:test'
import assert from 'node:assert/strict'
import { withApi, ApiError } from '../src/lib/server/handler.js'

const call = async (h) => { const res = await withApi(h)(new Request('http://x/'), {}); return { status: res.status, body: await res.json() } }

test('成功：回傳物件 → { success: true, ...data }', async () => {
  const r = await call(async () => ({ count: 3 }))
  assert.equal(r.status, 200); assert.deepEqual(r.body, { success: true, count: 3 })
})
test('ApiError → 對應狀態碼與中文訊息', async () => {
  const r = await call(async () => { throw new ApiError(403, '只有發起人可以取消') })
  assert.equal(r.status, 403); assert.deepEqual(r.body, { success: false, error: '只有發起人可以取消' })
})
test('未預期錯誤 → 500，不洩漏原始訊息', async () => {
  const r = await call(async () => { throw new Error('connect ECONNREFUSED 10.0.0.1:5432') })
  assert.equal(r.status, 500); assert.equal(r.body.success, false)
  assert.ok(!/ECONNREFUSED|10\.0\.0\.1/.test(r.body.error)); assert.match(r.body.error, /[㐀-鿿]/)
})
test('回傳 Response 原樣送出', async () => {
  const res = await withApi(async () => new Response('x', { status: 401 }))(new Request('http://x/'), {})
  assert.equal(res.status, 401)
})

// ── body 不是 JSON、回傳值檢查、一律記 log ──
const post = (body) => new Request('http://x/api/t', { method: 'POST', body, headers: { 'content-type': 'application/json' } })
const run = async (h, req) => { const res = await withApi(h)(req, {}); return { status: res.status, body: await res.json() } }

test('body 不是 JSON → 400「請求內容格式不正確」（不是 500）', async () => {
  for (const bad of ['{oops', '', 'not json', '{"a":']) {
    const r = await run(async (req) => { await req.json(); return {} }, post(bad))
    assert.equal(r.status, 400, JSON.stringify(bad)); assert.deepEqual(r.body, { success: false, error: '請求內容格式不正確' })
  }
})
test('body 是合法 JSON 時照常運作，包含 text() 與其他方法', async () => {
  const r = await run(async (req) => ({ got: await req.json(), method: req.method, url: req.url }), post('{"a":1}'))
  assert.equal(r.status, 200); assert.deepEqual(r.body.got, { a: 1 }); assert.equal(r.body.method, 'POST'); assert.equal(r.body.url, 'http://x/api/t')
  const t = await run(async (req) => ({ text: await req.text() }), post('raw'))
  assert.equal(t.body.text, 'raw')
})
test('route 自己用 .catch() 處理壞 body 時，照自己的邏輯走', async () => {
  const r = await run(async (req) => ({ body: await req.json().catch(() => 'fallback') }), post('{x'))
  assert.equal(r.status, 200); assert.equal(r.body.body, 'fallback')
})
test('只有 JSON 解析錯誤變 400；handler 自己丟的其他錯誤不受影響', async () => {
  const r = await run(async () => { throw new TypeError('boom') }, post('{}'))
  assert.equal(r.status, 500)
})
test('回傳陣列／字串／數字／布林 → 500（避免被展開成壞掉的物件）；null／undefined → {}', async () => {
  for (const v of [[1, 2], 'str', 5, true]) {
    const r = await run(async () => v, post('{}')); assert.equal(r.status, 500, JSON.stringify(v)); assert.equal(r.body.success, false)
    assert.ok(!('0' in r.body))
  }
  for (const v of [null, undefined]) { const r = await run(async () => v, post('{}')); assert.deepEqual([r.status, r.body], [200, { success: true }]) }
  assert.deepEqual((await run(async () => ({}), post('{}'))).body, { success: true })
})
test('沒有 label 的 route 出錯也記 log（用請求路徑當前綴）；有 label 用 label', async () => {
  const logs = []; const orig = console.error; console.error = (...a) => logs.push(a)
  try {
    await run(async () => { throw new Error('x1') }, post('{}'))
    await withApi(async () => { throw new Error('x2') }, { label: 'my label' })(post('{}'), {})
  } finally { console.error = orig }
  assert.ok(logs.some((l) => l[0] === '[/api/t]' && l[1].message === 'x1'), JSON.stringify(logs.map((l) => l[0])))
  assert.ok(logs.some((l) => l[0] === '[my label]' && l[1].message === 'x2'))
})
