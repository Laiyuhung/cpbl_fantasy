import test from 'node:test'
import assert from 'node:assert/strict'
import { pagedQuery } from '../src/lib/server/pagedQuery.js'

// 假的查詢：依 .range(from, to) 回傳 total 列中的那一段（模擬 PostgREST 單次最多 1000 列）
const fake = (total, failAtPage = -1) => () => ({
  range: async (from, to) => {
    if (from / 1000 === failAtPage) return { data: null, error: { message: 'boom' } }
    const n = Math.max(0, Math.min(to, total - 1) - from + 1)
    return { data: Array.from({ length: n }, (_, i) => ({ id: from + i })), error: null }
  },
})

test('超過 1000 列：全部讀回來、不重複、不漏', async () => {
  for (const total of [0, 1, 999, 1000, 1001, 2500]) {
    const { data, error } = await pagedQuery(fake(total))
    assert.equal(error, null); assert.equal(data.length, total)
    assert.deepEqual(data.map((r) => r.id), Array.from({ length: total }, (_, i) => i))
  }
})
test('中途出錯：回傳 error，不回傳半份資料', async () => {
  const { data, error } = await pagedQuery(fake(2500, 1))
  assert.equal(data, null); assert.equal(error.message, 'boom')
})

test('inChunks：每批最多 100 個、結果合併；空清單不查；任一批錯誤就回錯誤', async () => {
  const { inChunks } = await import('../src/lib/server/pagedQuery.js')
  const sizes = []
  const ids = Array.from({ length: 250 }, (_, i) => i)
  const ok = await inChunks(ids, async (c) => { sizes.push(c.length); return { data: c.map((id) => ({ id })), error: null } })
  assert.deepEqual(sizes, [100, 100, 50]); assert.equal(ok.data.length, 250); assert.equal(ok.error, null)
  let called = 0
  const empty = await inChunks([], async () => { called++; return { data: [], error: null } })
  assert.equal(called, 0); assert.deepEqual(empty.data, [])
  let n = 0
  const bad = await inChunks(ids, async () => (++n === 2 ? { data: null, error: { message: 'x' } } : { data: [], error: null }))
  assert.equal(bad.data, null); assert.equal(bad.error.message, 'x'); assert.equal(n, 2)
})
