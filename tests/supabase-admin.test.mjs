import test from 'node:test'
import assert from 'node:assert/strict'

test('缺少環境變數：第一次使用就丟出明確的中文錯誤（不是假金鑰）', async () => {
  const keep = { u: process.env.NEXT_PUBLIC_SUPABASE_URL, k: process.env.SUPABASE_SERVICE_ROLE_KEY }
  delete process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY
  const { default: admin } = await import('../src/lib/server/supabaseAdmin.js?missing')
  assert.throws(() => admin.from('managers'), /沒有設定資料庫連線.*SUPABASE_SERVICE_ROLE_KEY/)
  if (keep.u) process.env.NEXT_PUBLIC_SUPABASE_URL = keep.u
  if (keep.k) process.env.SUPABASE_SERVICE_ROLE_KEY = keep.k
})

test('有環境變數：可正常取得查詢物件', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key'
  const { default: admin } = await import('../src/lib/server/supabaseAdmin.js?ok')
  assert.equal(typeof admin.from('managers').select, 'function')
  assert.equal(typeof admin.rpc, 'function')
})
