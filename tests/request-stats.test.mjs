import test from 'node:test'
import assert from 'node:assert/strict'
import { withApi } from '../src/lib/server/handler.js'
import { countedFetch, getStats } from '../src/lib/server/requestStats.js'

test('每個請求各自計算資料庫次數，互不混在一起', async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => { await new Promise(r => setTimeout(r, 5)); return new Response('{}') }
  try {
    const mk = (n) => withApi(async () => { for (let i = 0; i < n; i++) await countedFetch('http://x/'); return { n } })
    const [a, b] = await Promise.all([mk(3)(new Request('http://x/'), {}), mk(1)(new Request('http://x/'), {})])
    assert.match(a.headers.get('server-timing'), /db;desc="3 queries";dur=\d+, total;dur=\d+/)
    assert.match(b.headers.get('server-timing'), /desc="1 queries"/)
  } finally { globalThis.fetch = realFetch }
})

test('請求之外呼叫 countedFetch 不會出錯也不計數', async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('{}')
  try { await countedFetch('http://x/'); assert.equal(getStats(), null) } finally { globalThis.fetch = realFetch }
})

test('production：沒帶 ?debug=1 不附；帶了但不是管理員（沒登入）也不附', async () => {
  const prev = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    const h = withApi(async () => ({}))
    assert.equal((await h(new Request('http://x/a'), {})).headers.get('server-timing'), null)
    assert.equal((await h(new Request('http://x/a?debug=1'), {})).headers.get('server-timing'), null)
  } finally { process.env.NODE_ENV = prev }
})

test('非 production：一律附 Server-Timing', async () => {
  const prev = process.env.NODE_ENV
  process.env.NODE_ENV = 'development'
  try {
    assert.ok((await withApi(async () => ({}))(new Request('http://x/a'), {})).headers.get('server-timing'))
  } finally { process.env.NODE_ENV = prev }
})

test('Response 為不可變時不會讓請求失敗', async () => {
  const res = await withApi(async () => fetch('data:text/plain,hi'))(new Request('http://x/'), {})
  assert.equal(res.status, 200)
})

test('Supabase 請求預設 10 秒逾時（有 signal）；呼叫端自己帶了就用自己的', async () => {
  const realFetch = globalThis.fetch; const seen = []
  globalThis.fetch = async (_u, init) => { seen.push(init?.signal); return new Response('{}') }
  try {
    await countedFetch('http://x/a'); await countedFetch('http://x/b', { method: 'POST' })
    assert.ok(seen[0] instanceof AbortSignal && seen[1] instanceof AbortSignal)
    assert.equal(seen[0].aborted, false)
    const mine = new AbortController()
    await countedFetch('http://x/c', { signal: mine.signal }); assert.equal(seen[2], mine.signal)
    await withApi(async () => { await countedFetch('http://x/d'); return {} })(new Request('http://x/'), {}) // 在 request 範圍內也一樣
    assert.ok(seen[3] instanceof AbortSignal)
  } finally { globalThis.fetch = realFetch }
})

test('逾時真的會中斷：慢到不回應的請求會失敗而不是永遠等', async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = (_u, init) => new Promise((_res, rej) => { init.signal.addEventListener('abort', () => rej(init.signal.reason)) })
  try {
    // 用已經中止的 signal 模擬「時間到」：這是呼叫端 signal 的路徑，確認 countedFetch 不會吞掉中止
    const c = new AbortController(); setTimeout(() => c.abort(new Error('timeout')), 10)
    await assert.rejects(countedFetch('http://x/slow', { signal: c.signal }), /timeout/)
  } finally { globalThis.fetch = realFetch }
})
